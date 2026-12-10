// Shared helpers: formatting, permission checks, embeds and safe answers.
import { guild } from "./db.js";

export const COLORS = {
  main: "#5865f2",
  ok: "#57f287",
  bad: "#ed4245",
  warn: "#fee75c",
  muted: "#95a5a6",
};

export const PERMS = {
  ADMINISTRATOR: 1n << 3n,
  MANAGE_GUILD: 1n << 5n,
  BAN: 1n << 2n,
  KICK: 1n << 1n,
  SEND_MESSAGES: 1n << 11n,
  MANAGE_MESSAGES: 1n << 13n,
};

const MODERATION = PERMS.MANAGE_GUILD | PERMS.BAN | PERMS.KICK | PERMS.MANAGE_MESSAGES;

export function embed({ title, description, color = COLORS.main, fields, footer, timestamp, image } = {}) {
  const out = {};
  if (title) out.title = String(title).slice(0, 256);
  if (description) out.description = String(description).slice(0, 4096);
  if (color) out.color = color;
  if (Array.isArray(fields) && fields.length) {
    out.fields = fields
      .filter((f) => f && f.name && f.value !== undefined && f.value !== null)
      .slice(0, 25)
      .map((f) => ({
        name: String(f.name).slice(0, 256),
        value: String(f.value).slice(0, 1024) || "-",
        inline: Boolean(f.inline),
      }));
  }
  if (footer) out.footer = { text: String(footer).slice(0, 2048) };
  if (image) out.image = String(image);
  out.timestamp = timestamp || new Date().toISOString();
  return out;
}

export const ok = (description, extra = {}) => ({
  embeds: [embed({ description, color: COLORS.ok, ...extra })],
});

export const bad = (description, extra = {}) => ({
  embeds: [embed({ description, color: COLORS.bad, ...extra })],
});

export const info = (description, extra = {}) => ({
  embeds: [embed({ description, color: COLORS.main, ...extra })],
});

function answer(payload, ephemeral) {
  const body = typeof payload === "string" ? { content: payload } : { ...payload };
  if (ephemeral) body.ephemeral = true;
  return body;
}

export async function reply(interaction, payload, { ephemeral = true } = {}) {
  try {
    await interaction.reply(answer(payload, ephemeral));
    return true;
  } catch (error) {
    console.error(`Could not answer an interaction: ${error.message}`);
    return false;
  }
}

// For work that can take longer than the 3 second answer window.
export async function think(interaction) {
  try {
    await interaction.deferReply({ ephemeral: true });
    return true;
  } catch (error) {
    console.error(`Could not defer an interaction: ${error.message}`);
    return false;
  }
}

export async function finish(interaction, payload) {
  if (!interaction.deferred && !interaction.replied) return reply(interaction, payload);
  try {
    await interaction.editReply(answer(payload, false));
    return true;
  } catch (error) {
    console.error(`Could not finish an interaction: ${error.message}`);
    return false;
  }
}

export function numericIds(list) {
  return (list ?? []).map((id) => Number(id)).filter((id) => Number.isFinite(id));
}

// Message ids that Dynity deletes itself, so the delete log can stay quiet
// about its own actions. Bounded, because a delete event may never arrive.
const selfDeleted = new Set();
const SELF_DELETED_MAX = 500;

export function markDeleted(id) {
  selfDeleted.add(String(id));
  if (selfDeleted.size > SELF_DELETED_MAX) selfDeleted.delete(selfDeleted.values().next().value);
}

export function takeDeleted(id) {
  const key = String(id);
  if (!selfDeleted.has(key)) return false;
  selfDeleted.delete(key);
  return true;
}

export async function send(client, channelId, payload) {
  if (!channelId) return null;
  const id = typeof channelId === "string" && /^\d+$/.test(channelId) ? Number(channelId) : channelId;
  try {
    return await client.rest.messages.send(id, typeof payload === "string" ? { content: payload } : payload);
  } catch (error) {
    console.error(`Could not send to ${channelId}: ${error.message}`);
    return null;
  }
}

export function cachedGuild(client, guildId) {
  if (guildId === null || guildId === undefined) return null;
  return client.guilds.get(Number(guildId)) ?? null;
}

export const rolesOf = (client, guildId) => cachedGuild(client, guildId)?.roles ?? [];
export const channelsOf = (client, guildId) => cachedGuild(client, guildId)?.channels ?? [];
export const membersOf = (client, guildId) => cachedGuild(client, guildId)?.members ?? [];

