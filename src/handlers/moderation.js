import { guild, createCase, save } from "../db.js";
import {
  bad as badPayload,
  ok as okPayload,
  info as infoPayload,
  embed,
  COLORS,
  reply,
  think,
  finish,
  send,
  parseDuration,
  formatDuration,
  timestamp,
  cleanText,
  markDeleted,
  requireModerator,
  requireStaff,
  getMember,
  channelsOf,
  everyoneRoleId,
  PERMS,
  numericIds,
  sleep,
  mention,
  publicError,
  cachedGuild,
  hasPermission,
  roleIdsOf,
  lastDeleted,
  leadsGuild,
} from "../lib.js";

export const name = "mod";

export async function run(client, ctx) {
  if (!(await requireModerator(client, ctx))) return;
  const table = {
    ban, banlist, unban, kick, softban, mute, unmute, warn, warnings, delwarn, clearwarn,
    purge, clean, lock, unlock, lockdown, slowmode, duration, moderations,
    modlogs, modstats, case: showCase, reason, members, nick, temprole,
  };
  const handler = table[ctx.sub];
  if (!handler) {
    await reply(ctx.interaction, badPayload(`There is no subcommand called ${ctx.sub}.`));
    return;
  }
  try {
    await handler(client, ctx);
  } catch (error) {
    console.error(`/mod ${ctx.sub} failed: ${error.message}`);
    await reply(ctx.interaction, badPayload(publicError(error)));
  }
}

function target(ctx, key = "who") {
  const user = ctx.userArg(key);
  return { id: String(user.id), name: user.name || user.handle || String(user.id) };
}

function reasonOf(ctx, key = "reason") {
  const text = cleanText(ctx.args?.[key] ?? "", 400);
  return text || "No reason given";
}

// A moderator must not be able to punish the owner, themselves or another
// moderator. Returns a reason to stop, or null to go on.
async function guardTarget(client, ctx, who) {
  if (String(who.id) === String(ctx.user.id)) return "You cannot do that to yourself.";
  const cached = cachedGuild(client, ctx.guildId);
  const ownerId = String(cached?.guild?.ownerId ?? cached?.ownerId ?? "");
  // Without the owner id the check is blind, so it must refuse.
  if (!ownerId) return "I cannot check who leads this server now. Try again in a moment.";
  if (String(who.id) === ownerId) return "You cannot do that to the server owner.";
  if (await leadsGuild(client, ctx.guildId, ctx.user.id)) return null;
  const member = await getMember(client, ctx.guildId, who.id);
  if (!member) return null;
  const roles = roleIdsOf(member);
  const g = guild(ctx.guildId);
  if (g.modRoles.map(String).some((roleId) => roles.includes(roleId))) {
    return "You cannot do that to another moderator.";
  }
  if (hasPermission(client, ctx.guildId, member, PERMS.ADMINISTRATOR)) {
    return "You cannot do that to an administrator.";
  }
  return null;
}

async function stopIfProtected(client, ctx, who) {
  const stop = await guardTarget(client, ctx, who);
  if (stop) await reply(ctx.interaction, badPayload(stop));
  return Boolean(stop);
}

async function logCase(client, guildId, entry) {
  const g = guild(guildId);
  if (!g.modlog) return;
  const fields = [
    { name: "Case", value: `#${entry.id}`, inline: true },
    { name: "Action", value: entry.type, inline: true },
    { name: "Member", value: entry.userName ? `${entry.userName}` : String(entry.userId), inline: true },
    { name: "By", value: String(entry.modName || entry.modId), inline: true },
    { name: "Reason", value: entry.reason || "None" },
  ];
  if (entry.until) fields.push({ name: "Ends", value: timestamp(entry.until), inline: true });
  await send(client, g.modlog, {
    embeds: [embed({ title: `Moderation case #${entry.id}`, color: COLORS.warn, fields })],
  });
}

