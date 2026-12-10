import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSupervisor } from "./supervisor.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const page = readFileSync(join(root, "src", "dashboard.html"), "utf8");

const password = process.env.DASHBOARD_PASSWORD ?? "";
const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || (process.env.PORT ? "0.0.0.0" : "127.0.0.1");
const isPublic = !["127.0.0.1", "localhost", "::1"].includes(host);
const actionCooldown = 5000;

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

function addLine(line) {
  const text = String(line).replace(/\x1b\[[0-9;]*m/g, "").trimEnd();
  if (!text) return;
  logs.push(text);
  if (logs.length > MAX_LOGS) logs.splice(0, logs.length - MAX_LOGS);
  console.log(text);
}

const supervisor = createSupervisor({ root, log: addLine });

let lastActionAt = 0;
let shuttingDown = false;

// A free host sleeps after 15 minutes without traffic. A request to the app's
// own address counts as traffic, so the service stays awake.
const keepAliveUrl = (process.env.KEEPALIVE_URL || process.env.RENDER_EXTERNAL_URL || "").trim();
const keepAliveEvery = Math.max(60000, Number(process.env.KEEPALIVE_EVERY_MS) || 10 * 60 * 1000);
const keepAliveFirst = Math.max(10000, Number(process.env.KEEPALIVE_FIRST_MS) || 60 * 1000);

function startKeepAlive() {
  if (!keepAliveUrl) {
    addLine("No KEEPALIVE_URL. A free host may sleep when nobody visits.");
    return;
  }
  let target;
  try {
    target = new URL(keepAliveUrl);
  } catch {
    addLine(`KEEPALIVE_URL is not a full address: ${keepAliveUrl}`);
    return;
  }
  if (target.pathname === "/") target.pathname = "/health";

  const ping = async () => {
    try {
      const response = await fetch(target, {
        signal: AbortSignal.timeout(30000),
        headers: { "User-Agent": "Dynity keepalive" },
      });
      addLine(`Keepalive ping: ${response.status} from ${target.host}${target.pathname}.`);
    } catch (error) {
      addLine(`Keepalive ping failed: ${error.message}`);
    }
    const timer = setTimeout(() => void ping(), keepAliveEvery);
    timer.unref?.();
  };

  addLine(`Keepalive: one ping to ${target.host}${target.pathname} every ${Math.round(keepAliveEvery / 60000)} minutes.`);
  const timer = setTimeout(() => void ping(), keepAliveFirst);
  timer.unref?.();
}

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

function snapshot() {
  return { ...supervisor.snapshot(), logs: logs.slice(-20) };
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

async function runAction(action) {
  if (action === "restart") return supervisor.restart();
  if (action === "start") return supervisor.start();
  if (action === "stop") return supervisor.stop();
  return false;
}

const server = createServer(async (req, res) => {
  let path = "/";
  try {
    path = new URL(req.url ?? "/", "http://dashboard").pathname;
  } catch {
    return text(res, 400, "Bad request.\n");
  }

  // The host health check and the keepalive ping use this. It shows no secret.
  if (path === "/health") {
    return json(res, 200, { ok: true, status: supervisor.snapshot().status });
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

  if (req.method === "POST" && ["/api/start", "/api/stop", "/api/restart"].includes(path)) {
    const action = path.slice("/api/".length);
    if (req.headers["x-dynity"] !== action) {
      return json(res, 403, { error: "Missing the dashboard header." });
    }
    if (Date.now() - lastActionAt < actionCooldown) {
      return json(res, 429, { error: "Wait a few seconds, then try again." });
    }
    lastActionAt = Date.now();
    const done = await runAction(action);
    if (!done) {
      return json(res, 409, { error: `The bot cannot ${action} now.` });
    }
    return json(res, 202, { ok: true, status: supervisor.snapshot().status });
  }

  return text(res, 404, "Not found.\n");
});

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  addLine("Dashboard stopping.");
  server.close();
  // Do not wait longer than the host gives us.
  setTimeout(() => process.exit(0), 7000).unref?.();
  await supervisor.shutdown();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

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
  supervisor.start();
  startKeepAlive();
});
