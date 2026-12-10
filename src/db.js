import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  existsSync,
  unlinkSync,
  copyFileSync,
  readdirSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { backup as backupRemote } from "./d1.js";

const here = dirname(fileURLToPath(import.meta.url));
// npm start loads .env with Node. Other entry points must set DATA_FILE themselves.
const file = process.env.DATA_FILE || join(here, "..", "data", "db.json");

function defaults() {
  return {
    prefix: "?",
    modRoles: [],
    modlog: null,
    welcome: { channelId: null, message: null },
    leave: { channelId: null, message: null },
    autoroles: [],
    ignore: { channels: [], roles: [], users: [] },
    automod: {
      enabled: true,
      words: [],
      rules: { invites: true, links: false, spam: true, mentions: true, caps: true },
      action: "delete",
    },
    locked: [],
    ranks: {},
    reactionRoles: [],
    tags: {},
    autoresponders: [],
    highlights: {},
    cases: [],
    notes: {},
    counter: 1,
    reminders: [],
    giveaways: [],
    entries: {},
    afk: {},
    temproles: [],
  };
}

let store = { guilds: {} };
let saveListener = null;

// The database calls this after every successful write, so D1 can keep a copy.
export function onSave(listener) {
  saveListener = listener;
}

export function dataFile() {
  return file;
}

export function snapshotText() {
  return JSON.stringify(store, null, 2);
}

// Put a D1 copy in place before load(). The text must be a whole database.
export function replace(text) {
  try {
    const parsed = JSON.parse(text);
    if (!parsed?.guilds) return false;
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, text);
    renameSync(tmp, file);
    return true;
  } catch (error) {
    console.error(`Could not use the D1 copy: ${error.message}`);
    return false;
  }
}

// Fill in keys that an older data file does not have.
function normalize(g) {
  const base = defaults();
  for (const key of Object.keys(base)) {
    if (g[key] === undefined) g[key] = base[key];
  }
  g.ignore = { ...base.ignore, ...g.ignore };
  g.automod = { ...base.automod, ...g.automod };
  g.automod.rules = { ...base.automod.rules, ...(g.automod.rules ?? {}) };
  if (!Array.isArray(g.automod.words)) g.automod.words = [];
  return g;
}

export function load() {
  if (existsSync(file)) {
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      if (parsed?.guilds) store = parsed;
    } catch (error) {
      console.error(`Could not read ${file}: ${error.message}`);
      console.error("Starting with empty data.");
    }
  }
  store.guilds ??= {};
  for (const g of Object.values(store.guilds)) normalize(g);
  return store;
}

export function guild(id) {
  const key = String(id);
  store.guilds[key] ??= normalize(defaults());
  return store.guilds[key];
}

export function nextCase(g) {
  const id = g.counter;
  g.counter += 1;
  return id;
}

export function createCase(g, data) {
  const entry = { id: nextCase(g), at: Date.now(), active: true, ...data };
  g.cases.push(entry);
  if (g.cases.length > 5000) g.cases.splice(0, g.cases.length - 5000);
  return entry;
}

export function allGuildIds() {
  return Object.keys(store.guilds);
}

// Every change is written at once, so a restart never asks for the setup again.
// write() replaces the file in one atomic rename, so a crash cannot leave half
// a file behind.
export function save() {
  return write();
}

function write() {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    const text = JSON.stringify(store, null, 2);
    writeFileSync(tmp, text);
    renameSync(tmp, file);
    saveListener?.(text);
    return true;
  } catch (error) {
    console.error(`Could not write ${file}: ${error.message}`);
    return false;
  }
}

// Backups: one copy at startup, then one a day. Keep the last seven.
const BACKUP_KEEP = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const backupFolder = join(dirname(file), "backups");

function backupNames() {
  try {
    return readdirSync(backupFolder)
      .filter((name) => name.startsWith(`${basename(file)}.`) && name.endsWith(".bak"))
      .sort();
  } catch {
    return [];
  }
}

function pruneBackups() {
  const names = backupNames();
  const extra = names.length - BACKUP_KEEP;
  for (const name of names.slice(0, Math.max(0, extra))) {
    try {
      unlinkSync(join(backupFolder, name));
    } catch {
      // A copy that is already gone is fine.
    }
  }
}

export async function backupNow() {
  if (!existsSync(file)) return null;
  try {
    mkdirSync(backupFolder, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const target = join(backupFolder, `${basename(file)}.${stamp}.bak`);
    const temp = `${target}.tmp`;
    copyFileSync(file, temp);
    renameSync(temp, target);
    pruneBackups();
    // A free host has no disk. Keep the same copy in D1 when it is set up.
    const remote = await backupRemote(readFileSync(file, "utf8"));
    console.log(remote ? `Backup saved: ${target}` : `Local backup saved, D1 copy failed: ${target}`);
    return { path: target, remote };
  } catch (error) {
    console.error(`Could not make a backup: ${error.message}`);
    return null;
  }
}

export function startBackups() {
  void backupNow();
  const timer = setInterval(() => void backupNow(), DAY_MS);
  timer.unref?.();
  return timer;
}

// Two copies would overwrite each other in the one data file.
const lock = `${file}.lock`;

export function acquireLock() {
  const claim = () => {
    writeFileSync(lock, String(process.pid), { flag: "wx" });
    process.on("exit", () => {
      try {
        unlinkSync(lock);
      } catch {
        // Already gone.
      }
    });
  };

  try {
    mkdirSync(dirname(lock), { recursive: true });
    claim();
    return true;
  } catch (error) {
    if (error.code !== "EEXIST") {
      console.error(`Could not write the lock file: ${error.message}`);
      return true;
    }
  }

  let pid = 0;
  try {
    pid = Number(readFileSync(lock, "utf8"));
  } catch {
    // A broken lock file is replaced below.
  }
  if (pid && pid !== process.pid) {
    try {
      process.kill(pid, 0);
      console.error(`Another Dynity is already running (pid ${pid}). Stop it first.`);
      return false;
    } catch {
      // The old process is gone, so take the lock.
    }
  }

  try {
    unlinkSync(lock);
    claim();
    return true;
  } catch (error) {
    console.error(`Could not take the lock file: ${error.message}`);
    return false;
  }
}