async function addCase(client, ctx, data) {
  const entry = createCase(guild(ctx.guildId), {
    modId: String(ctx.user.id),
    modName: ctx.user.name || String(ctx.user.id),
    ...data,
  });
  save();
  await logCase(client, ctx.guildId, entry);
  return entry;
}

function findCase(g, number) {
  return g.cases.find((c) => Number(c.id) === Number(number));
}

async function ban(client, ctx) {
  const who = target(ctx);
  if (await stopIfProtected(client, ctx, who)) return;
  const reason = reasonOf(ctx);
  const days = Number(ctx.args.days ?? 0) || 0;
  await client.rest.bans.create(ctx.guildId, Number(who.id), {
    reason,
    mode: "full",
    deleteMessageDays: days,
  });
  const entry = await addCase(client, ctx, { type: "ban", userId: who.id, userName: who.name, reason });
  await reply(ctx.interaction, okPayload(`Banned **${who.name}**. Case #${entry.id}.`));
}

async function unban(client, ctx) {
  const raw = String(ctx.args.who ?? "").trim();
  const g = guild(ctx.guildId);
  let userId = raw;
  let label = raw;
  if (!/^\d+$/.test(raw)) {
    const bans = await client.rest.bans.list(ctx.guildId);
    const found = (bans ?? []).find(
      (b) =>
        String(b?.handle || "").toLowerCase() === raw.toLowerCase().replace(/^@/, "") ||
        String(b?.name || "").toLowerCase() === raw.toLowerCase(),
    );
    if (!found) {
      await reply(ctx.interaction, badPayload(`I found no ban that matches **${raw}**.`));
      return;
    }
    userId = String(found.id);
    label = found.name || found.handle || userId;
  }
  await client.rest.bans.remove(ctx.guildId, Number(userId));
  const entry = await addCase(client, ctx, {
    type: "unban",
    userId: String(userId),
    userName: label,
    reason: reasonOf(ctx),
  });
  await reply(ctx.interaction, okPayload(`Unbanned **${label}**. Case #${entry.id}.`));
}

async function kick(client, ctx) {
  const who = target(ctx);
  if (await stopIfProtected(client, ctx, who)) return;
  const reason = reasonOf(ctx);
  await client.rest.members.kick(ctx.guildId, Number(who.id));
  const entry = await addCase(client, ctx, { type: "kick", userId: who.id, userName: who.name, reason });
  await reply(ctx.interaction, okPayload(`Kicked **${who.name}**. Case #${entry.id}.`));
}

async function softban(client, ctx) {
  const who = target(ctx);
  if (await stopIfProtected(client, ctx, who)) return;
  const reason = reasonOf(ctx);
  const days = Number(ctx.args.days ?? 0) || 0;
  await client.rest.bans.create(ctx.guildId, Number(who.id), {
    reason,
    mode: "full",
    deleteMessageDays: days,
  });
  await client.rest.bans.remove(ctx.guildId, Number(who.id));
  const entry = await addCase(client, ctx, { type: "softban", userId: who.id, userName: who.name, reason });
  await reply(ctx.interaction, okPayload(`Softbanned **${who.name}**. Messages deleted, the ban is lifted. Case #${entry.id}.`));
}

async function mute(client, ctx) {
  const who = target(ctx);
  if (await stopIfProtected(client, ctx, who)) return;
  const seconds = parseDuration(ctx.args.time);
  if (!seconds || seconds < 1) {
    await reply(ctx.interaction, badPayload("Give a time like `10m`, `1h` or `7d`."));
    return;
  }
  const reason = reasonOf(ctx);
  await client.rest.members.timeout(ctx.guildId, Number(who.id), Math.min(seconds, 2419200));
  const entry = await addCase(client, ctx, {
    type: "mute",
    userId: who.id,
    userName: who.name,
    reason,
    until: Date.now() + seconds * 1000,
  });
  await reply(ctx.interaction, okPayload(`Muted **${who.name}** for ${formatDuration(seconds)}. Case #${entry.id}.`));
}

