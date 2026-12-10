import { guild, save } from "../db.js";
import {
  bad as badPayload,
  ok as okPayload,
  embed,
  COLORS,
  reply,
  requireStaff,
  requireManager,
  getMember,
  rolesOf,
  numericIds,
  markDeleted,
  roleIsDangerous,
  publicError,
  leadsGuild,
} from "../lib.js";

async function setRoles(client, guildId, userId, roleIds) {
  await client.rest.members.setRoles(Number(guildId), Number(userId), numericIds(roleIds));
}

async function editRole(client, guildId, roleId, changes) {
  let role = findRole(client, guildId, roleId);
  if (!role) {
    const all = await client.rest.roles.list(Number(guildId));
    role = (all ?? []).find((item) => String(item.id) === String(roleId));
  }
  if (!role) throw new Error("I cannot see that role. Give me the Manage roles permission.");
  await client.rest.roles.edit(Number(roleId), {
    name: changes.name ?? role.name,
    color: changes.color ?? role.color,
    permissions: role.permissions ?? "0",
    mentionable: changes.mentionable ?? role.mentionable,
  });
}

async function memberRoles(client, guildId, userId) {
  const member = await getMember(client, guildId, userId);
  return (member?.roleIds ?? []).map(String);
}

function findRole(client, guildId, roleId) {
  return rolesOf(client, guildId).find((r) => String(r?.id) === String(roleId)) || null;
}

// A moderator could otherwise give an admin role, take one away, or delete it.
async function needsLead(client, ctx, roleId) {
  if (!(await roleIsDangerous(client, ctx.guildId, roleId))) return false;
  if (await leadsGuild(client, ctx.guildId, ctx.user.id)) return false;
  await reply(ctx.interaction, badPayload("Only the owner or an administrator can change that role."));
  return true;
}

const role = {
  name: "role",
  async run(client, ctx) {
    if (!(await requireManager(client, ctx))) return;
    try {
      switch (ctx.sub) {
        case "add": {
          const who = ctx.userArg("who");
          const roleId = String(ctx.args.role);
          if (await needsLead(client, ctx, roleId)) return;
          const current = await memberRoles(client, ctx.guildId, who.id);
          if (!current.includes(roleId)) current.push(roleId);
          await setRoles(client, ctx.guildId, who.id, current);
          await reply(ctx.interaction, okPayload(`Gave <@&${roleId}> to **${who.name}**.`));
          return;
        }
        case "remove": {
          const who = ctx.userArg("who");
          const roleId = String(ctx.args.role);
          if (await needsLead(client, ctx, roleId)) return;
          const current = (await memberRoles(client, ctx.guildId, who.id)).filter((r) => r !== roleId);
          await setRoles(client, ctx.guildId, who.id, current);
          await reply(ctx.interaction, okPayload(`Took <@&${roleId}> from **${who.name}**.`));
          return;
        }
        case "create": {
          const payload = {
            name: String(ctx.args.name).slice(0, 32),
            color: ctx.args.color ? String(ctx.args.color) : "#99aab5",
            mentionable: Boolean(ctx.args.mentionable),
            permissions: "0",
          };
          const id = await client.rest.roles.create(ctx.guildId, payload);
          await reply(ctx.interaction, okPayload(`Made the role **${payload.name}**${id ? ` (<@&${id}>)` : ""}.`));
          return;
        }
        case "delete": {
          const roleId = String(ctx.args.role);
          if (await needsLead(client, ctx, roleId)) return;
          await client.rest.roles.delete(Number(roleId));
          await reply(ctx.interaction, okPayload("Role deleted."));
          return;
        }
        case "color": {
          const roleId = String(ctx.args.role);
          const color = String(ctx.args.color);
          if (!/^#?[0-9a-f]{6}$/i.test(color)) {
            await reply(ctx.interaction, badPayload("Give a hex color like `#5865f2`."));
            return;
          }
          const nextColor = color.startsWith("#") ? color : `#${color}`;
          await editRole(client, ctx.guildId, roleId, { color: nextColor });
          await reply(ctx.interaction, okPayload(`Color changed to ${nextColor}.`));
          return;
        }
        case "rename": {
          const roleId = String(ctx.args.role);
          await editRole(client, ctx.guildId, roleId, { name: String(ctx.args.name).slice(0, 32) });
          await reply(ctx.interaction, okPayload("Role renamed."));
          return;
        }
        case "info": {
          const found = findRole(client, ctx.guildId, String(ctx.args.role));
          if (!found) {
            await reply(ctx.interaction, badPayload("I cannot see that role. Give me the Manage roles permission."));
            return;
          }
          await reply(ctx.interaction, {
            embeds: [
              embed({
                title: `Role ${found.name}`,
                color: found.color || COLORS.main,
                fields: [
                  { name: "Id", value: String(found.id), inline: true },
                  { name: "Color", value: String(found.color || "none"), inline: true },
                  { name: "Mentionable", value: found.mentionable ? "yes" : "no", inline: true },
                ],
              }),
            ],
          });
          return;
        }
        case "mentionable": {
          const roleId = String(ctx.args.role);
          const on = Boolean(ctx.args.on);
          await editRole(client, ctx.guildId, roleId, { mentionable: on });
          await reply(ctx.interaction, okPayload(`That role is now ${on ? "mentionable" : "not mentionable"}.`));
          return;
        }
        default:
          await reply(ctx.interaction, badPayload("I do not know this role action."));
      }
    } catch (error) {
      console.error(`/role failed: ${error.message}`);
      await reply(ctx.interaction, badPayload(publicError(error)));
    }
  },
};

