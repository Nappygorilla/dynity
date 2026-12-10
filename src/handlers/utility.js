import { guild, save } from "../db.js";
import { commands } from "../commands.js";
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
  requireManager,
  getMember,
  cachedGuild,
  membersOf,
  channelsOf,
  rolesOf,
  roleIdsOf,
  cleanText,
  randomInt,
} from "../lib.js";

const started = Date.now();

const help = {
  name: "help",
  async run(client, ctx) {
    try {
      const wanted = ctx.args.command ? String(ctx.args.command).toLowerCase().replace(/^\//, "") : null;
      if (wanted) {
        const found = commands.find((c) => c.name === wanted);
        if (!found) {
          await reply(ctx.interaction, badPayload(`There is no command called **${wanted}**.`));
          return;
        }
        const lines = [];
        for (const option of found.options ?? []) {
          if (option.type === "subcommand") {
            lines.push(`\`/${found.name} ${option.name}\` — ${option.description}`);
          } else if (option.type === "group") {
            for (const inner of option.options ?? []) {
              lines.push(`\`/${found.name} ${option.name} ${inner.name}\` — ${inner.description}`);
            }
          } else {
            lines.push(`\`${option.name}\`${option.required ? "" : " (optional)"} — ${option.description}`);
          }
        }
        const chunks = [];
        let chunk = "";
        for (const line of lines) {
          if (chunk.length + line.length + 1 > 1000) {
            chunks.push(chunk);
            chunk = "";
          }
          chunk = chunk ? `${chunk}\n${line}` : line;
        }
        if (chunk) chunks.push(chunk);
        await reply(ctx.interaction, {
          embeds: [
            embed({
              title: `/${found.name}`,
              description: found.description,
              color: COLORS.main,
              fields: chunks.map((value, index) => ({ name: index ? "More" : "How to use it", value })),
            }),
          ],
        });
        return;
      }
      const groups = [
        ["Moderation", ["setup", "backup", "mod", "note", "config", "role", "rank"]],
        ["Community", ["tag", "autoresponder", "reactionrole", "highlight", "giveaway", "poll"]],
        ["Tools", ["remind", "afk", "announce", "embed", "help", "bot", "ping"]],
        ["Info", ["userinfo", "serverinfo", "avatar", "membercount", "roles", "color"]],
        ["Fun", ["roll", "flip", "rps"]],
      ];
      const fields = groups.map(([title, names]) => ({
        name: title,
        value: names.map((n) => `\`/${n}\``).join(" "),
      }));
      fields.push({ name: "Prefix", value: "Tags and autoresponders work with `?name`." });
      await reply(ctx.interaction, {
        embeds: [
          embed({
            title: "Dynity",
            description: "A Dyno-style bot for Freedm. Type a command to start. Use `/help command` for one command.",
            color: COLORS.main,
            fields,
          }),
        ],
      });
    } catch (error) {
      console.error(`/help failed: ${error.message}`);
    }
  },
};

const bot = {
  name: "bot",
  async run(client, ctx) {
    const uptime = formatDuration((Date.now() - started) / 1000);
    try {
      if (ctx.sub === "uptime") {
        await reply(ctx.interaction, infoPayload(`Dynity has been online for ${uptime}.`));
        return;
      }
      if (ctx.sub === "stats") {
        const guildCount = client.guilds.size;
        await reply(ctx.interaction, {
          embeds: [
            embed({
              title: "Dynity stats",
              color: COLORS.main,
              fields: [
                { name: "Servers", value: String(guildCount), inline: true },
                { name: "Uptime", value: uptime, inline: true },
                { name: "Commands", value: String(commands.length), inline: true },
              ],
            }),
          ],
        });
        return;
      }
      await reply(ctx.interaction, {
        embeds: [
          embed({
            title: "Dynity",
            description:
              "Moderation, automod, welcome messages, autoroles, ranks, tags and tools for a Freedm community.",
            color: COLORS.main,
            fields: [
              { name: "How to start", value: "1. `/setup` with your log channel and mod role\n2. `/config automod status`" },
              { name: "Help", value: "`/help` shows every command." },
            ],
          }),
        ],
      });
    } catch (error) {
      console.error(`/bot failed: ${error.message}`);
    }
  },
};

const ping = {
  name: "ping",
  async run(client, ctx) {
    const before = Date.now();
    try {
      await ctx.interaction.reply({ content: "Ping…", ephemeral: true });
      const after = Date.now();
      try {
        await ctx.interaction.editReply(`Pong. ${after - before} ms round trip.`);
      } catch {
        await ctx.interaction.followUp?.(`Pong. ${after - before} ms round trip.`);
      }
    } catch (error) {
      console.error(`/ping failed: ${error.message}`);
    }
  },
};

const userinfo = {
  name: "userinfo",
  async run(client, ctx) {
    try {
      const who = ctx.args.who ? ctx.userArg("who") : ctx.user;
      const member = await getMember(client, ctx.guildId, who.id);
      const roles = roleIdsOf(member);
      const g = guild(ctx.guildId);
      const cases = g.cases.filter((c) => c.userId === String(who.id) && !c.deleted);
      const fields = [
        { name: "Name", value: String(who.name || who.handle || who.id), inline: true },
        { name: "Id", value: String(who.id), inline: true },
        { name: "Roles", value: roles.length ? roles.slice(0, 15).map((r) => `<@&${r}>`).join(" ") : "none" },
        { name: "Cases", value: String(cases.length), inline: true },
        { name: "Bot", value: who.bot ? "yes" : "no", inline: true },
      ];
      if (member?.joinedAt) fields.push({ name: "Joined", value: timestamp(member.joinedAt), inline: true });
      if (member?.timeoutUntil) fields.push({ name: "Muted until", value: timestamp(member.timeoutUntil), inline: true });
      await reply(ctx.interaction, {
        embeds: [embed({ title: "Member information", color: COLORS.main, fields })],
      });
    } catch (error) {
      console.error(`/userinfo failed: ${error.message}`);
      await reply(ctx.interaction, badPayload(`That did not work. ${error.message}`));
    }
  },
};

const serverinfo = {
  name: "serverinfo",
  async run(client, ctx) {
    try {
      const cached = cachedGuild(client, ctx.guildId);
      const g = cached?.guild ?? cached ?? {};
      const fields = [
        { name: "Name", value: String(g.name || "unknown"), inline: true },
        { name: "Id", value: String(ctx.guildId), inline: true },
        { name: "Members", value: String(g.memberCount ?? membersOf(client, ctx.guildId).length), inline: true },
        { name: "Channels", value: String(channelsOf(client, ctx.guildId).length), inline: true },
        { name: "Roles", value: String(rolesOf(client, ctx.guildId).length), inline: true },
        { name: "Owner", value: g.ownerId ? `<@${g.ownerId}>` : "unknown", inline: true },
      ];
      if (g.description) fields.push({ name: "About", value: cleanText(g.description, 500) });
      await reply(ctx.interaction, {
        embeds: [embed({ title: "Server information", color: COLORS.main, fields })],
      });
    } catch (error) {
      console.error(`/serverinfo failed: ${error.message}`);
      await reply(ctx.interaction, badPayload(`That did not work. ${error.message}`));
    }
  },
};

const avatar = {
  name: "avatar",
  async run(client, ctx) {
    try {
      const who = ctx.args.who ? ctx.userArg("who") : ctx.user;
      if (!who?.avatar) {
        await reply(ctx.interaction, infoPayload(`**${who?.name || "That person"}** has no avatar.`));
        return;
      }
      await reply(ctx.interaction, {
        embeds: [
          embed({
            title: `Avatar of ${who.name || who.handle || who.id}`,
            color: COLORS.main,
            image: String(who.avatar),
          }),
        ],
      });
    } catch (error) {
      console.error(`/avatar failed: ${error.message}`);
    }
  },
};

const membercount = {
  name: "membercount",
  async run(client, ctx) {
    try {
      const cached = cachedGuild(client, ctx.guildId);
      let count = Number(cached?.guild?.memberCount ?? cached?.memberCount ?? 0);
      if (!count) count = membersOf(client, ctx.guildId).length;
      await reply(ctx.interaction, infoPayload(`This server has ${count} member${count === 1 ? "" : "s"}.`));
    } catch (error) {
      console.error(`/membercount failed: ${error.message}`);
      await reply(ctx.interaction, badPayload(`That did not work. ${error.message}`));
    }
  },
};

const roles = {
  name: "roles",
  async run(client, ctx) {
    try {
      let list = rolesOf(client, ctx.guildId);
      if (!list.length) list = await client.rest.roles.list(Number(ctx.guildId));
      if (!list.length) {
        await reply(ctx.interaction, badPayload("I cannot see the roles. Give me the Manage roles permission."));
        return;
      }
      const names = list
        .slice(0, 40)
        .map((r) => `<@&${r.id}>`)
        .join(" ");
      await reply(ctx.interaction, {
        embeds: [embed({ title: `Roles (${list.length})`, description: names })],
      });
    } catch (error) {
      console.error(`/roles failed: ${error.message}`);
    }
  },
};

const color = {
  name: "color",
  async run(client, ctx) {
    const raw = String(ctx.args.hex || "").trim();
    if (!/^#?[0-9a-f]{6}$/i.test(raw)) {
      await reply(ctx.interaction, badPayload("Give a hex color like `#5865f2`."));
      return;
    }
    const hex = raw.startsWith("#") ? raw : `#${raw}`;
    await reply(ctx.interaction, {
      embeds: [embed({ title: hex.toUpperCase(), description: `Color ${hex}`, color: hex })],
    });
  },
};

const remind = {
  name: "remind",
  async run(client, ctx) {
    const g = guild(ctx.guildId);
    const userId = String(ctx.user.id);
    try {
      if (ctx.sub === "list") {
        const mine = g.reminders.filter((r) => r.userId === userId);
        if (!mine.length) {
          await reply(ctx.interaction, infoPayload("You have no reminders."));
          return;
        }
        const lines = mine.map((r, index) => `**${index + 1}.** ${cleanText(r.text, 80)} — ${timestamp(r.due)}`);
        await reply(ctx.interaction, { embeds: [embed({ title: "Your reminders", description: lines.join("\n") })] });
        return;
      }
      if (ctx.sub === "cancel") {
        const mine = g.reminders.filter((r) => r.userId === userId);
        const index = Number(ctx.args.id) - 1;
        if (!mine[index]) {
          await reply(ctx.interaction, badPayload("There is no reminder with that number."));
          return;
        }
        const target = mine[index];
        g.reminders = g.reminders.filter((r) => r.id !== target.id);
        save();
        await reply(ctx.interaction, okPayload(`Cancelled: ${cleanText(target.text, 100)}`));
        return;
      }
      const seconds = parseDuration(ctx.args.time);
      if (!seconds || seconds < 30) {
        await reply(ctx.interaction, badPayload("Give a time of 30 seconds or more, like `10m` or `2h`."));
        return;
      }
      const entry = {
        id: `${Date.now()}-${randomInt(1000)}`,
        userId,
        channelId: String(ctx.channelId),
        text: String(ctx.args.text).slice(0, 500),
        due: Date.now() + seconds * 1000,
      };
      g.reminders.push(entry);
      save();
      await reply(ctx.interaction, okPayload(`I will remind you ${timestamp(entry.due)}.`));
    } catch (error) {
      console.error(`/remind failed: ${error.message}`);
      await reply(ctx.interaction, badPayload(`That did not work. ${error.message}`));
    }
  },
};

const afk = {
  name: "afk",
  async run(client, ctx) {
    if (!ctx.guildId) {
      await reply(ctx.interaction, badPayload("Use this command in a server."));
      return;
    }
    const g = guild(ctx.guildId);
    const userId = String(ctx.user.id);
    const text = ctx.args.text ? String(ctx.args.text).slice(0, 200) : "Away";
    g.afk[userId] = { text, at: Date.now() };
    save();
    await reply(ctx.interaction, okPayload(`You are away: ${text}. I will tell people who mention you.`));
  },
};

const poll = {
  name: "poll",
  async run(client, ctx) {
    try {
      const question = String(ctx.args.question).slice(0, 200);
      const answers = String(ctx.args.answers)
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean)
        .slice(0, 10);
      if (answers.length < 2) {
        await reply(ctx.interaction, badPayload("Give at least two answers, separated by commas."));
        return;
      }
      await think(ctx.interaction);
      const marks = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"];
      const fields = answers.map((answer, index) => ({
        name: `${marks[index]} ${answer}`,
        value: "\u200b",
        inline: true,
      }));
      const message = await send(client, ctx.channelId, {
        embeds: [
          embed({
            title: question,
            description: "Press a number to vote.",
            color: COLORS.main,
            fields,
            footer: `Poll by ${ctx.user.name || ctx.user.id}`,
          }),
        ],
      });
      const messageId = message?.id;
      if (messageId) {
        for (let index = 0; index < answers.length; index += 1) {
          try {
            await client.rest.messages.addReaction(Number(messageId), marks[index]);
          } catch {
            // Reactions are a nice extra; the poll still works without them.
          }
        }
      }
      await finish(ctx.interaction, okPayload("Poll posted."));
    } catch (error) {
      console.error(`/poll failed: ${error.message}`);
      await finish(ctx.interaction, badPayload(`That did not work. ${error.message}`));
    }
  },
};