async function unmute(client, ctx) {
  const who = target(ctx);
  await client.rest.members.timeout(ctx.guildId, Number(who.id), 0);
  const entry = await addCase(client, ctx, {
    type: "unmute",
    userId: who.id,
    userName: who.name,
    reason: reasonOf(ctx),
  });
  await reply(ctx.interaction, okPayload(`Unmuted **${who.name}**. Case #${entry.id}.`));
}

async function warn(client, ctx) {
  const who = target(ctx);
  const reason = reasonOf(ctx);
  const entry = await addCase(client, ctx, { type: "warn", userId: who.id, userName: who.name, reason });
  const count = warningsFor(ctx.guildId, who.id).length;
  await reply(
    ctx.interaction,
    okPayload(`Warned **${who.name}**. Case #${entry.id}. They have ${count} warning${count === 1 ? "" : "s"}.`),
  );
}

function warningsFor(guildId, userId) {
  return guild(guildId).cases.filter((c) => c.type === "warn" && !c.deleted && c.userId === String(userId));
}

async function warnings(client, ctx) {
  const who = target(ctx);
  const list = warningsFor(ctx.guildId, who.id);
  if (!list.length) {
    await reply(ctx.interaction, infoPayload(`**${who.name}** has no warnings.`));
    return;
  }
  const lines = list.slice(-15).map((c, index) => `**${index + 1}.** ${cleanText(c.reason, 120)}\nby ${c.modName} · case #${c.id}`);
  await reply(
    ctx.interaction,
    {
      embeds: [
        embed({
          title: `Warnings for ${who.name}`,
          description: lines.join("\n\n"),
          color: COLORS.warn,
          footer: `${list.length} warning${list.length === 1 ? "" : "s"}`,
        }),
      ],
    },
  );
}

async function delwarn(client, ctx) {
  const who = target(ctx);
  const list = warningsFor(ctx.guildId, who.id);
  const index = Number(ctx.args.number) - 1;
  if (!list[index]) {
    await reply(ctx.interaction, badPayload(`There is no warning ${ctx.args.number}. Use /mod warnings first.`));
    return;
  }
  list[index].deleted = true;
  save();
  await reply(ctx.interaction, okPayload(`Deleted warning ${Number(index) + 1} of **${who.name}**.`));
}

async function clearwarn(client, ctx) {
  const who = target(ctx);
  const list = warningsFor(ctx.guildId, who.id);
  for (const item of list) item.deleted = true;
  save();
  await reply(ctx.interaction, okPayload(`Deleted ${list.length} warning${list.length === 1 ? "" : "s"} of **${who.name}**.`));
}

async function recentMessages(client, ctx) {
  try {
    const list = await client.rest.messages.list(ctx.channelId);
    return Array.isArray(list) ? list : [];
  } catch (error) {
    console.error(`Could not read messages: ${error.message}`);
    return [];
  }
}

async function purge(client, ctx) {
  await think(ctx.interaction);
  const count = Math.min(50, Math.max(1, Number(ctx.args.count) || 10));
  const who = ctx.args.who ? target(ctx).id : null;
  const messages = await recentMessages(client, ctx);
  const picked = messages.filter((m) => (who ? String(m.authorId) === who : true)).slice(-count);
  let removed = 0;
  for (const message of picked) {
    try {
      markDeleted(message.id);
      await client.rest.messages.delete(message.id);
      removed += 1;
    } catch {
      // The message may be gone already.
    }
    await sleep(120);
  }
  await finish(
    ctx.interaction,
    okPayload(
      `Deleted ${removed} message${removed === 1 ? "" : "s"}. Freedm allows 50 per run, so run it again for more.`,
    ),
  );
}