const rank = {
  name: "rank",
  async run(client, ctx) {
    try {
      const g = guild(ctx.guildId);
      if (ctx.sub === "list") {
        const entries = Object.entries(g.ranks);
        if (!entries.length) {
          await reply(ctx.interaction, badPayload("There are no ranks yet. A manager can add one with /rank add."));
          return;
        }
        const lines = entries.map(([label, roleId]) => `**${label}** — <@&${roleId}>`);
        await reply(ctx.interaction, { embeds: [embed({ title: "Ranks", description: lines.join("\n") })] });
        return;
      }
      if (ctx.sub === "join" || ctx.sub === "leave") {
        const label = String(ctx.args.rank).toLowerCase();
        const roleId = g.ranks[label];
        if (!roleId) {
          await reply(ctx.interaction, badPayload(`There is no rank called **${label}**. See /rank list.`));
          return;
        }
        const current = await memberRoles(client, ctx.guildId, ctx.user.id);
        const next = ctx.sub === "join" ? [...new Set([...current, roleId])] : current.filter((r) => r !== roleId);
        if (ctx.sub === "join" && !current.includes(roleId) && (await roleIsDangerous(client, ctx.guildId, roleId))) {
          await reply(ctx.interaction, badPayload("That rank has moderation powers. Ask a manager to give it to you."));
          return;
        }
        await setRoles(client, ctx.guildId, ctx.user.id, next);
        await reply(
          ctx.interaction,
          okPayload(ctx.sub === "join" ? `You now have **${label}**.` : `You no longer have **${label}**.`),
        );
        return;
      }
      if (!(await requireManager(client, ctx))) return;
      if (ctx.sub === "add") {
        const label = String(ctx.args.name).toLowerCase().slice(0, 32);
        const roleId = String(ctx.args.role);
        if (await roleIsDangerous(client, ctx.guildId, roleId)) {
          await reply(ctx.interaction, badPayload("That role has moderation powers. People must not give it to themselves."));
          return;
        }
        g.ranks[label] = roleId;
        save();
        await reply(ctx.interaction, okPayload(`Made the rank **${label}**. People can use /rank join ${label}.`));
        return;
      }
      if (ctx.sub === "delete") {
        const label = String(ctx.args.name).toLowerCase();
        delete g.ranks[label];
        save();
        await reply(ctx.interaction, okPayload(`Deleted the rank **${label}**.`));
        return;
      }
      await reply(ctx.interaction, badPayload("I do not know this rank action."));
    } catch (error) {
      console.error(`/rank failed: ${error.message}`);
      await reply(ctx.interaction, badPayload(publicError(error)));
    }
  },
};

const reactionRole = {
  name: "reactionrole",
  async run(client, ctx) {
    if (!(await requireStaff(client, ctx))) return;
    try {
      const g = guild(ctx.guildId);
      if (ctx.sub === "list") {
        if (!g.reactionRoles.length) {
          await reply(ctx.interaction, badPayload("There are no reaction roles yet."));
          return;
        }
        const lines = g.reactionRoles.map(
          (r) => `**${r.emoji}** → <@&${r.roleId}> in <#${r.channelId}> · message ${r.messageId}`,
        );
        await reply(ctx.interaction, { embeds: [embed({ title: "Reaction roles", description: lines.join("\n") })] });
        return;
      }
      if (ctx.sub === "create") {
        const channelId = ctx.args.channel ?? ctx.channelId;
        const emoji = String(ctx.args.emoji).trim().slice(0, 32);
        const roleId = String(ctx.args.role);
        if (await roleIsDangerous(client, ctx.guildId, roleId)) {
          await reply(ctx.interaction, badPayload("That role has moderation powers. A reaction must not give it out."));
          return;
        }
        const message = await client.rest.messages.send(channelId, {
          embeds: [
            embed({
              title: "Reaction role",
              description: `Press ${emoji} to get or lose <@&${roleId}>.`,
              color: COLORS.main,
            }),
          ],
        });
        const messageId = message?.id;
        if (!messageId) {
          await reply(ctx.interaction, badPayload("I sent the message but could not read its id. Try again."));
          return;
        }
        try {
          await client.rest.messages.addReaction(Number(messageId), emoji);
        } catch (error) {
          console.error(`Could not add the reaction: ${error.message}`);
        }
        g.reactionRoles.push({ messageId: String(messageId), channelId: String(channelId), emoji, roleId });
        save();
        await reply(ctx.interaction, okPayload(`Reaction role ready in <#${channelId}>. Message id: ${messageId}`));
        return;
      }
      if (ctx.sub === "remove") {
        const messageId = String(ctx.args.message);
        const entry = g.reactionRoles.find((r) => String(r.messageId) === messageId);
        if (!entry) {
          await reply(ctx.interaction, badPayload("I have no reaction role on that message."));
          return;
        }
        try {
          markDeleted(entry.messageId);
          await client.rest.messages.delete(Number(entry.messageId));
        } catch (error) {
          console.error(`Could not delete the message: ${error.message}`);
        }
        g.reactionRoles = g.reactionRoles.filter((r) => String(r.messageId) !== messageId);
        save();
        await reply(ctx.interaction, okPayload("Reaction role removed."));
        return;
      }
      await reply(ctx.interaction, badPayload("Use create, remove or list."));
    } catch (error) {
      console.error(`/reactionrole failed: ${error.message}`);
      await reply(ctx.interaction, badPayload(publicError(error)));
    }
  },
};

export const handlers = [role, rank, reactionRole];
