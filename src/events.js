import { guild, createCase, save, allGuildIds } from "./db.js";
import {
  embed,
  COLORS,
  send,
  cachedMember,
  cachedGuild,
  leadsGuild,
  roleIdsOf,
  cleanText,
  numericIds,
  sleep,
  mention,
  markDeleted,
  takeDeleted,
  noteDeleted,
} from "./lib.js";

const INVITE = /(?:freedm\.wtf\/|discord\.gg\/)[a-z0-9-]+/i;
const MENTION = /<@!?(\d+)>/g;

const spam = new Map();

// Freedm sends only the new text on an edit and only the id on a delete, so
// keep the last messages in memory to show what a message said before.
const recent = new Map();
const RECENT_MAX = 1000;

function remember(message, guildId = message?.guildId) {
  if (!guildId || !message?.id) return;
  const body = String(message.body ?? "");
  if (!body) return;
  recent.set(String(message.id), { body, authorId: message.authorId, guildId, channelId: message.channelId });
  if (recent.size > RECENT_MAX) recent.delete(recent.keys().next().value);
}

function clip(text, limit = 1000) {
  const value = String(text ?? "");
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

function bypasses(g, message, member) {
  if (g.ignore.channels.map(String).includes(String(message.channelId))) return true;
  const userId = String(message.authorId);
  if (g.ignore.users.map(String).includes(userId)) return true;
  if (member) {
    const roles = roleIdsOf(member);
    if (g.ignore.roles.map(String).some((r) => roles.includes(r))) return true;
    if (g.modRoles.map(String).some((r) => roles.includes(r))) return true;
  }
  return false;
}

async function log(client, guildId, payload) {
  const g = guild(guildId);
  if (!g.modlog) return;
  await send(client, g.modlog, { embeds: [payload] });
}

async function automod(client, message, g) {
  if (!g.automod.enabled) return;
  const body = String(message.body ?? "");
  if (!body) return;
  const rules = g.automod.rules;
  const lower = body.toLowerCase();
  let hit = null;

  const word = g.automod.words.find((w) => w && lower.includes(w));
  if (word) hit = "banned word";

  if (!hit && rules.invites && INVITE.test(body)) hit = "invite link";
  if (!hit && rules.links && /https?:\/\//i.test(body)) hit = "link";

  if (!hit && rules.mentions) {
    const found = body.match(MENTION) ?? [];
    if (found.length >= 5) hit = "mass mentions";
  }

  if (!hit && rules.caps && body.length >= 15) {
    const letters = body.replace(/[^a-z]/gi, "");
    const upper = body.replace(/[^A-Z]/g, "");
    if (letters.length >= 12 && upper.length / letters.length > 0.7) hit = "too many caps";
  }

  if (!hit && rules.spam) {
    const key = `${message.guildId}:${message.authorId}`;
    const now = Date.now();
    const times = (spam.get(key) ?? []).filter((t) => now - t < 6000);
    times.push(now);
    spam.set(key, times);
    if (spam.size > 2000) spam.clear();
    if (times.length > 6) hit = "spam";
  }

  if (!hit) return;
  const userId = String(message.authorId);
  // The owner and administrators keep their messages, the same as /mod.
  if (await leadsGuild(client, message.guildId, userId)) return;

  try {
    markDeleted(message.id);
    await client.rest.messages.delete(message.id);
  } catch (error) {
    console.error(`Automod could not delete a message: ${error.message}`);
  }

  if (g.automod.action === "timeout") {
    try {
      await client.rest.members.timeout(message.guildId, Number(userId), 600);
    } catch (error) {
      console.error(`Automod could not mute: ${error.message}`);
    }
  }

  if (g.automod.action === "warn") {
    createCase(g, {
      modId: "automod",
      modName: "Automod",
      type: "warn",
      userId,
      userName: String(message.authorName ?? message.authorHandle ?? userId),
      reason: `Automod: ${hit}`,
    });
    save();
  }

  await log(
    client,
    message.guildId,
    embed({
      title: "Automod",
      description: `Deleted a message from ${mention(userId)} in <#${message.channelId}>\nReason: **${hit}**\nAction: ${g.automod.action}`,
      color: COLORS.warn,
      fields: [{ name: "Message", value: cleanText(body, 500) || "empty" }],
    }),
  );
}

async function onMessage(client, message) {
  if (!message) return;
  remember(message);
  if (message.authorBot) return;
  if (String(message.authorId) === String(client.user?.id)) return;
  if (message.guildId === null || message.guildId === undefined) return;

  const g = guild(message.guildId);
  if (await afkCheck(client, message, g)) return;
  if (bypasses(g, message, cachedMember(client, message.guildId, message.authorId))) return;

  const body = String(message.body ?? "");
  await automod(client, message, g);
  await highlights(client, message, g, body);
  await autoresponders(client, message, g, body);
  await tags(client, message, g, body);
}

async function afkCheck(client, message, g) {
  const userId = String(message.authorId);
  if (g.afk[userId]) {
    delete g.afk[userId];
    save();
    await send(client, message.channelId, {
      content: `Welcome back, ${mention(userId)}.`,
      replyTo: message.id,
    });
    return true;
  }
  const body = String(message.body ?? "");
  if (!body) return false;
  const ids = [...body.matchAll(MENTION)].map((m) => m[1]);
  for (const id of ids) {
    const state = g.afk[id];
    if (state) {
      await send(client, message.channelId, {
        content: `${mention(id)} is away: ${state.text || "no reason given"}`,
        replyTo: message.id,
      });
      return false;
    }
  }
  return false;
}

async function highlights(client, message, g, body) {
  if (!body) return;
  const lower = body.toLowerCase();
  const author = String(message.authorId);
  let sent = 0;
  for (const [userId, phrases] of Object.entries(g.highlights)) {
    if (sent >= 3) break;
    if (userId === author) continue;
    const hit = phrases.find((phrase) => phrase && lower.includes(phrase));
    if (!hit) continue;
    await send(client, message.channelId, {
      content: `${mention(userId)} said **${hit}** here.`,
      replyTo: message.id,
    });
    sent += 1;
    await sleep(200);
  }
}

// One answer per trigger in a channel every few seconds, so a busy chat cannot
// make the bot repeat itself many times.
const answered = new Map();
const ANSWER_WAIT = 8000;

async function autoresponders(client, message, g, body) {
  if (!body || !g.autoresponders.length) return;
  const lower = body.toLowerCase();
  const found = g.autoresponders.find((item) => item.trigger && lower.includes(item.trigger));
  if (!found) return;
  const key = `${message.guildId}:${message.channelId}:${found.trigger}`;
  const now = Date.now();
  if (now - (answered.get(key) ?? 0) < ANSWER_WAIT) return;
  answered.set(key, now);
  if (answered.size > 1000) answered.clear();
  // A saved answer must never ping everyone when a member says the trigger.
  await send(client, message.channelId, {
    content: found.response,
    replyTo: message.id,
    allowedMentions: { parse: [] },
  });
}

async function tags(client, message, g, body) {
  if (!body || !g.prefix) return;
  if (!body.startsWith(g.prefix)) return;
  const name = body.slice(g.prefix.length).split(/\s+/)[0]?.toLowerCase();
  if (!name) return;
  const found = g.tags[name];
  if (!found) return;
  found.uses = (found.uses || 0) + 1;
  save();
  // The same rule for tags: no mass mentions from a saved answer.
  await send(client, message.channelId, {
    content: found.content,
    replyTo: message.id,
    allowedMentions: { parse: [] },
  });
}

async function onMessageEdit(client, message) {
  if (!message) return;
  const known = recent.get(String(message.id));
  // The library notes that an edit can arrive without a guild id.
  const guildId = message.guildId ?? known?.guildId;
  if (!guildId) return;
  const g = guild(guildId);
  if (!g.modlog) return;
  if (g.ignore.channels.map(String).includes(String(message.channelId))) return;

  const before = known?.body;
  const after = String(message.body ?? "");
  if (before === after) return;
  remember(message, guildId);

  await log(
    client,
    guildId,
    embed({
      title: "Message edited",
      description: `${mention(message.authorId)} edited a message in <#${message.channelId}>.`,
      color: COLORS.warn,
      fields: [
        {
          name: "Before",
          value: before === undefined ? "not known (sent before I started)" : clip(before) || "empty",
        },
        { name: "After", value: clip(after) || "empty" },
      ],
    }),
  );
}

async function onMessageDelete(client, payload) {
  if (!payload?.guildId) return;
  if (takeDeleted(payload.id)) return;
  const g = guild(payload.guildId);
  if (!g.modlog) return;
  if (g.ignore.channels.map(String).includes(String(payload.channelId))) return;

  const id = String(payload.id);
  const hit = recent.get(id);
  recent.delete(id);
  noteDeleted(payload.channelId, { body: hit?.body ?? "", authorId: hit?.authorId ?? null });

  await log(
    client,
    payload.guildId,
    embed({
      title: "Message deleted",
      description: hit
        ? `${mention(hit.authorId)} wrote this message, which was deleted in <#${payload.channelId}>.`
        : `A message was deleted in <#${payload.channelId}>.`,
      color: COLORS.bad,
      fields: [
        {
          name: "Message",
          value: hit ? clip(hit.body) : "not known (sent before I started, or it had no text)",
        },
      ],
    }),
  );

  if (g.modlog) {
    const after = Date.now();
    if (after - (0) < 0) return;
  }
}

async function onMemberAdd(client, member) {
  const guildId = member?.guildId;
  if (!guildId) return;
  const g = guild(guildId);
  const userId = String(member.id ?? member.userId);
  if (g.autoroles.length) {
    const current = roleIdsOf(member);
    const next = [...new Set([...current, ...g.autoroles.map(String)])];
    try {
      await client.rest.members.setRoles(guildId, Number(userId), numericIds(next));
    } catch (error) {
      console.error(`Could not give autoroles: ${error.message}`);
    }
  }
  if (g.welcome.channelId && g.welcome.message) {
    const text = g.welcome.message
      .replaceAll("{user}", mention(userId))
      .replaceAll("{name}", String(member.name ?? member.handle ?? userId))
      .replaceAll("{server}", String(cachedGuild(client, guildId)?.guild?.name ?? "this server"));
    await send(client, g.welcome.channelId, {
      content: text.slice(0, 2000),
      allowedMentions: { parse: ["users"] },
    });
  }
  await log(
    client,
    guildId,
    embed({
      title: "Member joined",
      description: `${String(member.name ?? member.handle ?? userId)} (${userId}) joined.`,
      color: COLORS.ok,
    }),
  );
}

async function onMemberRemove(client, payload) {
  const guildId = payload?.guildId;
  if (!guildId) return;
  const g = guild(guildId);
  const userId = String(payload.userId ?? payload.id);
  if (g.leave.channelId && g.leave.message) {
    const text = g.leave.message
      .replaceAll("{user}", mention(userId))
      .replaceAll("{name}", userId)
      .replaceAll("{server}", "this server");
    await send(client, g.leave.channelId, {
      content: text.slice(0, 2000),
      allowedMentions: { parse: ["users"] },
    });
  }
  await log(
    client,
    guildId,
    embed({ title: "Member left", description: `${userId} left the server.`, color: COLORS.muted }),
  );
}

async function onBanAdd(client, payload) {
  if (!payload?.guildId) return;
  await log(
    client,
    payload.guildId,
    embed({
      title: "Member banned",
      description: `${payload.userId} was banned.`,
      color: COLORS.bad,
      fields: [{ name: "Reason", value: cleanText(payload.reason || "None", 400) }],
    }),
  );
}

async function onBanRemove(client, payload) {
  if (!payload?.guildId) return;
  await log(
    client,
    payload.guildId,
    embed({ title: "Member unbanned", description: `${payload.userId} was unbanned.`, color: COLORS.ok }),
  );
}

function sameEmoji(a, b) {
  return String(a ?? "").trim() === String(b ?? "").trim();
}

async function onReaction(client, payload, add) {
  const guildId = payload?.guildId;
  if (!guildId) return;
  if (String(payload.userId) === String(client.user?.id)) return;
  const g = guild(guildId);
  const found = g.reactionRoles.find(
    (item) => String(item.messageId) === String(payload.messageId) && sameEmoji(item.emoji, payload.emoji),
  );
  if (!found) return;
  try {
    const member = await client.rest.members.get(guildId, payload.userId);
    const current = roleIdsOf(member);
    const roleId = String(found.roleId);
    const next = add ? [...new Set([...current, roleId])] : current.filter((r) => r !== roleId);
    await client.rest.members.setRoles(guildId, payload.userId, numericIds(next));
  } catch (error) {
    console.error(`Reaction role failed: ${error.message}`);
  }
}

export function wire(client) {
  client.on("message", (message) => onMessage(client, message).catch((e) => console.error(e.message)));
  client.on("messageEdit", (message) => onMessageEdit(client, message).catch((e) => console.error(e.message)));
  client.on("messageDelete", (payload) => onMessageDelete(client, payload).catch((e) => console.error(e.message)));
  client.on("memberAdd", (member) => onMemberAdd(client, member).catch((e) => console.error(e.message)));
  client.on("memberRemove", (payload) => onMemberRemove(client, payload).catch((e) => console.error(e.message)));
  client.on("banAdd", (payload) => onBanAdd(client, payload).catch((e) => console.error(e.message)));
  client.on("banRemove", (payload) => onBanRemove(client, payload).catch((e) => console.error(e.message)));
  client.on("reactionAdd", (payload) => onReaction(client, payload, true).catch((e) => console.error(e.message)));
  client.on("reactionRemove", (payload) => onReaction(client, payload, false).catch((e) => console.error(e.message)));
  client.on("guildCreate", (cachedGuild) => {
    const id = cachedGuild?.guild?.id ?? cachedGuild?.id;
    if (id) guild(id);
    console.log(`Joined a server: ${id ?? "unknown"}`);
  });
  client.on("error", (error) => console.error(`Gateway error: ${error?.message ?? error}`));
  client.on("disconnect", (reason) => console.log(`Disconnected: ${reason?.code ?? ""} ${reason?.reason ?? ""}`));
}

export async function tick(client) {
  const now = Date.now();
  for (const guildId of allGuildIds()) {
    const g = guild(guildId);

    if (g.reminders.length) {
      const due = g.reminders.filter((r) => r.due <= now);
      if (due.length) {
        g.reminders = g.reminders.filter((r) => r.due > now);
        save();
        for (const item of due) {
          await send(client, item.channelId, {
            content: `${mention(item.userId)} reminder: ${item.text}`,
            allowedMentions: { parse: ["users"] },
          });
        }
      }
    }

    if (g.temproles.length) {
      const done = g.temproles.filter((t) => t.until <= now);
      if (done.length) {
        g.temproles = g.temproles.filter((t) => t.until > now);
        save();
        for (const item of done) {
          try {
            const member = await client.rest.members.get(Number(guildId), Number(item.userId));
            const next = roleIdsOf(member).filter((r) => r !== String(item.roleId));
            await client.rest.members.setRoles(Number(guildId), Number(item.userId), numericIds(next));
          } catch (error) {
            console.error(`Could not remove a temporary role: ${error.message}`);
          }
        }
      }
    }
  }
}
