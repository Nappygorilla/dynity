import { guild, save, allGuildIds } from "../db.js";
import {
  bad as badPayload,
  ok as okPayload,
  embed,
  COLORS,
  reply,
  think,
  finish as finishInteraction,
  parseDuration,
  formatDuration,
  timestamp,
  requireStaff,
  randomInt,
  cleanText,
} from "../lib.js";

function shuffle(list) {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = randomInt(index + 1);
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

function panel(giveaway, ended, winners) {
  const lines = [`Prize: **${giveaway.prize}**`];
  if (ended) {
    lines.push(winners.length ? `Winners: ${winners.map((w) => `<@${w}>`).join(", ")}` : "No one entered.");
  } else {
    lines.push(`Ends ${timestamp(giveaway.endsAt)}`);
    lines.push(`${giveaway.winners} winner${giveaway.winners === 1 ? "" : "s"}`);
    lines.push("Press the button to enter.");
  }
  return [
    embed({
      title: ended ? "Giveaway ended" : "Giveaway",
      description: lines.join("\n"),
      color: ended ? COLORS.muted : COLORS.ok,
      footer: `Id ${giveaway.id}`,
    }),
  ];
}

async function finish(client, guildId, giveaway, { reroll = false } = {}) {
  const g = guild(guildId);
  const entered = shuffle(g.entries[giveaway.id] ?? []);
  const winners = entered.slice(0, Math.max(1, giveaway.winners));
  if (!reroll) giveaway.ended = true;
  save();
  try {
    await client.rest.messages.edit(Number(giveaway.messageId), {
      embeds: panel(giveaway, true, winners),
      components: [],
    });
  } catch (error) {
    console.error(`Could not edit the giveaway message: ${error.message}`);
  }
  const text = winners.length
    ? `${reroll ? "New winners" : "Winners"}: ${winners.map((w) => `<@${w}>`).join(", ")} — prize: **${giveaway.prize}**`
    : "No one entered the giveaway.";
  try {
    await client.rest.messages.send(giveaway.channelId, {
      content: text,
      allowedMentions: winners.length ? { parse: ["users"] } : undefined,
    });
  } catch (error) {
    console.error(`Could not post giveaway winners: ${error.message}`);
  }
  return winners;
}

const giveaway = {
  name: "giveaway",
  async run(client, ctx) {
    if (!(await requireStaff(client, ctx))) return;
    const g = guild(ctx.guildId);
    try {
      if (ctx.sub === "start") {
        const seconds = parseDuration(ctx.args.time);
        if (!seconds || seconds < 30) {
          await reply(ctx.interaction, badPayload("Give a time of 30 seconds or more, like `1h` or `2d`."));
          return;
        }
        const entry = {
          id: `${Date.now().toString(36)}${randomInt(1000)}`,
          guildId: String(ctx.guildId),
          channelId: String(ctx.channelId),
          messageId: null,
          prize: String(ctx.args.prize).slice(0, 200),
          winners: Math.max(1, Number(ctx.args.winners ?? 1)),
          endsAt: Date.now() + seconds * 1000,
          ended: false,
          hostId: String(ctx.user.id),
        };
        const message = await client.rest.messages.send(ctx.channelId, {
          embeds: panel(entry, false, []),
          components: [
            {
              type: "row",
              components: [
                { type: "button", style: "primary", label: "Enter", customId: `gw:${entry.id}` },
              ],
            },
          ],
        });
        entry.messageId = String(message?.id ?? "");
        if (!entry.messageId) {
          await reply(ctx.interaction, badPayload("I could not read the id of the giveaway message."));
          return;
        }
        g.giveaways.push(entry);
        g.entries[entry.id] = [];
        save();
        await reply(
          ctx.interaction,
          okPayload(`Giveaway started. It ends ${timestamp(entry.endsAt)} after ${formatDuration(seconds)}.`),
        );
        return;
      }
      if (ctx.sub === "end" || ctx.sub === "reroll") {
        const messageId = String(ctx.args.message);
        const found = g.giveaways.find((item) => String(item.messageId) === messageId);
        if (!found) {
          await reply(ctx.interaction, badPayload("I have no giveaway on that message."));
          return;
        }
        await think(ctx.interaction);
        const winners = await finish(client, ctx.guildId, found, { reroll: ctx.sub === "reroll" });
        await finishInteraction(
          ctx.interaction,
          winners.length
            ? okPayload(`Winners: ${winners.map((w) => `<@${w}>`).join(", ")}`)
            : badPayload("No one entered."),
        );
        return;
      }
      await reply(ctx.interaction, badPayload("Use start, end or reroll."));
    } catch (error) {
      console.error(`/giveaway failed: ${error.message}`);
      await reply(ctx.interaction, badPayload(`That did not work. ${error.message}`));
    }
  },
};

export const handlers = [giveaway];

export async function onComponent(client, interaction) {
  const customId = String(interaction.customId ?? "");
  if (!customId.startsWith("gw:")) return false;
  const id = customId.slice(3);
  const guildId = interaction.guildId;
  try {
    const g = guild(guildId);
    const found = g.giveaways.find((item) => item.id === id);
    if (!found) {
      await reply(interaction, badPayload("This giveaway is gone."));
      return true;
    }
    if (found.ended) {
      await reply(interaction, badPayload("This giveaway has ended."));
      return true;
    }
    const userId = String(interaction.user?.id);
    const list = g.entries[id] ?? [];
    if (list.includes(userId)) {
      await reply(interaction, badPayload("You are already in."));
      return true;
    }
    list.push(userId);
    g.entries[id] = list;
    save();
    await reply(interaction, okPayload(`You are in. Good luck with **${cleanText(found.prize, 100)}**.`));
  } catch (error) {
    console.error(`Giveaway button failed: ${error.message}`);
  }
  return true;
}

export async function tick(client) {
  const now = Date.now();
  let ended = 0;
  for (const guildId of allGuildIds()) {
    const g = guild(guildId);
    for (const item of g.giveaways) {
      if (item.ended || item.messageId === null) continue;
      if (item.endsAt > now) continue;
      await finish(client, guildId, item);
      ended += 1;
    }
  }
  return ended;
}
