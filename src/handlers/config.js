import { basename } from "node:path";
import { guild, save, backupNow } from "../db.js";
import {
  bad as badPayload,
  ok as okPayload,
  embed,
  COLORS,
  everyoneRoleId,
  reply,
  send,
  requireManager,
} from "../lib.js";

export const name = "config";

const DEFAULT_WELCOME = "Welcome {user} to {server}!";

const RULE_LABELS = {
  invites: "Invite links",
  links: "All links",
  spam: "Message spam",
  mentions: "Mass mentions",
  caps: "Too many caps",
};

export async function run(client, ctx) {
  if (!(await requireManager(client, ctx))) return;
  try {
    switch (ctx.sub) {
      case "show":
        return show(ctx);
      case "modlog":
        return setModlog(ctx);
      case "welcome":
        return setWelcome(ctx);
      case "leave":
        return setLeave(ctx);
      case "autorole":
        return addAutorole(ctx);
      case "autoroleclear":
        return clearAutoroles(ctx);
      case "prefix":
        return setPrefix(ctx);
      default:
        break;
    }
    if (ctx.group === "modrole") return modRole(client, ctx);
    if (ctx.group === "ignore") return ignore(ctx);
    if (ctx.group === "automod") return automod(ctx);
    await reply(ctx.interaction, badPayload("I do not know this setting."));
  } catch (error) {
    console.error(`/config failed: ${error.message}`);
    await reply(ctx.interaction, badPayload(`That did not work. ${error.message}`));
  }
}

async function show(ctx) {
  const g = guild(ctx.guildId);
  const rules = Object.entries(g.automod.rules)
    .map(([key, value]) => `${value ? "on" : "off"} ${RULE_LABELS[key] || key}`)
    .join(" · ");
  const fields = [
    { name: "Prefix", value: `\`${g.prefix}\``, inline: true },
    { name: "Mod log", value: g.modlog ? `<#${g.modlog}>` : "not set", inline: true },
    { name: "Mod roles", value: g.modRoles.length ? g.modRoles.map((r) => `<@&${r}>`).join(" ") : "not set" },
    { name: "Welcome", value: g.welcome.channelId ? `<#${g.welcome.channelId}>` : "not set", inline: true },
    { name: "Leave", value: g.leave.channelId ? `<#${g.leave.channelId}>` : "not set", inline: true },
    { name: "Autoroles", value: g.autoroles.length ? g.autoroles.map((r) => `<@&${r}>`).join(" ") : "not set" },
    { name: "Automod", value: `${g.automod.enabled ? "on" : "off"} · action: ${g.automod.action}\n${rules}` },
    { name: "Banned words", value: String(g.automod.words.length), inline: true },
    { name: "Ranks", value: String(Object.keys(g.ranks).length), inline: true },
    { name: "Tags", value: String(Object.keys(g.tags).length), inline: true },
  ];
  await reply(ctx.interaction, {
    embeds: [embed({ title: "Dynity settings", color: COLORS.main, fields })],
  });
}

async function setModlog(ctx) {
  const g = guild(ctx.guildId);
  g.modlog = String(ctx.args.channel);
  save();
  await reply(ctx.interaction, okPayload(`Moderation logs go to <#${g.modlog}>.`));
}

async function setWelcome(ctx) {
  const g = guild(ctx.guildId);
  g.welcome = { channelId: String(ctx.args.channel), message: ctx.args.message };
  save();
  await reply(
    ctx.interaction,
    okPayload(`Welcome messages go to <#${g.welcome.channelId}>:\n${g.welcome.message}`),
  );
}

async function setLeave(ctx) {
  const g = guild(ctx.guildId);
  g.leave = { channelId: String(ctx.args.channel), message: ctx.args.message };
  save();
  await reply(ctx.interaction, okPayload(`Leave messages go to <#${g.leave.channelId}>:\n${g.leave.message}`));
}

async function addAutorole(ctx) {
  const g = guild(ctx.guildId);
  const roleId = String(ctx.args.role);
  if (!g.autoroles.includes(roleId)) g.autoroles.push(roleId);
  save();
  await reply(ctx.interaction, okPayload(`New members now get <@&${roleId}>.`));
}

