# Dynity

A Dyno-style moderation bot for **Freedm**. Built with `freedm.js` on Node 22.9 or newer, but below 27.

## Start it

1. Make an application at <https://developers.freedm.wtf/>. Copy the token from the **Bot** tab.
2. In the **Bot** tab, turn on **Message content** and **Server members**. Without them, tags, automod, welcome and joins do not work.
3. In the **Invite** tab, invite the bot to your guild with the permissions you want.
4. Create a file named `.env` beside `package.json`, with one line:

```
FREEDM_TOKEN=your_token
```

5. Install and run:

```bash
npm install
npm start
```

`npm start` reads `.env` with Node's built-in loader. A bare `node src/index.js` does not read it. `.env` is not committed, because it holds your token. Keep it private: on Linux, `chmod 600 .env` limits it to your user. Save it as UTF-8 without a byte-order mark: some editors add one, and Node then skips the first line. On a host, set the same names as environment variables in the host settings.

On the first start the bot registers its 29 slash commands. To watch the bot from a web page, use `npm run dashboard` instead of `npm start`. See [Dashboard](#dashboard).

The library comes from GitHub because it is not on npm yet. It is pinned to one commit, so installs are the same every time. To update it, change the URL in `package.json` and run `npm install` again.

## Dashboard

Run:

```bash
npm run dashboard
```

Open <http://127.0.0.1:8080> on the same computer. The page shows if the bot is online, its uptime, its server count, the number of automatic restarts and the last 20 log lines. **Restart bot** stops the bot and starts it again.

The dashboard runs the bot as a child process. If the bot stops, the dashboard starts it again after 5 seconds. The wait grows to 60 seconds if it keeps stopping. When the bot has been online for a minute, the wait goes back to 5 seconds.

The dashboard also watches the gateway. It restarts the bot if the bot does not come online in 2 minutes, if the bot loses the gateway for 90 seconds, or if the gateway reports a fatal error. The page shows **Reconnecting** while the bot tries to connect again.

The dashboard needs a password when it listens on a public address. Add this line to `.env`:

```
DASHBOARD_PASSWORD=use_a_long_password_here
```

Any user name works with this password. Without a password, the dashboard only listens on `127.0.0.1` and refuses to start on a public address. Put it behind HTTPS if it is on the internet. Render does this for you.

Set `PORT` and `HOST` to change the address. On Render, `PORT` is set for you and the dashboard listens on `0.0.0.0`. `/health` answers `{"ok":true,"status":"..."}` for a host health check. It needs no password.

Run `npm run dashboard` **or** `npm start`, not both. Two copies of the bot cannot share the data file. Stop the dashboard with Ctrl+C; it also stops the bot.

If the dashboard itself stops, the host must start it again. Render does this for you. On a small server, run the dashboard under systemd with `Restart=always`, or in Docker with `--restart unless-stopped`.

## Host it

The bot needs a process that stays on, because it holds a WebSocket to the gateway. The dashboard is a small web server for this.

`render.yaml` is ready for a free Render **web service**:

1. Push this folder to a Git repository.
2. In Render, choose **New → Blueprint**, then pick the repository.
3. Set `FREEDM_TOKEN` and `DASHBOARD_PASSWORD` as environment variables.

If you already made the old worker in Render, you may need to delete it before you apply this file. A worker has no public URL for the dashboard.

### Free hosting with Cloudflare D1

A free Render web service has no disk, and it sleeps after 15 minutes without a visit. Two extras keep this setup online:

- **D1 holds the data.** Set the three Cloudflare values below. Dynity restores the data at startup and writes a copy about a second after each change. It also keeps the last seven backups in D1. `/backup` waits for the D1 copy and says if it failed.
- **A ping keeps the service awake.** The workflow in `.github/workflows/keep-awake.yml` calls `/health` every 5 minutes. Change the URL in that file if your service has another name. GitHub pauses a scheduled workflow after 60 days without a commit. Push a small change then, or use an uptime pinger. GitHub can also delay a run; if the service sleeps, the next ping wakes it.

Make a D1 database in the Cloudflare dashboard, then make an API token with **D1 Edit** permission. Set these in Render:

```
CLOUDFLARE_ACCOUNT_ID=...
CLOUDFLARE_D1_DATABASE_ID=...
CLOUDFLARE_API_TOKEN=...
```

Dynity makes the table itself on the first start. Without the three values, the bot still runs, but the settings are lost when the free service restarts. A paid instance with a 1 GB disk is simpler and more reliable: add the disk back to `render.yaml` with `mountPath: /var/data`, and set `DATA_FILE=/var/data/db.json`. One free service uses about 730 of the 750 free hours a month, so run one copy only.

## First setup in your server

```
/setup modlog:#mod-log modrole:@Mods welcome:#general
/config automod status
```

`/setup` sets the three things in one step. It adds the moderator role and keeps any role that could already moderate. It posts one test message in the mod log when the log channel changes. If that message does not appear, give the bot Send messages in that channel.

Edits and deletions go to the mod log too. An edit shows the text before and after. The bot keeps the last 1000 messages in memory for this, so a message sent before the bot started shows "not known". Messages that Dynity deletes itself, with automod, purge or clean, are not logged again as deletions. Channels in `/config ignore` are left out.

## Who can use what

- `/mod` is for a moderator role, the server owner or an administrator only. No other permission is enough, such as Manage messages.
- `/setup`, `/backup`, `/config` and `/role` are for a moderator role, the server owner, or a person with Manage server.
- `/note`, `/reactionrole`, `/giveaway` and the manage actions of `/tag` and `/autoresponder` use the wider staff check: a moderator role, the server owner, an administrator, or Manage server, Ban, Kick or Manage messages.

Before a moderator role is set, only a person with Manage server can set one. Run `/setup` or `/config modrole add`. The `@everyone` role cannot be a moderator role.

## Commands

29 top-level commands. Freedm allows 50.

| Command | Does |
|---|---|
| `/setup` | mod log, moderator role and welcome channel in one step |
| `/backup` | a copy of the data file at once |
| `/mod` | ban, unban, kick, softban, mute, unmute, warn, warnings, delwarn, clearwarn, purge, clean, lock, unlock, lockdown, slowmode, duration, moderations, modlogs, modstats, case, reason, members, nick, temprole |
| `/note` | add, list, delete, edit, clear |
| `/config` | show, modlog, welcome, leave, autorole, prefix, modrole, ignore, automod |
| `/role` | add, remove, create, delete, color, rename, info, mentionable |
| `/rank` | join, leave, list, add, delete |
| `/tag` | create, edit, delete, show, list |
| `/autoresponder` | add, remove, list |
| `/reactionrole` | create, remove, list |
| `/highlight` | add, remove, list |
| `/remind` | set, list, cancel |
| `/giveaway` | start, end, reroll |
| `/poll` `/announce` `/embed` `/afk` | Tools |
| `/help` `/bot` `/ping` | Information |
| `/userinfo` `/serverinfo` `/avatar` `/membercount` `/roles` `/color` | Information |
| `/roll` `/flip` `/rps` | Fun |

Tags and autoresponders also work with the prefix, `?rules` by default. Change it with `/config prefix`.

## Limits you will see

- **Purge**: 50 messages per run. Freedm allows 80 sends a minute.
- **No music**: Freedm has no audio API for bots.
- **No web settings**: all settings are slash commands. The dashboard only shows status and restarts the bot.
- **Member count**: read from the gateway cache, so it can be a little old.
- **Command order**: the bot's top role must be above the member it acts on. This is a Freedm rule.
- **No emote list**: Freedm does not give bots the emote list yet, so there is no `/emotes` command.

## Data

Everything is in `data/db.json`: cases, warnings, notes, tags, settings, reminders, giveaways. Every change is written at once, so a restart keeps each server's setup. Run only one copy of the bot: a lock file stops a second copy, because two copies would overwrite each other's saves.

With the three Cloudflare values set, Dynity also keeps the data in D1. At startup it reads the D1 copy when the local file is missing, empty or older. About a second after a change, it writes to D1. The backups go to D1 too, so a free Render service keeps them. `/backup` waits for the D1 copy and says if it failed. D1 holds one row for the current data and up to seven backup rows.

Dynity copies the data file at startup and once a day. A manager can also run `/backup` to take a copy at once. It keeps the last seven copies in `data/backups/`, with names like `db.json.2026-12-10T09-30-00-000Z.bak`. If `DATA_FILE` points to another place, the backups sit in a `backups` folder beside it. To restore a copy, stop the bot, copy the `.bak` file over your data file (`data/db.json` by default), and start the bot again.

The copies are on the same disk as the data file, and in D1 when it is set up. Copy the folder to another disk from time to time, so a disk loss does not remove both. Set `DATA_FILE` to move the data. On a host with a fresh filesystem and no D1, a restart loses the file and the backups.

## Website

The folder holds a small static site for Dynity: `index.html` in the project root, with the files it uses in `site/`. It is a normal web page. It does not start the bot or the dashboard, and it has no settings and no login.

```bash
npm install
npm run build     # writes dist/
npm run preview   # serves the last build on http://localhost:4173
```

The **Publish** button builds the page with Vite and uploads only `dist/`, so the token in `.env` and the bot code are not part of the site. `dist/` and `freebuff-sites-build/` are not committed.

## Check the project

```bash
npm run check
```

This checks the command list against the Freedm limits, checks that every command has a handler, and checks that the files the site build needs are in place.
