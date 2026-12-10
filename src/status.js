// A small heartbeat file. The bot writes it, the supervisor reads it. A frozen
// bot still holds its process, so the file shows the bot is stuck.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export const HEARTBEAT_EVERY_MS = 10000;
export const HEARTBEAT_STALE_MS = 90000;

export function heartbeatFile() {
  return process.env.HEARTBEAT_FILE || join(root, "data", "bot-heartbeat.json");
}

let timer = null;

function writeBeat() {
  try {
    mkdirSync(dirname(heartbeatFile()), { recursive: true });
    writeFileSync(heartbeatFile(), JSON.stringify({ pid: process.pid, at: Date.now() }));
  } catch (error) {
    console.error(`Could not write the heartbeat: ${error.message}`);
  }
}

// Start this after login, so the supervisor only sees a live bot as online.
export function startHeartbeat() {
  if (timer) return;
  writeBeat();
  timer = setInterval(writeBeat, HEARTBEAT_EVERY_MS);
  timer.unref?.();
}

export function stopHeartbeat() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}

export function readHeartbeat() {
  try {
    const value = JSON.parse(readFileSync(heartbeatFile(), "utf8"));
    const at = Number(value?.at);
    if (!Number.isFinite(at)) return null;
    const pid = Number(value?.pid);
    return { at, pid: Number.isFinite(pid) ? pid : null };
  } catch {
    return null;
  }
}

// Infinity means there is no heartbeat file at all.
export function heartbeatAge(now = Date.now()) {
  const beat = readHeartbeat();
  return beat ? Math.max(0, now - beat.at) : Infinity;
}

// Remove the file of a bot that stopped, but never the file of a live one.
export function clearHeartbeat(pid) {
  if (pid) {
    const beat = readHeartbeat();
    if (beat?.pid && beat.pid !== pid) return;
  }
  try {
    rmSync(heartbeatFile(), { force: true });
  } catch {
    // A missing file is fine.
  }
}
