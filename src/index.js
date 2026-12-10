import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Client } from "freedm.js";
import { commands, guildOnly } from "./commands.js";
import {
  load,
  save,
  acquireLock,
  startBackups,
  onSave,
  replace,
  dataFile,
  snapshotText,
} from "./db.js";
import * as d1 from "./d1.js";
import { startHeartbeat, stopHeartbeat } from "./status.js";
import { reply, bad, formatDuration, publicError } from "./lib.js";
import * as moderation from "./handlers/moderation.js";
import * as config from "./handlers/config.js";
import * as roles from "./handlers/roles.js";
import * as tags from "./handlers/tags.js";
import * as utility from "./handlers/utility.js";
import * as fun from "./handlers/fun.js";
import * as giveaway from "./handlers/giveaway.js";
import { wire, tick as eventTick } from "./events.js";
import { buildContext } from "./context.js";

const started = Date.now();
const handlers = new Map();

for (const module of [moderation, config, roles, tags, utility, fun, giveaway]) {
  for (const handler of module.handlers) handlers.set(handler.name, handler);
}

async function handleInteraction(client, interaction) {
  try {
    if (typeof interaction.isButton === "function" && interaction.isButton()) {
      await giveaway.onComponent(client, interaction);
      return;
    }
    if (typeof interaction.isSelectMenu === "function" && interaction.isSelectMenu()) return;
    if (typeof interaction.isAutocomplete === "function" && interaction.isAutocomplete()) return;
    if (typeof interaction.isChatInput === "function" && !interaction.isChatInput()) return;

    const commandName = interaction.commandName;
    const handler = handlers.get(commandName);
    if (!handler) {
      await reply(interaction, bad(`I do not know the command ${commandName}.`));
      return;
    }
    const ctx = buildContext(interaction);
    if (guildOnly.has(commandName) && !ctx.guildId) {
      await reply(interaction, bad("Use this command in a server, not in a direct message."));
      return;
    }
    await handler.run(client, ctx);
  } catch (error) {
    console.error(`Interaction failed: ${error.message}`);
    await reply(interaction, bad(publicError(error)));
  }
}

async function main() {
  const token = process.env.FREEDM_TOKEN;
  if (!token || token.startsWith("your_token")) {
    console.error("FREEDM_TOKEN is not set.");
    console.error("Put your bot token in .env after FREEDM_TOKEN=, then start with npm start.");
    console.error("On a host, set FREEDM_TOKEN as an environment variable.");
    process.exit(1);
  }

  if (!acquireLock()) process.exit(1);

  // A free host starts with an empty disk. Read the last copy from D1 first.
  if (d1.enabled) {
    let localMtime = 0;
    let localGuilds = 0;
    try {
      const local = JSON.parse(readFileSync(dataFile(), "utf8"));
      localGuilds = Object.keys(local?.guilds ?? {}).length;
      localMtime = statSync(dataFile()).mtimeMs;
    } catch {
      // No usable local file. Let D1 supply the data.
    }
    const copy = await d1.restore(localMtime, localGuilds);
    if (copy) {
      if (replace(copy.text)) console.log("Restored the data from D1.");
      else console.error("The D1 copy is not valid JSON. Keeping the local data.");
    }
  }

  load();
  startBackups();
  onSave((text) => d1.schedule(text));
  if (d1.enabled) d1.schedule(snapshotText());

  const client = new Client({ token });

  client.on("ready", async ({ user }) => {
    console.log(`Online as @${user?.handle ?? user?.name ?? "unknown"}`);
    // The dashboard listens for this to show the bot as online.
    process.send?.({ type: "ready", handle: user?.handle ?? null, guilds: client.guilds?.size ?? 0 });
    // The supervisor reads this file to notice a frozen bot.
    startHeartbeat();
    try {
      await client.commands.set(commands);
      console.log(`Registered ${commands.length} slash commands.`);
    } catch (error) {
      console.error(`Could not register the commands: ${error.message}`);
    }
    try {
      await client.user.setPresence({ status: "online", activity: { type: "watching", name: "over the server" } });
    } catch {
      // Presence is an extra.
    }
  });

  wire(client);
  client.on("disconnect", (info) => {
    console.error(`The gateway closed (${info?.code ?? "?"}). Waiting for it to connect again.`);
    process.send?.({ type: "disconnect", code: info?.code ?? null, reason: info?.reason ?? null });
  });
  client.on("error", (error) => {
    const code = Number(error?.status ?? error?.code);
    if ([4004, 4013, 4014].includes(code)) {
      process.send?.({ type: "fatal", code, message: error.message });
    }
  });
  client.on("interaction", (interaction) => handleInteraction(client, interaction));

  const timer = setInterval(() => {
    Promise.all([eventTick(client), giveaway.tick(client)]).catch((error) =>
      console.error(`Timer failed: ${error.message}`),
    );
  }, 20000);
  timer.unref?.();

  console.log(`Dynity starting. ${commands.length} commands loaded.`);

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    stopHeartbeat();
    save();
    // The dashboard sends SIGKILL after 5 seconds. Do not wait longer than this.
    const flushed = await Promise.race([
      d1.flush(),
      new Promise((resolve) => setTimeout(() => resolve(false), 4000)),
    ]);
    if (!flushed && d1.enabled) {
      console.error("D1 did not answer before shutdown. The last change is in the local file only.");
    }
    console.log(`Offline after ${formatDuration((Date.now() - started) / 1000)}.`);
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  // If the dashboard goes away, the bot stops too, so no lonely bot stays behind.
  process.on("disconnect", () => void shutdown());

  try {
    await client.login();
  } catch (error) {
    console.error(`Could not connect: ${error.message}`);
    if (String(error.message).includes("4014")) {
      console.error("Turn on Message content and Server members in the Bot tab of the portal.");
    }
    if (String(error.message).includes("4004")) {
      console.error("The token is wrong. Copy it again from the Bot tab.");
    }
    process.exit(1);
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  await main();
}