async function clean(client, ctx) {
  await think(ctx.interaction);
  const count = Math.min(50, Math.max(1, Number(ctx.args.count) || 10));
  const messages = await recentMessages(client, ctx);
  const mine = messages.filter((m) => m.authorBot || String(m.authorId) === String(client.user?.id)).slice(-count);
  let removed = 0;
  for (const message of mine) {
    try {
      markDeleted(message.id);
      await client.rest.messages.delete(message.id);
      removed += 1;
    } catch {
      // A message may be gone already.
    }
    await sleep(120);
  }
  await finish(ctx.interaction, okPayload(`Deleted ${removed} of my messages.`));
}

async function setSendPermission(client, ctx, channelId, allowSend) {
  const overwrites = await client.rest.channels.overwrites(Number(channelId));
  const everyone = Number(everyoneRoleId(client, ctx.guildId));
  let entry = overwrites.find((o) => o.kind === "role" && Number(o.targetId) === everyone);
  if (!entry) {
    entry = { kind: "role", targetId: everyone, allow: "0", deny: "0" };
    overwrites.push(entry);
  }
  let allow = BigInt(entry.allow ?? "0");
  let deny = BigInt(entry.deny ?? "0");
  if (allowSend) {
    deny &= ~PERMS.SEND_MESSAGES;
    allow |= PERMS.SEND_MESSAGES;
  } else {
    allow &= ~PERMS.SEND_MESSAGES;
    deny |= PERMS.SEND_MESSAGES;
  }
  entry.allow = allow.toString();
  entry.deny = deny.toString();
  await client.rest.channels.setOverwrites(Number(channelId), overwrites);
}

async function lock(client, ctx) {
  const channelId = ctx.args.channel ?? ctx.channelId;
  await setSendPermission(client, ctx, channelId, false);
  const g = guild(ctx.guildId);
  if (!g.locked.includes(String(channelId))) g.locked.push(String(channelId));
  save();
  await reply(ctx.interaction, okPayload(`Locked <#${channelId}>.`));
}

async function unlock(client, ctx) {
  const channelId = String(ctx.args.channel ?? ctx.channelId);
  await setSendPermission(client, ctx, channelId, true);
  const g = guild(ctx.guildId);
  g.locked = g.locked.filter((id) => id !== channelId);
  save();
  await reply(ctx.interaction, okPayload(`Unlocked <#${channelId}>.`));
}

async function lockdown(client, ctx) {
  await think(ctx.interaction);
  const g = guild(ctx.guildId);
  if (g.locked.length) {
    const list = [...g.locked];
    let done = 0;
    for (const channelId of list) {
      try {
        await setSendPermission(client, ctx, channelId, true);
        done += 1;
      } catch (error) {
        console.error(`Could not unlock ${channelId}: ${error.message}`);
      }
      await sleep(150);
    }
    g.locked = [];
    save();
    await finish(ctx.interaction, okPayload(`Lockdown lifted. Unlocked ${done} channel${done === 1 ? "" : "s"}.`));
    return;
  }
  const channels = channelsOf(client, ctx.guildId).filter((c) => c.kind === "chat");
  if (!channels.length) {
    await finish(ctx.interaction, badPayload("I cannot see the channels. Give me the Manage channels permission."));
    return;
  }
  let done = 0;
  for (const channel of channels) {
    try {
      await setSendPermission(client, ctx, channel.id, false);
      g.locked.push(String(channel.id));
      done += 1;
    } catch (error) {
      console.error(`Could not lock ${channel.id}: ${error.message}`);
    }
    await sleep(150);
  }
  save();
  await finish(
    ctx.interaction,
    okPayload(`Lockdown on. Locked ${done} channel${done === 1 ? "" : "s"}. Run /mod lockdown again to lift it.`),
  );
}

