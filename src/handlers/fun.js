import { bad as badPayload, ok as okPayload, embed, COLORS, reply, pick, randomInt } from "../lib.js";

const roll = {
  name: "roll",
  async run(client, ctx) {
    const input = String(ctx.args.dice || "1d6").toLowerCase().replace(/\s+/g, "");
    const match = input.match(/^(\d*)d(\d+)$/);
    if (!match) {
      await reply(ctx.interaction, badPayload("Write the dice like `2d6` or `d20`."));
      return;
    }
    const count = Math.min(20, Math.max(1, Number(match[1] || 1)));
    const sides = Math.min(1000, Math.max(2, Number(match[2])));
    const results = Array.from({ length: count }, () => randomInt(sides) + 1);
    const total = results.reduce((sum, value) => sum + value, 0);
    await reply(ctx.interaction, {
      embeds: [
        embed({
          title: `Rolled ${count}d${sides}`,
          description: `**${total}**${count > 1 ? `\n${results.join(" + ")}` : ""}`,
          color: COLORS.main,
        }),
      ],
    });
  },
};

const flip = {
  name: "flip",
  async run(client, ctx) {
    const side = pick(["Heads", "Tails"]);
    await reply(ctx.interaction, okPayload(`The coin landed on **${side}**.`));
  },
};

const rps = {
  name: "rps",
  async run(client, ctx) {
    const mine = String(ctx.args.pick);
    const theirs = pick(["rock", "paper", "scissors"]);
    const beats = { rock: "scissors", paper: "rock", scissors: "paper" };
    let result = "It is a draw.";
    if (mine !== theirs) result = beats[mine] === theirs ? "You win." : "I win.";
    await reply(
      ctx.interaction,
      okPayload(`You picked **${mine}**. I picked **${theirs}**. ${result}`),
    );
  },
};

export const handlers = [roll, flip, rps];
