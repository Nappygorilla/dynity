// Runs the bot as a child process and keeps it alive. It starts the bot,
// starts it again after a crash with a longer wait each time, restarts a bot
// that came online and then lost the gateway, and restarts a frozen bot when
// its heartbeat is too old.
import { spawn } from "node:child_process";
import {
  HEARTBEAT_EVERY_MS,
  HEARTBEAT_STALE_MS,
  clearHeartbeat,
  heartbeatAge,
} from "./status.js";

const FIRST_WAIT_MS = 5000;
const MAX_WAIT_MS = 60000;
const KILL_WAIT_MS = 5000;
const STABLE_MS = 60000;

export function createSupervisor({
  root,
  log = console.log,
  readyTimeoutMs = Number(process.env.DASHBOARD_READY_TIMEOUT_MS) || 120000,
  reconnectTimeoutMs = Number(process.env.DASHBOARD_RECONNECT_TIMEOUT_MS) || 90000,
} = {}) {
  const readyTimeout = Math.max(1000, readyTimeoutMs);
  const reconnectTimeout = Math.max(1000, reconnectTimeoutMs);

  let child = null;
  let state = "starting";
  let handle = null;
  let guilds = null;
  let processStartedAt = null;
  let restarts = 0;
  let lastExit = null;
  let lastHeartbeatAge = null;
  let restartDelay = FIRST_WAIT_MS;
  let restartTimer = null;
  let stableTimer = null;
  let readyTimer = null;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  let stopping = false;
  let restarting = false;
  let closing = false;

  function clearWatchdogs() {
    clearTimeout(readyTimer);
    readyTimer = null;
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  function watchStartup(proc) {
    clearTimeout(readyTimer);
    readyTimer = setTimeout(() => {
      readyTimer = null;
      if (child !== proc || state === "online") return;
      log(`The bot did not report online in ${Math.round(readyTimeout / 1000)} seconds. Restarting.`);
      void recycle("Restarting the bot: it did not come online.", true);
    }, readyTimeout);
  }

  function watchReconnect() {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (state !== "reconnecting") return;
      log(`The bot did not connect again in ${Math.round(reconnectTimeout / 1000)} seconds. Restarting.`);
      void recycle("Restarting the bot: the gateway did not come back.", true);
    }, reconnectTimeout);
  }

  // Read the heartbeat file every ten seconds. An old file means a frozen bot.
  function watchHeartbeat() {
    if (heartbeatTimer) return;
    heartbeatTimer = setInterval(() => {
      if (!child || state !== "online" || !processStartedAt) return;
      const age = heartbeatAge();
      lastHeartbeatAge = age;
      if (Date.now() - processStartedAt <= HEARTBEAT_STALE_MS) return;
      if (age <= HEARTBEAT_STALE_MS) return;
      const shown = Number.isFinite(age) ? `${Math.round(age / 1000)} seconds` : "no heartbeat";
      log(`The bot is frozen (${shown}). Restarting.`);
      void recycle("Restarting the bot: it stopped writing its heartbeat.", true);
    }, HEARTBEAT_EVERY_MS);
    heartbeatTimer.unref?.();
  }

  function startBot() {
    if (child || stopping || closing) return false;
    state = "starting";
    handle = null;
    guilds = null;
    processStartedAt = Date.now();
    lastHeartbeatAge = null;
    clearHeartbeat();

    const proc = spawn(process.execPath, ["--env-file-if-exists=.env", "src/index.js"], {
      cwd: root,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    child = proc;
    log("Starting the bot.");
    watchStartup(proc);

    const read = (chunk) => {
      for (const line of chunk.toString("utf8").split(/\r?\n/)) {
        if (line.trim()) log(line);
      }
    };
    proc.stdout.on("data", read);
    proc.stderr.on("data", read);

    proc.on("message", (message) => {
      if (child !== proc || stopping || closing) return;

      if (message?.type === "ready") {
        state = "online";
        handle = typeof message.handle === "string" ? message.handle : null;
        guilds = Number.isInteger(message.guilds) ? message.guilds : null;
        clearWatchdogs();
        log("The bot says it is online.");
        clearTimeout(stableTimer);
        stableTimer = setTimeout(() => {
          restartDelay = FIRST_WAIT_MS;
        }, STABLE_MS);
        stableTimer.unref?.();
        return;
      }

      if (message?.type === "disconnect") {
        state = "reconnecting";
        log(`The bot lost the gateway (${message.code ?? "?"}). Waiting for it to connect again.`);
        watchReconnect();
        return;
      }

      if (message?.type === "fatal") {
        log(`The bot hit a fatal gateway error (${message.code ?? "?"}). Restarting.`);
        void recycle("Restarting the bot after a fatal gateway error.", true);
        return;
      }

      if (message?.type === "error") {
        log(`Bot error: ${message.message ?? "unknown"}`);
      }
    });

    proc.on("error", (error) => {
      log(`Could not start the bot: ${error.message}`);
    });

    proc.on("exit", (code, signal) => {
      if (child !== proc) return;
      child = null;
      processStartedAt = null;
      stopHeartbeatFile(proc);
      clearWatchdogs();
      clearTimeout(stableTimer);
      stableTimer = null;
      lastExit = { code: code ?? null, signal: signal ?? null, at: Date.now() };

      if (stopping || closing) {
        state = "stopped";
        return;
      }

      state = "restarting";
      restarts += 1;
      const wait = restartDelay;
      restartDelay = Math.min(restartDelay * 2, MAX_WAIT_MS);
      log(`The bot stopped (${signal ?? `code ${code}`}). Starting it again in ${Math.round(wait / 1000)} seconds.`);
      restartTimer = setTimeout(() => {
        restartTimer = null;
        startBot();
      }, wait);
      restartTimer.unref?.();
    });

    watchHeartbeat();
    return true;
  }

  function stopHeartbeatFile(proc) {
    if (proc?.pid) clearHeartbeat(proc.pid);
  }

  function stopChild() {
    const proc = child;
    if (!proc) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        resolve();
      };
      const killTimer = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {
          // Already gone.
        }
      }, KILL_WAIT_MS);
      killTimer.unref?.();
      proc.once("exit", finish);
      try {
        proc.kill("SIGTERM");
      } catch {
        finish();
      }
    });
  }

  async function recycle(reason, automatic) {
    if (restarting || closing) return false;
    restarting = true;
    stopping = true;
    clearTimeout(restartTimer);
    restartTimer = null;
    clearWatchdogs();
    state = "restarting";
    log(reason);
    if (automatic) restarts += 1;
    await stopChild();
    stopping = false;
    restarting = false;
    if (closing) {
      state = "stopped";
      return true;
    }
    startBot();
    return true;
  }

  // The dashboard buttons use these.
  function start() {
    if (child || restarting || closing) return false;
    stopping = false;
    restartDelay = FIRST_WAIT_MS;
    return startBot();
  }

  async function stop() {
    if (closing) return false;
    clearTimeout(restartTimer);
    restartTimer = null;
    clearWatchdogs();
    clearTimeout(stableTimer);
    stableTimer = null;
    stopping = true;
    restarting = true;
    log("Stop asked from the dashboard.");
    await stopChild();
    stopping = false;
    restarting = false;
    state = "stopped";
    return true;
  }

  async function restart(reason = "Restart asked from the dashboard.") {
    return recycle(reason, false);
  }

  async function shutdown() {
    if (closing) return false;
    closing = true;
    stopping = true;
    clearTimeout(restartTimer);
    restartTimer = null;
    clearWatchdogs();
    clearTimeout(stableTimer);
    stableTimer = null;
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    await stopChild();
    state = "stopped";
    return true;
  }

  function snapshot() {
    const age = state === "online" ? heartbeatAge() : null;
    return {
      status: state,
      handle,
      guilds,
      botUptime: processStartedAt ? Math.max(0, Math.floor((Date.now() - processStartedAt) / 1000)) : null,
      restarts,
      lastExit,
      heartbeatAge: Number.isFinite(age) ? Math.round(age / 1000) : null,
      canStart: !child && !restarting && !closing,
      canStop: Boolean(child) && !restarting && !closing,
    };
  }

  return { start, stop, restart, shutdown, snapshot };
}
