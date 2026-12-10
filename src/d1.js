// Cloudflare D1 keeps the data on a host that has no disk, such as Render's
// free plan. Set the three values below to turn it on. Without them, Dynity
// uses only the local data file, as before.
const account = (process.env.CLOUDFLARE_ACCOUNT_ID ?? "").trim();
const database = (process.env.CLOUDFLARE_D1_DATABASE_ID ?? "").trim();
const token = (process.env.CLOUDFLARE_API_TOKEN ?? "").trim();

export const enabled = Boolean(account && database && token);

const endpoint = enabled
  ? `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/d1/database/${encodeURIComponent(database)}/query`
  : "";

const TABLE = "dynity_data";
const KEEP = 7;
const PUSH_WAIT = 500;
const RETRY_WAIT = 10000;

async function query(sql, params = []) {
  if (!enabled) return null;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ sql, params }),
      signal: AbortSignal.timeout(15000),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.success !== true) {
      const detail = body?.errors?.[0]?.message ?? `HTTP ${response.status}`;
      console.error(`D1: ${detail}`);
      return null;
    }
    return body.result?.[0] ?? null;
  } catch (error) {
    console.error(`D1: ${error.message}`);
    return null;
  }
}

let ready = null;

function prepare() {
  ready ??= query(
    `CREATE TABLE IF NOT EXISTS ${TABLE} (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
  ).then((result) => {
    if (result !== null) return true;
    ready = null;
    return false;
  });
  return ready;
}

// The D1 copy wins when the local file has no server, so empty defaults cannot
// hide the saved data. When the local file has a server, the newer copy wins.
// A fresh host has no local file, so it gets the last saved data.
export async function restore(localMtime = 0, localGuilds = 0) {
  if (!enabled) return null;
  if (!(await prepare())) return null;
  const result = await query(`SELECT value, updated_at FROM ${TABLE} WHERE key = ?`, ["main"]);
  const row = result?.results?.[0];
  if (!row?.value) return null;
  const updatedAt = Number(row.updated_at) || 0;
  if (localMtime && localGuilds > 0 && updatedAt <= localMtime + 5000) return null;
  return { text: String(row.value), updatedAt };
}

async function put(key, text) {
  const result = await query(
    `INSERT INTO ${TABLE} (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, text, Date.now()],
  );
  return result !== null;
}

let pending = null;
let timer = null;
let inFlight = null;

function arm() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    void flush();
  }, PUSH_WAIT);
  timer.unref?.();
}

export function schedule(text) {
  if (!enabled) return;
  pending = text;
  arm();
}

export async function flush() {
  if (!enabled) return true;
  if (!(await prepare())) return false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (inFlight) await inFlight;
  if (pending === null) return true;
  const text = pending;
  pending = null;
  inFlight = put("main", text);
  const saved = await inFlight;
  inFlight = null;
  if (!saved) {
    if (pending === null) pending = text;
    // Try again later, so a short network fault does not lose the change.
    setTimeout(() => {
      if (pending !== null) void flush();
    }, RETRY_WAIT).unref?.();
  }
  return saved;
}

export async function backup(text) {
  if (!enabled) return true;
  if (!(await prepare())) return false;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  if (!(await put(`backup:${stamp}`, text))) return false;
  const list = await query(`SELECT key FROM ${TABLE} WHERE key LIKE 'backup:%' ORDER BY key ASC`);
  const keys = (list?.results ?? []).map((row) => String(row.key));
  for (const key of keys.slice(0, Math.max(0, keys.length - KEEP))) {
    await query(`DELETE FROM ${TABLE} WHERE key = ?`, [key]);
  }
  return true;
}