async function slowmode(client, ctx) {
  const channelId = ctx.args.channel ?? ctx.channelId;
  const seconds = parseDuration(ctx.args.time);
  if (seconds === null) {
    await reply(ctx.interaction, badPayload("Give a time like `5s`, `30s` or `0` to turn it off."));
    return;
  }
  // The library helper wants a full channel, and only the slow mode changes here.
  await client.rest.request("PUT", `/channels/${channelId}`, { slowmode: Math.min(seconds, 21600) });
  await reply(
    ctx.interaction,
    okPayload(
      seconds === 0
        ? `Slow mode is off in <#${channelId}>.`
        : `Slow mode in <#${channelId}> is now ${formatDuration(seconds)}.`,
    ),
  );
}

async function duration(client, ctx) {
  const g = guild(ctx.guildId);
  const entry = findCase(g, ctx.args.case);
  if (!entry) {
    await reply(ctx.interaction, badPayload(`There is no case #${ctx.args.case}.`));
    return;
  }
  const seconds = parseDuration(ctx.args.time);
  if (!seconds || seconds < 1) {
    await reply(ctx.interaction, badPayload("Give a time like `10m` or `2h`."));
    return;
  }
  if (entry.type === "mute" && (await stopIfProtected(client, ctx, { id: entry.userId, name: entry.userName }))) {
    return;
  }
  entry.until = Date.now() + seconds * 1000;
  entry.active = true;
  save();
  if (entry.type === "mute") {
    try {
      await client.rest.members.timeout(ctx.guildId, Number(entry.userId), Math.min(seconds, 2419200));
    } catch (error) {
      await reply(ctx.interaction, badPayload(`I changed the case, but the mute did not change. ${publicError(error)}`));
      return;
    }
  }
  await reply(ctx.interaction, okPayload(`Case #${entry.id} now ends ${timestamp(entry.until)}.`));
}

async function moderations(client, ctx) {
  const g = guild(ctx.guildId);
  const active = g.cases.filter((c) => c.until && c.until > Date.now() && c.active);
  if (!active.length) {
    await reply(ctx.interaction, infoPayload("There are no active timed punishments."));
    return;
  }
  const lines = active
    .slice(-20)
    .map((c) => `**#${c.id}** ${c.type} · ${c.userName} · ends ${timestamp(c.until)}`);
  await reply(ctx.interaction, {
    embeds: [embed({ title: "Active timed punishments", description: lines.join("\n"), color: COLORS.warn })],
  });
}

async function modlogs(client, ctx) {
  const who = target(ctx);
  const g = guild(ctx.guildId);
  const list = g.cases.filter((c) => c.userId === who.id).slice(-20);
  if (!list.length) {
    await reply(ctx.interaction, infoPayload(`**${who.name}** has no cases.`));
    return;
  }
  const lines = list.map(
    (c) => `**#${c.id}** ${c.type} · ${new Date(c.at).toISOString().slice(0, 10)} · by ${c.modName}\n${cleanText(c.reason, 100)}`,
  );
  await reply(ctx.interaction, {
    embeds: [embed({ title: `Cases for ${who.name}`, description: lines.join("\n\n"), color: COLORS.muted })],
  });
}

async function modstats(client, ctx) {
  const g = guild(ctx.guildId);
  const who = ctx.args.who ? target(ctx) : null;
  const counts = new Map();
  for (const c of g.cases) {
    if (who && String(c.modId) !== who.id) continue;
    counts.set(c.modName, (counts.get(c.modName) || 0) + 1);
  }
  if (!counts.size) {
    await reply(ctx.interaction, infoPayload("There are no cases yet."));
    return;
  }
  const lines = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([who, count], index) => `**${index + 1}.** ${who} — ${count}`);
  await reply(ctx.interaction, {
    embeds: [embed({ title: "Actions per moderator", description: lines.join("\n") })],
  });
}

