import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const page = readFileSync(join(root, "src", "dashboard.html"), "utf8");

const password = process.env.DASHBOARD_PASSWORD ?? "";
const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || (process.env.PORT ? "0.0.0.0" : "127.0.0.1");
const isPublic = !["127.0.0.1", "localhost", "::1"].includes(host);
const readyTimeout = Math.max(1000, Number(process.env.DASHBOARD_READY_TIMEOUT_MS) || 120000);
const reconnectTimeout = Math.max(1000, Number(process.env.DASHBOARD_RECONNECT_TIMEOUT_MS) || 90000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`PORT is not a valid port: ${process.env.PORT}`);
  process.exit(1);
}
if (isPublic && !password) {
  console.error("Set DASHBOARD_PASSWORD before you open the dashboard to the internet.");
  console.error("Put DASHBOARD_PASSWORD=some_long_password in .env, then start again.");
  process.exit(1);
}

const logs = [];
const MAX_LOGS = 200;

// Slow down password guessing: ten wrong tries block an address for five minutes.
const failures = new Map();
const MAX_FAILURES = 10;
const FAILURE_WINDOW = 5 * 60 * 1000;

// The host adds the real client address at the end of X-Forwarded-For. Use that
// entry, so one address cannot lock out everyone else behind the proxy.
function clientAddress(req) {
  const forwarded = String(req.headers["x-forwarded-for"] ?? "");
  const last = forwarded.split(",").map((part) => part.trim()).filter(Boolean).pop();
  return last || String(req.socket?.remoteAddress ?? "unknown");
}

function blocked(address) {
  const entry = failures.get(address);
  if (!entry) return false;
  if (Date.now() - entry.at > FAILURE_WINDOW) {
    failures.delete(address);
    return false;
  }
  return entry.count >= MAX_FAILURES;
}

function noteFailure(address) {
  const now = Date.now();
  const entry = failures.get(address);
  if (!entry || now - entry.at > FAILURE_WINDOW) failures.set(address, { count: 1, at: now });
  else {
    entry.count += 1;
    entry.at = now;
  }
  if (failures.size > 1000) failures.clear();
}

let child = null;
let processStartedAt = null;
let state = "starting";
let handle = null;
let guilds = null;
let restarts = 0;
let lastExit = null;
let restartDelay = 5000;
let restartTimer = null;
let stableTimer = null;
let readyTimer = null;
let reconnectTimer = null;
let stopping = false;
let restarting = false;
let lastRestartAt = 0;
let shuttingDown = false;

function addLine(line) {
  const text = String(line).replace(/\x1b\[[0-9;]*m/g, "").trimEnd();
  if (!text) return;
  logs.push(text);
  if (logs.length > MAX_LOGS) logs.splice(0, logs.length - MAX_LOGS);
  console.log(text);
}

// A chunk can stop in the middle of a line, so hold the rest until the newline.
function reader() {
  let rest = "";
  return (chunk) => {
    rest += chunk.toString("utf8");
    const parts = rest.split(/\r?\n/);
    rest = parts.pop() ?? "";
    for (const part of parts) addLine(part);
  };
}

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
    addLine(`The bot did not report online in ${Math.round(readyTimeout / 1000)} seconds. Restarting.`);
    void recycle("Restarting the bot: it did not come online.", true).catch((error) =>
      addLine(`Could not restart the bot: ${error.message}`),
    );
  }, readyTimeout);
}

function watchReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (state !== "reconnecting") return;
    addLine(`The bot did not connect again in ${Math.round(reconnectTimeout / 1000)} seconds. Restarting.`);
    void recycle("Restarting the bot: the gateway did not come back.", true).catch((error) =>
      addLine(`Could not restart the bot: ${error.message}`),
    );
  }, reconnectTimeout);
}

function startBot() {
  if (child || stopping || shuttingDown) return;
  state = "starting";
  handle = null;
  guilds = null;
  processStartedAt = Date.now();

  const proc = spawn(process.execPath, ["--env-file-if-exists=.env", "src/index.js"], {
    cwd: root,
    env: process.env,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  child = proc;
  addLine("Starting the bot.");
  watchStartup(proc);
  proc.stdout.on("data", reader());
  proc.stderr.on("data", reader());

  proc.on("message", (message) => {
    if (child !== proc || stopping || shuttingDown) return;

    if (message?.type === "ready") {
      state = "online";
      handle = typeof message.handle === "string" ? message.handle : null;
      guilds = Number.isInteger(message.guilds) ? message.guilds : null;
      clearWatchdogs();
      addLine("The bot says it is online.");
      clearTimeout(stableTimer);
      stableTimer = setTimeout(() => {
        restartDelay = 5000;
      }, 60000);
      return;
    }

    if (message?.type === "disconnect") {
      state = "reconnecting";
      addLine(`The bot lost the gateway (${message.code ?? "?"}). Waiting for it to connect again.`);
      watchReconnect();
      return;
    }

    if (message?.type === "fatal") {
      addLine(`The bot hit a fatal gateway error (${message.code ?? "?"}). Restarting.`);
      void recycle("Restarting the bot after a fatal gateway error.", true).catch((error) =>
        addLine(`Could not restart the bot: ${error.message}`),
      );
      return;
    }

    if (message?.type === "error") {
      addLine(`Bot error: ${message.message ?? "unknown"}`);
    }
  });

  proc.on("error", (error) => {
    addLine(`Could not start the bot: ${error.message}`);
  });

  proc.on("exit", (code, signal) => {
    if (child !== proc) return;
    child = null;
    processStartedAt = null;
    clearWatchdogs();
    clearTimeout(stableTimer);
    stableTimer = null;
    lastExit = { code: code ?? null, signal: signal ?? null, at: Date.now() };

    if (stopping || shuttingDown) {
      state = "stopped";
      return;
    }

    state = "restarting";
    restarts += 1;
    const wait = restartDelay;
    restartDelay = Math.min(restartDelay * 2, 60000);
    addLine(
      `The bot stopped (${signal ?? `code ${code}`}). Starting it again in ${Math.round(wait / 1000)} seconds.`,
    );
    restartTimer = setTimeout(startBot, wait);
  });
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
    }, 5000);
    proc.once("exit", finish);
    try {
      proc.kill("SIGTERM");
    } catch {
      finish();
    }
  });
}

