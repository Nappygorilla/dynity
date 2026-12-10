// A build check: the command list must be valid for Freedm, and every command
// must have a handler. Run with: npm run check
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { commands } from "../src/commands.js";
import * as moderation from "../src/handlers/moderation.js";
import * as config from "../src/handlers/config.js";
import * as roles from "../src/handlers/roles.js";
import * as tags from "../src/handlers/tags.js";
import * as utility from "../src/handlers/utility.js";
import * as fun from "../src/handlers/fun.js";
import * as giveaway from "../src/handlers/giveaway.js";

const problems = [];
const NAME = /^[a-z0-9_-]{1,32}$/;
const TYPES = new Set([
  "string", "integer", "number", "boolean", "user", "channel", "role",
  "subcommand", "group",
]);

if (commands.length > 50) problems.push(`Too many commands: ${commands.length} of 50`);

const seen = new Set();
for (const command of commands) {
  if (!NAME.test(command.name)) problems.push(`Bad command name: ${command.name}`);
  if (seen.has(command.name)) problems.push(`Doubled command name: ${command.name}`);
  seen.add(command.name);
  if (!command.description || command.description.length > 100) {
    problems.push(`Description is wrong length: ${command.name}`);
  }
  checkLevel(command.options ?? [], command.name, "top");
}

function checkLevel(options, where, kind) {
  if (!options.length) return;
  const hasSub = options.some((option) => option.type === "subcommand");
  const hasGroup = options.some((option) => option.type === "group");
  const hasPlain = options.some((option) => option.type !== "subcommand" && option.type !== "group");

  if ((hasSub || hasGroup) && hasPlain) problems.push(`${where}: mixes subcommands with plain options`);
  if (kind === "group" && !hasSub) problems.push(`${where}: a group must hold subcommands`);
  if (kind === "subcommand" && hasPlain === false && options.length === 0) return;

  let sawOptional = false;
  for (const option of options) {
    if (!NAME.test(option.name)) problems.push(`${where}: bad option name ${option.name}`);
    if (!TYPES.has(option.type)) problems.push(`${where}.${option.name}: bad type ${option.type}`);
    if (!option.description || option.description.length > 100) {
      problems.push(`${where}.${option.name}: description is wrong length`);
    }
    if (option.type === "subcommand" || option.type === "group") {
      if (option.required) problems.push(`${where}.${option.name}: subcommands cannot be required`);
    } else {
      if (option.required && sawOptional) {
        problems.push(`${where}.${option.name}: a required option follows an optional one`);
      }
      if (!option.required) sawOptional = true;
    }
    if (option.choices && option.choices.length > 25) {
      problems.push(`${where}.${option.name}: more than 25 choices`);
    }
    if (option.type === "subcommand" || option.type === "group") {
      checkLevel(option.options ?? [], `${where} ${option.name}`, option.type);
    }
  }
}

const registered = new Set();
for (const module of [moderation, config, roles, tags, utility, fun, giveaway]) {
  for (const handler of module.handlers ?? []) {
    if (typeof handler.run !== "function") problems.push(`Handler ${handler.name} has no run function`);
    registered.add(handler.name);
  }
}

for (const command of commands) {
  if (!registered.has(command.name)) problems.push(`No handler for /${command.name}`);
}
for (const name of registered) {
  if (!seen.has(name)) problems.push(`Handler ${name} has no command`);
}

// Build real interactions with the library, so a broken option reader fails here.
const { Rest, ChatInputInteraction } = await import("freedm.js");
const { buildContext } = await import("../src/context.js");
const rest = new Rest({ token: "test" });
const interaction = (data) =>
  new ChatInputInteraction(rest, {
    id: "1",
    token: "t",
    type: "command",
    channelId: 42,
    guildId: 3,
    user: { id: 7, handle: "mira", name: "Mira", avatar: null },
    data: { kind: "chat", ...data },
    createdAt: 0,
  });
const empty = { users: {}, channels: {}, roles: {} };

const flat = buildContext(
  interaction({ name: "poll", options: [{ name: "question", type: "string", value: "Tea?" }], resolved: empty }),
);
if (flat.sub !== null || flat.args.question !== "Tea?") problems.push("Reader: plain options");

const nested = buildContext(
  interaction({
    name: "mod",
    options: [
      {
        name: "subcommand",
        type: "subcommand",
        options: [{ name: "who", type: "user", value: 9 }, { name: "reason", type: "string", value: "spam" }],
      },
    ],
    resolved: { users: { 9: { id: 9, handle: "noah", name: "Noah", avatar: null, bot: false } }, channels: {}, roles: {} },
  }),
);
if (nested.sub !== "ban" || nested.args.who !== 9) problems.push("Reader: subcommand");
if (nested.userArg("who").name !== "Noah") problems.push("Reader: resolved user");

const grouped = buildContext(
  interaction({
    name: "config",
    options: [
      { name: "modrole", type: "group", options: [{ name: "add", type: "subcommand", options: [{ name: "role", type: "role", value: 55 }] }] },
    ],
    resolved: { users: {}, channels: {}, roles: { 55: { id: 55, name: "Mods", color: "#ffffff" } } },
  }),
);
if (grouped.group !== "modrole" || grouped.sub !== "add" || grouped.args.role !== 55) {
  problems.push("Reader: subcommand group");
}

// The bot and dashboard entry points are not imported above. Check their syntax.
for (const file of ["src/index.js", "src/dashboard.js", "src/supervisor.js", "src/status.js", "src/d1.js"]) {
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  } catch (error) {
    const detail = String(error.stderr ?? "").trim().split("\n").pop();
    problems.push(`Syntax error in ${file}${detail ? `: ${detail}` : ""}`);
  }
}

// The Publish button builds this project as a static site. It needs index.html at
// the root and a "build" script that runs "vite build", with vite installed.
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const siteDeps = { ...pkg.dependencies, ...pkg.devDependencies };
if (!existsSync(new URL("../index.html", import.meta.url))) {
  problems.push("Missing index.html for the site build");
}
if (typeof siteDeps.vite !== "string") problems.push("The site build needs vite installed");
if (!/(?:^|\s)vite\s+build(?:\s|$)/.test(pkg.scripts?.build ?? "")) {
  problems.push('The "build" script must run "vite build"');
}
for (const file of ["site/style.css", "site/main.js"]) {
  if (!existsSync(new URL(`../${file}`, import.meta.url))) problems.push(`Missing ${file}`);
}

if (problems.length) {
  console.error("Check failed:");
  for (const problem of problems) console.error(` - ${problem}`);
  process.exit(1);
}

console.log(`Check passed: ${commands.length} commands, ${registered.size} handlers.`);