async function clearAutoroles(ctx) {
  const g = guild(ctx.guildId);
  g.autoroles = [];
  save();
  await reply(ctx.interaction, okPayload("New members now get no roles."));
}

async function setPrefix(ctx) {
  const g = guild(ctx.guildId);
  g.prefix = String(ctx.args.prefix).trim().slice(0, 3) || "?";
  save();
  await reply(ctx.interaction, okPayload(`The prefix is now \`${g.prefix}\`. Example: ${g.prefix}rules`));
}

async function modRole(client, ctx) {
  const g = guild(ctx.guildId);
  const roleId = String(ctx.args.role ?? "");
  if (ctx.sub === "list") {
    await reply(
      ctx.interaction,
      g.modRoles.length
        ? okPayload(`Moderator roles: ${g.modRoles.map((r) => `<@&${r}>`).join(" ")}`)
        : badPayload("No moderator role is set. Use /config modrole add."),
    );
    return;
  }
  if (ctx.sub === "add") {
    if (roleId === everyoneRoleId(client, ctx.guildId)) {
      await reply(ctx.interaction, badPayload("The @everyone role cannot be a moderator role."));
      return;
    }
    if (!g.modRoles.includes(roleId)) g.modRoles.push(roleId);
    save();
    await reply(ctx.interaction, okPayload(`<@&${roleId}> can now moderate.`));
    return;
  }
  if (ctx.sub === "remove") {
    g.modRoles = g.modRoles.filter((r) => r !== roleId);
    save();
    await reply(ctx.interaction, okPayload(`<@&${roleId}> can no longer moderate.`));
    return;
  }
  await reply(ctx.interaction, badPayload("Use add, remove or list."));
}

async function ignore(ctx) {
  const g = guild(ctx.guildId);
  if (ctx.sub === "list") {
    const lines = [
      `Channels: ${g.ignore.channels.map((c) => `<#${c}>`).join(" ") || "none"}`,
      `Roles: ${g.ignore.roles.map((r) => `<@&${r}>`).join(" ") || "none"}`,
      `People: ${g.ignore.users.map((u) => `<@${u}>`).join(" ") || "none"}`,
    ];
    await reply(ctx.interaction, {
      embeds: [embed({ title: "Ignored places", description: lines.join("\n") })],
    });
    return;
  }
  const key = ctx.sub === "channel" ? "channels" : ctx.sub === "role" ? "roles" : "users";
  const id = String(ctx.sub === "user" ? ctx.userArg("user").id : ctx.args[ctx.sub]);
  if (!id || id === "undefined") {
    await reply(ctx.interaction, badPayload("I need a channel, role or person."));
    return;
  }
  const list = g.ignore[key];
  const index = list.indexOf(id);
  if (index >= 0) {
    list.splice(index, 1);
    save();
    await reply(ctx.interaction, okPayload(`Dynity works there again.`));
    return;
  }
  list.push(id);
  save();
  await reply(ctx.interaction, okPayload(`Dynity ignores that ${ctx.sub} now.`));
}

// One step for a new server: mod log, moderator role and welcome in one place.
const setup = {
  name: "setup",
  async run(client, ctx) {
    if (!(await requireManager(client, ctx))) return;
    const g = guild(ctx.guildId);
    const modlog = ctx.interaction.options.getChannel("modlog");
    const welcome = ctx.interaction.options.getChannel("welcome");

    if (modlog?.kind !== "chat") {
      await reply(ctx.interaction, badPayload("Pick a text channel for the mod log."));
      return;
    }
    if (welcome && welcome.kind !== "chat") {
      await reply(ctx.interaction, badPayload("Pick a text channel for welcome messages."));
      return;
    }

    const modlogId = String(modlog.id);
    const modRoleId = String(ctx.args.modrole);
    if (modRoleId === everyoneRoleId(client, ctx.guildId)) {
      await reply(ctx.interaction, badPayload("The @everyone role cannot be a moderator role."));
      return;
    }
    const message = (ctx.args.message ?? "").trim() || g.welcome.message || DEFAULT_WELCOME;
    const isNewLog = String(g.modlog) !== modlogId;

    g.modlog = modlogId;
    if (!g.modRoles.includes(modRoleId)) g.modRoles.push(modRoleId);
    g.welcome = { channelId: welcome ? String(welcome.id) : g.welcome.channelId, message };
    const saved = save();

    const posted =
      !isNewLog ||
      Boolean(
        await send(client, modlogId, {
          embeds: [
            embed({
              title: "Dynity is set up",
              description: "Moderation cases and logs appear here.",
              color: COLORS.ok,
            }),
          ],
        }),
      );

    const fields = [
      { name: "Mod log", value: `<#${modlogId}>`, inline: true },
      { name: "Moderator roles", value: g.modRoles.map((id) => `<@&${id}>`).join(" ") || "none" },
      { name: "Welcome", value: g.welcome.channelId ? `<#${g.welcome.channelId}>` : "not set", inline: true },
      { name: "Welcome text", value: g.welcome.message },
    ];
    if (!posted) {
      fields.push({ name: "Check this", value: `I could not post in <#${modlogId}>. Give me Send messages there.` });
    }
    if (!saved) {
      fields.push({ name: "Not saved", value: "I could not write the data file. Check the disk and its permissions." });
    }

    await reply(ctx.interaction, {
      embeds: [embed({ title: "Setup done", color: COLORS.ok, fields })],
    });
  },
};