async function showCase(client, ctx) {
  const g = guild(ctx.guildId);
  const entry = findCase(g, ctx.args.number);
  if (!entry) {
    await reply(ctx.interaction, badPayload(`There is no case #${ctx.args.number}.`));
    return;
  }
  const fields = [
    { name: "Action", value: entry.type, inline: true },
    { name: "Member", value: `${entry.userName} (${entry.userId})`, inline: true },
    { name: "Moderator", value: entry.modName, inline: true },
    { name: "Reason", value: entry.reason || "None" },
    { name: "When", value: new Date(entry.at).toISOString().replace("T", " ").slice(0, 19), inline: true },
  ];
  if (entry.until) fields.push({ name: "Ends", value: timestamp(entry.until), inline: true });
  await reply(ctx.interaction, {
    embeds: [embed({ title: `Case #${entry.id}`, color: COLORS.main, fields })],
  });
}

async function reason(client, ctx) {
  const g = guild(ctx.guildId);
  const entry = findCase(g, ctx.args.case);
  if (!entry) {
    await reply(ctx.interaction, badPayload(`There is no case #${ctx.args.case}.`));
    return;
  }
  entry.reason = cleanText(ctx.args.reason, 400);
  save();
  await reply(ctx.interaction, okPayload(`Case #${entry.id} now says: ${entry.reason}`));
}

async function members(client, ctx) {
  await think(ctx.interaction);
  const roleId = String(ctx.args.role);
  let list = [];
  try {
    list = await client.rest.members.list(ctx.guildId, { limit: 100 });
  } catch (error) {
    await finish(ctx.interaction, badPayload(`I could not read the member list. ${publicError(error)}`));
    return;
  }
  const withRole = list.filter((m) => (m.roleIds ?? []).map(String).includes(roleId));
  if (!withRole.length) {
    await finish(ctx.interaction, infoPayload("No member has that role in the first 100 members."));
    return;
  }
  const names = withRole.slice(0, 40).map((m) => m.name || m.handle || String(m.id)).join(", ");
  await finish(ctx.interaction, {
    embeds: [embed({ title: `Members with <@&${roleId}>`, description: names, footer: `${withRole.length} shown` })],
  });
}

async function nick(client, ctx) {
  const who = target(ctx);
  if (await stopIfProtected(client, ctx, who)) return;
  const nickname = cleanText(ctx.args.nickname, 32);
  await client.rest.members.edit(ctx.guildId, Number(who.id), { nickname });
  await reply(ctx.interaction, okPayload(`Set the nickname of **${who.name}** to **${nickname}**.`));
}

const note = {
  name: "note",
  async run(client, ctx) {
    if (!(await requireStaff(client, ctx))) return;
    const g = guild(ctx.guildId);
    const who = target(ctx);
    const list = g.notes[who.id] ?? [];
    try {
      if (ctx.sub === "add") {
        list.push({
          text: cleanText(ctx.args.text, 500),
          by: ctx.user.name || String(ctx.user.id),
          at: Date.now(),
        });
        g.notes[who.id] = list;
        save();
        await reply(ctx.interaction, okPayload(`Note ${list.length} saved for **${who.name}**.`));
        return;
      }
      if (ctx.sub === "list") {
        if (!list.length) {
          await reply(ctx.interaction, infoPayload(`**${who.name}** has no notes.`));
          return;
        }
        const lines = list.map(
          (item, index) =>
            `**${index + 1}.** ${item.text}\nby ${item.by} · ${new Date(item.at).toISOString().slice(0, 10)}`,
        );
        await reply(ctx.interaction, {
          embeds: [
            embed({
              title: `Notes for ${who.name}`,
              description: lines.join("\n\n").slice(0, 4000),
              color: COLORS.muted,
            }),
          ],
        });
        return;
      }
      if (ctx.sub === "delete" || ctx.sub === "edit") {
        const index = Number(ctx.args.number) - 1;
        if (!list[index]) {
          await reply(ctx.interaction, badPayload("There is no note with that number. Use /note list first."));
          return;
        }
        if (ctx.sub === "delete") {
          list.splice(index, 1);
          save();
          await reply(ctx.interaction, okPayload("Note deleted."));
          return;
        }
        list[index].text = cleanText(ctx.args.text, 500);
        list[index].at = Date.now();
        save();
        await reply(ctx.interaction, okPayload("Note changed."));
        return;
      }
      if (ctx.sub === "clear") {
        const count = list.length;
        delete g.notes[who.id];
        save();
        await reply(ctx.interaction, okPayload(`Deleted ${count} note${count === 1 ? "" : "s"}.`));
        return;
      }
      await reply(ctx.interaction, badPayload("Use add, list, delete, edit or clear."));
    } catch (error) {
      console.error(`/note failed: ${error.message}`);
      await reply(ctx.interaction, badPayload(publicError(error)));
    }
  },
};

