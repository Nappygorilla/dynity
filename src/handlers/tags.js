import { guild, save } from "../db.js";
import {
  bad as badPayload,
  ok as okPayload,
  embed,
  reply,
  requireStaff,
  cleanText,
} from "../lib.js";

const tag = {
  name: "tag",
  async run(client, ctx) {
    const g = guild(ctx.guildId);
    try {
      if (ctx.sub === "list") {
        const names = Object.keys(g.tags);
        if (!names.length) {
          await reply(ctx.interaction, badPayload("There are no tags yet."));
          return;
        }
        const listed = names.slice(0, 50).map((n) => `\`${g.prefix}${n}\` (${g.tags[n].uses || 0})`);
        await reply(ctx.interaction, {
          embeds: [embed({ title: "Tags", description: listed.join(" "), footer: `${names.length} tags` })],
        });
        return;
      }
      if (ctx.sub === "show") {
        const label = String(ctx.args.name).toLowerCase();
        const found = g.tags[label];
        if (!found) {
          await reply(ctx.interaction, badPayload(`There is no tag called **${label}**.`));
          return;
        }
        found.uses = (found.uses || 0) + 1;
        save();
        await reply(ctx.interaction, found.content);
        return;
      }
      if (!(await requireStaff(client, ctx))) return;
      if (ctx.sub === "create" || ctx.sub === "edit") {
        const label = String(ctx.args.name).toLowerCase().slice(0, 32);
        if (ctx.sub === "create" && g.tags[label]) {
          await reply(ctx.interaction, badPayload(`The tag **${label}** exists. Use /tag edit.`));
          return;
        }
        if (ctx.sub === "edit" && !g.tags[label]) {
          await reply(ctx.interaction, badPayload(`There is no tag called **${label}**.`));
          return;
        }
        g.tags[label] = {
          content: String(ctx.args.text).slice(0, 2000),
          authorId: String(ctx.user.id),
          uses: g.tags[label]?.uses || 0,
        };
        save();
        await reply(ctx.interaction, okPayload(`Saved. People can use **${g.prefix}${label}**.`));
        return;
      }
      if (ctx.sub === "delete") {
        const label = String(ctx.args.name).toLowerCase();
        if (!g.tags[label]) {
          await reply(ctx.interaction, badPayload(`There is no tag called **${label}**.`));
          return;
        }
        delete g.tags[label];
        save();
        await reply(ctx.interaction, okPayload(`Deleted **${label}**.`));
        return;
      }
      await reply(ctx.interaction, badPayload("Use create, edit, delete, show or list."));
    } catch (error) {
      console.error(`/tag failed: ${error.message}`);
      await reply(ctx.interaction, badPayload(`That did not work. ${error.message}`));
    }
  },
};

const autoresponder = {
  name: "autoresponder",
  async run(client, ctx) {
    if (!(await requireStaff(client, ctx))) return;
    const g = guild(ctx.guildId);
    try {
      if (ctx.sub === "list") {
        if (!g.autoresponders.length) {
          await reply(ctx.interaction, badPayload("There are no autoresponders yet."));
          return;
        }
        const lines = g.autoresponders.map((a) => `**${a.trigger}** → ${cleanText(a.response, 80)}`);
        await reply(ctx.interaction, {
          embeds: [embed({ title: "Autoresponders", description: lines.join("\n") })],
        });
        return;
      }
      if (ctx.sub === "add") {
        const trigger = String(ctx.args.trigger).toLowerCase().trim().slice(0, 100);
        const existing = g.autoresponders.find((a) => a.trigger === trigger);
        if (existing) {
          existing.response = String(ctx.args.answer).slice(0, 1000);
        } else {
          g.autoresponders.push({ trigger, response: String(ctx.args.answer).slice(0, 1000) });
        }
        save();
        await reply(ctx.interaction, okPayload(`Dynity will answer when someone says **${trigger}**.`));
        return;
      }
      if (ctx.sub === "remove") {
        const trigger = String(ctx.args.trigger).toLowerCase().trim();
        const before = g.autoresponders.length;
        g.autoresponders = g.autoresponders.filter((a) => a.trigger !== trigger);
        save();
        await reply(
          ctx.interaction,
          g.autoresponders.length === before
            ? badPayload(`There is no answer for **${trigger}**.`)
            : okPayload(`Removed **${trigger}**.`),
        );
        return;
      }
      await reply(ctx.interaction, badPayload("Use add, remove or list."));
    } catch (error) {
      console.error(`/autoresponder failed: ${error.message}`);
      await reply(ctx.interaction, badPayload(`That did not work. ${error.message}`));
    }
  },
};

const highlight = {
  name: "highlight",
  async run(client, ctx) {
    const g = guild(ctx.guildId);
    const userId = String(ctx.user.id);
    const mine = g.highlights[userId] ?? [];
    try {
      if (ctx.sub === "list") {
        await reply(
          ctx.interaction,
          mine.length
            ? okPayload(`You watch: ${mine.map((p) => `**${p}**`).join(", ")}`)
            : badPayload("You watch no phrases yet. Add one with /highlight add."),
        );
        return;
      }
      if (ctx.sub === "add") {
        const phrase = String(ctx.args.phrase).toLowerCase().trim().slice(0, 60);
        if (mine.includes(phrase)) {
          await reply(ctx.interaction, badPayload(`You already watch **${phrase}**.`));
          return;
        }
        if (mine.length >= 10) {
          await reply(ctx.interaction, badPayload("You can watch 10 phrases at most."));
          return;
        }
        mine.push(phrase);
        g.highlights[userId] = mine;
        save();
        await reply(ctx.interaction, okPayload(`You now get a message when someone says **${phrase}**.`));
        return;
      }
      if (ctx.sub === "remove") {
        const phrase = String(ctx.args.phrase).toLowerCase().trim();
        g.highlights[userId] = mine.filter((p) => p !== phrase);
        save();
        await reply(ctx.interaction, okPayload(`You no longer watch **${phrase}**.`));
        return;
      }
      await reply(ctx.interaction, badPayload("Use add, remove or list."));
    } catch (error) {
      console.error(`/highlight failed: ${error.message}`);
      await reply(ctx.interaction, badPayload(`That did not work. ${error.message}`));
    }
  },
};

export const handlers = [tag, autoresponder, highlight];