// A manager can take a copy at once, on top of the startup and daily copies.
const backup = {
  name: "backup",
  async run(client, ctx) {
    if (!(await requireManager(client, ctx))) return;
    if (!save()) {
      await reply(ctx.interaction, badPayload("I could not write the data file. Check the disk and its permissions."));
      return;
    }
    const result = await backupNow();
    if (!result) {
      await reply(ctx.interaction, badPayload("I could not make a backup. Check the log and the disk."));
      return;
    }
    if (!result.remote) {
      await reply(
        ctx.interaction,
        badPayload(`Local backup made: \`${basename(result.path)}\`. The D1 copy failed. Check the log.`),
      );
      return;
    }
    await reply(ctx.interaction, okPayload(`Backup made: \`${basename(result.path)}\`. Dynity keeps the last 7 copies.`));
  },
};

export const handlers = [{ name, run }, setup, backup];

async function automod(ctx) {
  const g = guild(ctx.guildId);
  if (ctx.sub === "status") {
    const rules = Object.entries(g.automod.rules)
      .map(([key, value]) => `${value ? "on" : "off"} ${RULE_LABELS[key] || key}`)
      .join("\n");
    await reply(ctx.interaction, {
      embeds: [
        embed({
          title: "Automod",
          description: `${g.automod.enabled ? "Automod is on." : "Automod is off."}\nAction: ${g.automod.action}\n\n${rules}`,
          color: COLORS.main,
          fields: [
            {
              name: "Banned words",
              value: g.automod.words.length ? g.automod.words.join(", ").slice(0, 1000) : "none",
            },
          ],
        }),
      ],
    });
    return;
  }
  if (ctx.sub === "enable") {
    g.automod.enabled = Boolean(ctx.args.on);
    save();
    await reply(ctx.interaction, okPayload(`Automod is now ${g.automod.enabled ? "on" : "off"}.`));
    return;
  }
  if (ctx.sub === "rule") {
    const rule = String(ctx.args.rule);
    g.automod.rules[rule] = Boolean(ctx.args.on);
    save();
    await reply(
      ctx.interaction,
      okPayload(`${RULE_LABELS[rule] || rule} is now ${g.automod.rules[rule] ? "on" : "off"}.`),
    );
    return;
  }
  if (ctx.sub === "word") {
    const word = String(ctx.args.word).toLowerCase().trim();
    if (!g.automod.words.includes(word)) g.automod.words.push(word);
    save();
    await reply(ctx.interaction, okPayload(`Automod now blocks: ${word}`));
    return;
  }
  if (ctx.sub === "unword") {
    const word = String(ctx.args.word).toLowerCase().trim();
    g.automod.words = g.automod.words.filter((w) => w !== word);
    save();
    await reply(ctx.interaction, okPayload(`Automod no longer blocks: ${word}`));
    return;
  }
  if (ctx.sub === "action") {
    g.automod.action = String(ctx.args.action);
    save();
    await reply(ctx.interaction, okPayload(`Automod now does this: ${g.automod.action}`));
    return;
  }
  await reply(ctx.interaction, badPayload("I do not know this automod setting."));
}