async function recycle(reason, automatic) {
  if (restarting || shuttingDown) return false;
  restarting = true;
  stopping = true;
  clearTimeout(restartTimer);
  restartTimer = null;
  clearWatchdogs();
  state = "restarting";
  addLine(reason);
  if (automatic) restarts += 1;
  await stopChild();
  stopping = false;
  restarting = false;
  if (shuttingDown) {
    state = "stopped";
  } else {
    startBot();
  }
  return true;
}

async function manualRestart() {
  if (restarting) return false;
  const started = await recycle("Restart asked from the dashboard.", false);
  if (started) lastRestartAt = Date.now();
  return started;
}

function snapshot() {
  return {
    status: state,
    handle,
    guilds,
    botUptime: processStartedAt ? Math.max(0, Math.floor((Date.now() - processStartedAt) / 1000)) : null,
    restarts,
    lastExit,
    logs: logs.slice(-20),
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function safeEqual(a, b) {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

function authorized(req) {
  if (!password) return true;
  const header = req.headers.authorization ?? "";
  if (!header.startsWith("Basic ")) return false;
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const cut = decoded.indexOf(":");
  if (cut === -1) return false;
  return safeEqual(decoded.slice(cut + 1), password);
}

function send(res, code, body, extra = {}) {
  res.writeHead(code, {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex",
    "Cache-Control": "no-store",
    ...extra,
  });
  res.end(body);
}

function text(res, code, body, extra = {}) {
  send(res, code, body, { "Content-Type": "text/plain; charset=utf-8", ...extra });
}

function json(res, code, data) {
  send(res, code, JSON.stringify(data), { "Content-Type": "application/json; charset=utf-8" });
}

const server = createServer(async (req, res) => {
  let path = "/";
  try {
    path = new URL(req.url ?? "/", "http://dashboard").pathname;
  } catch {
    return text(res, 400, "Bad request.\n");
  }

  // The host health check and an uptime pinger use this. It shows no secret.
  if (path === "/health") {
    return json(res, 200, { ok: true, status: state });
  }

  const address = clientAddress(req);
  if (blocked(address)) {
    return text(res, 429, "Too many wrong passwords. Wait five minutes.\n");
  }
  if (!authorized(req)) {
    noteFailure(address);
    // A short delay makes guessing the password slower.
    await sleep(300);
    return text(res, 401, "Password needed.\n", {
      "WWW-Authenticate": 'Basic realm="Dynity", charset="UTF-8"',
    });
  }
  failures.delete(address);

  if (req.method === "GET" && path === "/") {
    return send(res, 200, page, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
  }

  if (req.method === "GET" && path === "/api/status") {
    return json(res, 200, snapshot());
  }

  if (req.method === "POST" && path === "/api/restart") {
    if (req.headers["x-dynity"] !== "restart") {
      return json(res, 403, { error: "Missing the dashboard header." });
    }
    if (restarting) {
      return json(res, 409, { error: "A restart is already running." });
    }
    if (Date.now() - lastRestartAt < 5000) {
      return json(res, 429, { error: "Wait a few seconds, then try again." });
    }
    const ok = await manualRestart();
    return json(res, ok ? 202 : 409, ok ? { ok: true } : { error: "A restart is already running." });
  }

  return text(res, 404, "Not found.\n");
});

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  stopping = true;
  clearTimeout(restartTimer);
  restartTimer = null;
  clearWatchdogs();
  addLine("Dashboard stopping.");
  server.close();
  stopChild().finally(() => process.exit(0));
  setTimeout(() => process.exit(0), 7000).unref?.();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

server.on("error", (error) => {
  console.error(`The dashboard could not use ${host}:${port}: ${error.message}`);
  process.exit(1);
});

server.listen(port, host, () => {
  addLine(`Dashboard ready on http://${host}:${port}`);
  if (password) {
    addLine("The dashboard asks for DASHBOARD_PASSWORD.");
  } else {
    addLine("No password is set. The dashboard listens on this computer only.");
  }
  startBot();
});
