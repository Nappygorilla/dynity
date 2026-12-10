// Read-only check of the permission guards against real Freedm data.
// It reads the servers the bot is in and compares what the guards say with the
// raw Freedm payload. It changes nothing: no ban, no kick, no role change.
// Run with: npm run guard:check
import { Client } from "freedm.js";
import { guildOwnerId, roleIsDangerous, leadsGuild, PERMS } from "../src/lib.js";

const DANGEROUS =
  PERMS.ADMINISTRATOR | PERMS.MANAGE_GUILD | PERMS.MANAGE_MESSAGES | PERMS.BAN | PERMS.KICK;

const token = process.env.FREEDM_TOKEN;
if (!token) {
  console.error("Set FREEDM_TOKEN first. The check needs the bot token to read real data.");
  process.exit(1);
}

const client = new Client({ token });
const problems = [];
const name = (item) => String(item?.name ?? item?.handle ?? item?.id ?? "?");

function expect(label, got, want) {
  const ok = String(got) === String(want);
  if (!ok) problems.push(`${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  return ok;
}

function rawDangerous(role) {
  try {
    return (BigInt(role.permissions ?? "0") & DANGEROUS) !== 0n;
  } catch {
    return null;
  }
}

let guilds;
try {
  guilds = await client.rest.guilds.list();
} catch (error) {
  console.error(`Could not read the server list: ${error.message}`);
  console.error("Check the token and that the bot is in a server.");
  process.exit(1);
}

console.log(`Servers the bot is in: ${guilds.length}`);

for (const summary of guilds) {
  const id = summary.id;
  console.log(`\n== ${name(summary)} (${id})`);
  let detail;
  try {
    detail = await client.rest.guilds.get(Number(id));
  } catch (error) {
    console.error(`  Could not read this server: ${error.message}`);
    problems.push(`${id}: server detail failed`);
    continue;
  }
  const ownerId = String(detail?.guild?.ownerId ?? "");
  console.log(`  owner from Freedm: ${ownerId || "unknown"}`);

  // Cold cache: the guards must fall back to Freedm.
  expect(`${id}: owner with an empty cache`, await guildOwnerId(client, id), ownerId);

  // Warm cache: fill it from the same real data, as the gateway does.
  client.guilds.set(Number(id), { ...detail, id });
  expect(`${id}: owner with a warm cache`, await guildOwnerId(client, id), ownerId);

  const roles = detail.roles ?? [];
  const dangerous = roles.filter((role) => rawDangerous(role) === true);
  console.log(`  roles: ${roles.length}, with moderation powers: ${dangerous.length}`);
  for (const role of dangerous.slice(0, 5)) console.log(`    ${name(role)}`);

  let agree = 0;
  let checked = 0;
  for (const role of roles) {
    const want = rawDangerous(role);
    if (want === null) continue;
    checked += 1;
    if ((await roleIsDangerous(client, id, role.id)) === want) agree += 1;
  }
  expect(`${id}: roleIsDangerous agrees with the role bits`, agree, checked);

  // Self-service paths must refuse a dangerous role and allow a plain one.
  const plain = roles.find((role) => rawDangerous(role) === false);
  if (plain) expect(`${id}: a plain role is not refused`, await roleIsDangerous(client, id, plain.id), false);
  else console.log("  no plain role to try");

  const members = detail.members ?? [];
  const withDanger = members.find((member) => {
    const ids = new Set((member.roleIds ?? []).map(String));
    return dangerous.some((role) => ids.has(String(role.id)));
  });
  const withoutDanger = members.find((member) => {
    const ids = new Set((member.roleIds ?? []).map(String));
    if (String(member.id) === ownerId) return false;
    return !dangerous.some((role) => ids.has(String(role.id)));
  });

  if (ownerId) expect(`${id}: the owner leads the server`, await leadsGuild(client, id, ownerId), true);
  if (withDanger) console.log(`  a member with a powerful role leads the server: ${await leadsGuild(client, id, withDanger.id)}`);
  if (withoutDanger) {
    const leads = await leadsGuild(client, id, withoutDanger.id);
    console.log(`  plain member ${withoutDanger.id} roles [${(withoutDanger.roleIds ?? []).join(", ")}] leads: ${leads}`);
    expect(`${id}: a plain member does not lead`, leads, false);
  }

  const unknown = await roleIsDangerous(client, id, 999999999);
  expect(`${id}: an unknown role is refused`, unknown, true);
}

if (problems.length) {
  console.error("\nProblems:");
  for (const problem of problems) console.error(` - ${problem}`);
  process.exit(1);
}
console.log("\nGuard check passed: real owner ids, role powers and leadership agree with Freedm.");
process.exit(0);