export function cachedMember(client, guildId, userId) {
  return membersOf(client, guildId).find((m) => String(m.id) === String(userId)) ?? null;
}

export async function getMember(client, guildId, userId) {
  const hit = cachedMember(client, guildId, userId);
  if (hit) return hit;
  try {
    return await client.rest.members.get(Number(guildId), Number(userId));
  } catch {
    return null;
  }
}

export function roleIdsOf(member) {
  return (member?.roleIds ?? []).map(String);
}

export function permissionsOf(client, guildId, member) {
  const ids = new Set(roleIdsOf(member));
  let total = 0n;
  for (const role of rolesOf(client, guildId)) {
    if (!ids.has(String(role.id))) continue;
    try {
      total |= BigInt(role.permissions ?? 0);
    } catch {
      // A role with an odd permission value adds nothing.
    }
  }
  return total;
}

export function hasPermission(client, guildId, member, bit) {
  const perms = permissionsOf(client, guildId, member);
  if ((perms & PERMS.ADMINISTRATOR) === PERMS.ADMINISTRATOR) return true;
  return (perms & bit) === bit;
}

export function everyoneRoleId(client, guildId) {
  const roles = rolesOf(client, guildId);
  const marked = roles.find((r) => r.everyone === true);
  const named = roles.find((r) => String(r.name).toLowerCase() === "@everyone");
  return String(marked?.id ?? named?.id ?? guildId);
}

function hasAnyRole(g, member) {
  const ids = new Set(roleIdsOf(member));
  return g.modRoles.some((roleId) => ids.has(String(roleId)));
}

function inGuild(ctx) {
  if (ctx.guildId) return true;
  reply(ctx.interaction, bad("This command works only in a server."));
  return false;
}

function isGuildOwner(client, guildId, userId) {
  const cached = cachedGuild(client, guildId);
  if (!cached) return false;
  return String(cached.guild?.ownerId ?? "") === String(userId);
}

// A saved moderator role, the server owner, or an administrator.
function hasStaffRole(client, guildId, member, userId) {
  if (hasAnyRole(guild(guildId), member)) return true;
  if (isGuildOwner(client, guildId, userId)) return true;
  return hasPermission(client, guildId, member, PERMS.ADMINISTRATOR);
}

// /mod: only a saved moderator role, the server owner or an administrator.
// A permission such as Manage messages is not enough here.
export async function isModerator(client, guildId, userId) {
  const member = await getMember(client, guildId, userId);
  return hasStaffRole(client, guildId, member, userId);
}

export async function requireModerator(client, ctx) {
  if (!inGuild(ctx)) return false;
  if (await isModerator(client, ctx.guildId, ctx.user.id)) return true;
  await reply(
    ctx.interaction,
    bad(
      "You cannot use this command. You need a moderator role or the Administrator permission. Ask a manager to add your role with `/config modrole add`.",
    ),
  );
  return false;
}

// The wider staff check, used by /note, /tag, /autoresponder, /reactionrole
// and /giveaway: the same rule, or one of the moderation permissions.
export async function isStaff(client, guildId, userId) {
  const member = await getMember(client, guildId, userId);
  if (hasStaffRole(client, guildId, member, userId)) return true;
  return (permissionsOf(client, guildId, member) & MODERATION) !== 0n;
}

export async function requireStaff(client, ctx) {
  if (!inGuild(ctx)) return false;
  if (await isStaff(client, ctx.guildId, ctx.user.id)) return true;
  await reply(
    ctx.interaction,
    bad("You cannot use this command. Ask a manager to add your role with `/config modrole add`."),
  );
  return false;
}

export async function requireManager(client, ctx) {
  if (!inGuild(ctx)) return false;
  const member = await getMember(client, ctx.guildId, ctx.user.id);
  if (hasAnyRole(guild(ctx.guildId), member)) return true;
  if (isGuildOwner(client, ctx.guildId, ctx.user.id)) return true;
  if (hasPermission(client, ctx.guildId, member, PERMS.MANAGE_GUILD)) return true;
  await reply(ctx.interaction, bad("You cannot use this command. You need the Manage server permission."));
  return false;
}