async function banlist(client, ctx) {
  await think(ctx.interaction);
  let bans = [];
  try {
    bans = (await client.rest.bans.list(ctx.guildId)) ?? [];
  } catch (error) {
    await finish(ctx.interaction, badPayload(`I could not read the ban list. ${publicError(error)}`));
    return;
  }
  if (!bans.length) {
    await finish(ctx.interaction, infoPayload("There are no bans."));
    return;
  }
  const lines = bans.slice(0, 50).map((item, index) => {
    const name = cleanText(item?.name || item?.handle || String(item?.id ?? "unknown"), 60);
    const reason = item?.reason ? ` - ${cleanText(item.reason, 80)}` : "";
    return `**${index + 1}.** ${name} (${item?.id ?? "?"})${reason}`;
  });
  await finish(ctx.interaction, {
    embeds: [
      embed({
        title: `Bans (${bans.length})`,
        description: lines.join("\n").slice(0, 4000),
        color: COLORS.muted,
        footer: bans.length > 50 ? "The first 50 bans are shown." : undefined,
      }),
    ],
  });
}

// What did the last deleted message say? Useful while a raid is going on.
const snipe = {
  name: "snipe",
  async run(client, ctx) {
    if (!(await requireModerator(client, ctx))) return;
    const hit = lastDeleted(ctx.channelId);
    if (!hit) {
      await reply(ctx.interaction, infoPayload("I have no deleted message for this channel."));
      return;
    }
    await reply(ctx.interaction, {
      embeds: [
        embed({
          title: "Last deleted message",
          description: hit.body ? cleanText(hit.body, 1500) : "It had no text.",
          color: COLORS.muted,
          fields: [
            { name: "Author", value: hit.authorId ? mention(hit.authorId) : "Someone", inline: true },
            { name: "When", value: timestamp(hit.at), inline: true },
          ],
        }),
      ],
    });
  },
};

export const handlers = [{ name, run }, note, snipe];

async function temprole(client, ctx) {
  const who = target(ctx);
  const roleId = String(ctx.args.role);
  if (await stopIfProtected(client, ctx, who)) return;
  const seconds = parseDuration(ctx.args.time);
  if (!seconds || seconds < 1) {
    await reply(ctx.interaction, badPayload("Give a time like `1h` or `7d`."));
    return;
  }
  const member = await getMember(client, ctx.guildId, who.id);
  if (!member) {
    await reply(ctx.interaction, badPayload(`I cannot find **${who.name}** in this server.`));
    return;
  }
  const current = (member.roleIds ?? []).map(String);
  if (!current.includes(roleId)) current.push(roleId);
  await client.rest.members.edit(ctx.guildId, Number(who.id), { roleIds: numericIds(current) });
  const g = guild(ctx.guildId);
  g.temproles.push({ userId: who.id, roleId, guildId: String(ctx.guildId), until: Date.now() + seconds * 1000 });
  save();
  await reply(
    ctx.interaction,
    okPayload(`Gave <@&${roleId}> to **${who.name}** for ${formatDuration(seconds)}.`),
  );
}