const announce = {
  name: "announce",
  async run(client, ctx) {
    if (!(await requireManager(client, ctx))) return;
    const channelId = ctx.args.channel ?? ctx.channelId;
    const message = await send(client, channelId, { content: String(ctx.args.text).slice(0, 2000) });
    await reply(
      ctx.interaction,
      message ? okPayload(`Posted in <#${channelId}>.`) : badPayload("I could not post there. Check my permissions."),
    );
  },
};

const embedCommand = {
  name: "embed",
  async run(client, ctx) {
    if (!(await requireManager(client, ctx))) return;
    const channelId = ctx.args.channel ?? ctx.channelId;
    const color = ctx.args.color && /^#?[0-9a-f]{6}$/i.test(String(ctx.args.color)) ? String(ctx.args.color) : COLORS.main;
    const message = await send(client, channelId, {
      embeds: [
        embed({
          title: String(ctx.args.title).slice(0, 200),
          description: String(ctx.args.text).slice(0, 4000),
          color: color.startsWith("#") ? color : `#${color}`,
        }),
      ],
    });
    await reply(
      ctx.interaction,
      message ? okPayload(`Posted in <#${channelId}>.`) : badPayload("I could not post there. Check my permissions."),
    );
  },
};

export const handlers = [
  help, bot, ping, userinfo, serverinfo, avatar, membercount, roles, color,
  remind, afk, poll, announce, embedCommand,
];