export function parseDuration(input) {
  if (input === undefined || input === null) return null;
  const text = String(input).trim().toLowerCase();
  if (!text) return null;
  if (/^\d+$/.test(text)) return Number(text) * 60;
  const match = text.match(/^(\d+)\s*([a-z]+)$/);
  if (!match) return null;
  const table = {
    s: 1, sec: 1, secs: 1, second: 1, seconds: 1,
    m: 60, min: 60, mins: 60, minute: 60, minutes: 60,
    h: 3600, hr: 3600, hrs: 3600, hour: 3600, hours: 3600,
    d: 86400, day: 86400, days: 86400,
    w: 604800, week: 604800, weeks: 604800,
  };
  const unit = table[match[2]];
  return unit ? Number(match[1]) * unit : null;
}

export function formatDuration(seconds) {
  let left = Math.max(0, Math.floor(Number(seconds) || 0));
  const parts = [];
  for (const [label, size] of [["d", 86400], ["h", 3600], ["m", 60], ["s", 1]]) {
    const value = Math.floor(left / size);
    if (!value) continue;
    parts.push(`${value}${label}`);
    left -= value * size;
  }
  return parts.slice(0, 2).join(" ") || "0s";
}

export function timestamp(ms) {
  return `<t:${Math.floor(Number(ms) / 1000)}:R>`;
}

export function mention(userId) {
  return `<@${userId}>`;
}

export function cleanText(text, limit = 1000) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

// A short, safe reason for people. The full error goes to the log only, so a
// reply never shows a token, a file path or an internal address.
export function publicError(error) {
  const text = String(error?.message ?? error ?? "");
  const status = Number(error?.status ?? error?.statusCode ?? error?.code);
  if (status === 401 || /unauthorized/i.test(text)) {
    return "My token is not right. Ask the host to check the bot token.";
  }
  if (status === 403 || /missing permission|forbidden|not permitted/i.test(text)) {
    return "I do not have the permission for that. Check my role and its permissions.";
  }
  if (status === 404 || /not found/i.test(text)) {
    return "That person, role or channel is not here.";
  }
  if (status === 429 || /rate limit|too many requests/i.test(text)) {
    return "Freedm is slowing me down. Try again in a moment.";
  }
  return "That did not work. Try again in a moment.";
}

// Roles with these powers must never be handed out by a self-service path such
// as /rank join or a reaction role.
const DANGEROUS_PERMS =
  PERMS.ADMINISTRATOR | PERMS.MANAGE_GUILD | PERMS.MANAGE_MESSAGES | PERMS.BAN | PERMS.KICK;

// A role that is not in the cache is read from Freedm. If it still cannot be
// read, the role is treated as dangerous, so a missing cache fails safe.
export async function roleIsDangerous(client, guildId, roleId) {
  let role = rolesOf(client, guildId).find((r) => String(r?.id) === String(roleId));
  if (!role) {
    try {
      const all = await client.rest.roles.list(Number(guildId));
      role = (all ?? []).find((r) => String(r?.id) === String(roleId));
    } catch (error) {
      console.error(`Could not look up role ${roleId}: ${error.message}`);
      return true;
    }
  }
  if (!role) return true;
  try {
    return (BigInt(role.permissions ?? 0) & DANGEROUS_PERMS) !== 0n;
  } catch {
    return true;
  }
}

// The owner id from the cache, or from Freedm when the cache is still cold.
export async function guildOwnerId(client, guildId) {
  const owner = cachedGuild(client, guildId)?.guild?.ownerId;
  if (owner) return String(owner);
  try {
    const detail = await client.rest.guilds.get(Number(guildId));
    return String(detail?.guild?.ownerId ?? "");
  } catch (error) {
    console.error(`Could not read the owner of ${guildId}: ${error.message}`);
    return "";
  }
}

// The server owner, or a member with the Administrator permission.
export async function leadsGuild(client, guildId, userId) {
  const ownerId = await guildOwnerId(client, guildId);
  if (ownerId && ownerId === String(userId)) return true;
  const member = await getMember(client, guildId, userId);
  return hasPermission(client, guildId, member, PERMS.ADMINISTRATOR);
}

// The last deleted message in a channel, kept in memory for /snipe.
const deleted = new Map();

export function noteDeleted(channelId, entry) {
  if (!channelId) return;
  deleted.set(String(channelId), { ...entry, at: Date.now() });
  if (deleted.size > 500) deleted.delete(deleted.keys().next().value);
}

export function lastDeleted(channelId) {
  return deleted.get(String(channelId)) ?? null;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function randomInt(max) {
  return Math.floor(Math.random() * max);
}

export function pick(list) {
  return list[randomInt(list.length)];
}
