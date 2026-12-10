// The slash command list. Freedm allows 50 top-level commands, and a save
// replaces the whole list, so related commands sit under one parent.

const S = (name, description, extra = {}) => ({ name, description, type: "string", ...extra });
const I = (name, description, extra = {}) => ({ name, description, type: "integer", ...extra });
const B = (name, description, extra = {}) => ({ name, description, type: "boolean", ...extra });
const U = (name, description, extra = {}) => ({ name, description, type: "user", ...extra });
const C = (name, description, extra = {}) => ({ name, description, type: "channel", ...extra });
const R = (name, description, extra = {}) => ({ name, description, type: "role", ...extra });
const sub = (name, description, options = []) => ({ name, description, type: "subcommand", options });
const group = (name, description, options = []) => ({ name, description, type: "group", options });

const REASON = S("reason", "Why", { maxLength: 400 });

const automodRules = [
  { name: "Invite links", value: "invites" },
  { name: "All links", value: "links" },
  { name: "Message spam", value: "spam" },
  { name: "Mass mentions", value: "mentions" },
  { name: "Too many caps", value: "caps" },
];

export const commands = [
  {
    name: "setup",
    description: "Set the mod log, moderator role and welcome channel in one step",
    options: [
      C("modlog", "Channel for moderation logs", { required: true }),
      R("modrole", "Role that may moderate", { required: true }),
      C("welcome", "Channel for welcome messages"),
      S("message", "Welcome text. Use {user}, {name} and {server}", { maxLength: 1000 }),
    ],
  },
  {
    name: "backup",
    description: "Make a backup of the data file now",
  },
  {
    name: "mod",
    description: "Moderation: ban, kick, mute, warn, purge and more",
    options: [
      sub("ban", "Ban a member", [
        U("who", "Member", { required: true }),
        REASON,
        I("days", "Delete this many days of messages", { min: 0, max: 7 }),
      ]),
      sub("unban", "Unban a member", [S("who", "User id or handle", { required: true }), REASON]),
      sub("banlist", "Show the bans of this server", []),
      sub("kick", "Kick a member", [U("who", "Member", { required: true }), REASON]),
      sub("softban", "Ban then unban, to delete messages", [
        U("who", "Member", { required: true }),
        I("days", "Delete this many days of messages", { min: 0, max: 7 }),
        REASON,
      ]),
      sub("mute", "Stop a member from typing", [
        U("who", "Member", { required: true }),
        S("time", "How long, for example 10m or 2h", { required: true }),
        REASON,
      ]),
      sub("unmute", "Let a muted member type again", [U("who", "Member", { required: true })]),
      sub("warn", "Warn a member", [U("who", "Member", { required: true }), S("reason", "Why", { required: true })]),
      sub("warnings", "Show the warnings of a member", [U("who", "Member", { required: true })]),
      sub("delwarn", "Delete one warning", [
        U("who", "Member", { required: true }),
        I("number", "Warning number from /mod warnings", { required: true, min: 1 }),
      ]),
      sub("clearwarn", "Delete all warnings of a member", [U("who", "Member", { required: true })]),
      sub("purge", "Delete recent messages in this channel", [
        I("count", "How many, 1 to 50", { required: true, min: 1, max: 50 }),
        U("who", "Only from this member"),
      ]),
      sub("clean", "Delete the last answers of the bot", [
        I("count", "How many, 1 to 50", { required: true, min: 1, max: 50 }),
      ]),
      sub("lock", "Stop members from sending messages here", [C("channel", "Channel, this one by default")]),
      sub("unlock", "Let members send messages here again", [C("channel", "Channel, this one by default")]),
      sub("lockdown", "Lock or unlock every channel in one step", []),
      sub("slowmode", "Set the slow mode of a channel", [
        S("time", "For example 5s, 30s or 0 to turn it off", { required: true }),
        C("channel", "Channel, this one by default"),
      ]),
      sub("duration", "Change the time left on a case", [
        I("case", "Case number", { required: true, min: 1 }),
        S("time", "New time, for example 1h", { required: true }),
      ]),
      sub("moderations", "List active timed punishments", []),
      sub("modlogs", "Show the cases of a member", [U("who", "Member", { required: true })]),
      sub("modstats", "Show how many actions each moderator did", [U("who", "Moderator")]),
      sub("case", "Show one case", [I("number", "Case number", { required: true, min: 1 })]),
      sub("reason", "Set the reason of a case", [
        I("case", "Case number", { required: true, min: 1 }),
        S("reason", "Why", { required: true, maxLength: 400 }),
      ]),
      sub("members", "List the members in a role", [R("role", "Role", { required: true })]),
      sub("nick", "Change the nickname of a member", [
        U("who", "Member", { required: true }),
        S("nickname", "New nickname", { required: true, maxLength: 32 }),
      ]),
      sub("temprole", "Give a role for a limited time", [
        U("who", "Member", { required: true }),
        R("role", "Role", { required: true }),
        S("time", "How long, for example 1d", { required: true }),
      ]),
    ],
  },
  {
    name: "snipe",
    description: "Show the last deleted message in this channel",
  },
  {
    name: "note",
    description: "Private notes about a member",
    options: [
      sub("add", "Add a note", [U("who", "Member", { required: true }), S("text", "Note", { required: true, maxLength: 500 })]),
      sub("list", "Show the notes of a member", [U("who", "Member", { required: true })]),
      sub("delete", "Delete one note", [
        U("who", "Member", { required: true }),
        I("number", "Note number", { required: true, min: 1 }),
      ]),
      sub("edit", "Change one note", [
        U("who", "Member", { required: true }),
        I("number", "Note number", { required: true, min: 1 }),
        S("text", "New text", { required: true, maxLength: 500 }),
      ]),
      sub("clear", "Delete every note about a member", [U("who", "Member", { required: true })]),
    ],
  },
  {
    name: "config",
    description: "Server settings for Dynity",
    options: [
      sub("show", "Show the current settings", []),
      sub("modlog", "Set the channel for moderation logs", [C("channel", "Channel", { required: true })]),
      sub("welcome", "Set the welcome message", [
        C("channel", "Channel", { required: true }),
        S("message", "Text. Use {user}, {name} and {server}", { required: true, maxLength: 1000 }),
      ]),
      sub("leave", "Set the leave message", [
        C("channel", "Channel", { required: true }),
        S("message", "Text. Use {name} and {server}", { required: true, maxLength: 1000 }),
      ]),
      sub("autorole", "Give a role to every new member", [R("role", "Role", { required: true })]),
      sub("autoroleclear", "Stop giving roles on join", []),
      sub("prefix", "Set the prefix for tags and autoresponders", [S("prefix", "1 to 3 characters", { required: true, minLength: 1, maxLength: 3 })]),
      group("modrole", "The roles that may moderate", [
        sub("add", "Add a moderator role", [R("role", "Role", { required: true })]),
        sub("remove", "Remove a moderator role", [R("role", "Role", { required: true })]),
        sub("list", "Show the moderator roles", []),
      ]),
      group("ignore", "Where Dynity must not work", [
        sub("channel", "Turn Dynity on or off in a channel", [C("channel", "Channel", { required: true })]),
        sub("role", "Turn Dynity on or off for a role", [R("role", "Role", { required: true })]),
        sub("user", "Turn Dynity on or off for a person", [U("user", "Person", { required: true })]),
        sub("list", "Show the ignored places", []),
      ]),
      group("automod", "Automatic moderation", [
        sub("status", "Show the automod settings", []),
        sub("enable", "Turn automod on or off", [B("on", "On or off", { required: true })]),
        sub("rule", "Turn one rule on or off", [
          S("rule", "Rule", { required: true, choices: automodRules }),
          B("on", "On or off", { required: true }),
        ]),
        sub("word", "Add a banned word", [S("word", "Word or phrase", { required: true, maxLength: 60 })]),
        sub("unword", "Remove a banned word", [S("word", "Word or phrase", { required: true, maxLength: 60 })]),
        sub("action", "What automod does", [
          S("action", "Action", {
            required: true,
            choices: [
              { name: "Delete the message", value: "delete" },
              { name: "Delete and mute 10 minutes", value: "timeout" },
              { name: "Delete and warn", value: "warn" },
            ],
          }),
        ]),
      ]),
    ],
  },
  {
    name: "role",
    description: "Manage roles and the roles of a member",
    options: [
      sub("add", "Give a role to a member", [U("who", "Member", { required: true }), R("role", "Role", { required: true })]),
      sub("remove", "Take a role from a member", [U("who", "Member", { required: true }), R("role", "Role", { required: true })]),
      sub("create", "Make a new role", [
        S("name", "Role name", { required: true, maxLength: 32 }),
        S("color", "Hex color, like #5865f2"),
        B("mentionable", "Can people mention it"),
      ]),
      sub("delete", "Delete a role", [R("role", "Role", { required: true })]),
      sub("color", "Change the color of a role", [
        R("role", "Role", { required: true }),
        S("color", "Hex color, like #5865f2", { required: true, maxLength: 7 }),
      ]),
      sub("rename", "Change the name of a role", [
        R("role", "Role", { required: true }),
        S("name", "New name", { required: true, maxLength: 32 }),
      ]),
      sub("info", "Show one role", [R("role", "Role", { required: true })]),
      sub("mentionable", "Let people mention a role or not", [
        R("role", "Role", { required: true }),
        B("on", "On or off", { required: true }),
      ]),
    ],
  },
  {
    name: "rank",
    description: "Roles people can give themselves",
    options: [
      sub("join", "Give yourself a rank", [S("rank", "Rank name from /rank list", { required: true })]),
      sub("leave", "Remove a rank from yourself", [S("rank", "Rank name from /rank list", { required: true })]),
      sub("list", "Show the ranks", []),
      sub("add", "Make a rank", [S("name", "Rank name", { required: true, maxLength: 32 }), R("role", "Role", { required: true })]),
      sub("delete", "Delete a rank", [S("name", "Rank name", { required: true })]),
    ],
  },
  {
    name: "tag",
    description: "Saved answers, used with the prefix",
    options: [
      sub("create", "Save a tag", [S("name", "Tag name", { required: true, maxLength: 32 }), S("text", "The answer", { required: true, maxLength: 2000 })]),
      sub("edit", "Change a tag", [S("name", "Tag name", { required: true }), S("text", "New answer", { required: true, maxLength: 2000 })]),
      sub("delete", "Delete a tag", [S("name", "Tag name", { required: true })]),
      sub("show", "Show a tag", [S("name", "Tag name", { required: true })]),
      sub("list", "Show every tag", []),
    ],
  },
  {
    name: "autoresponder",
    description: "Automatic answers to a word or phrase",
    options: [
      sub("add", "Add an answer", [
        S("trigger", "Word or phrase", { required: true, maxLength: 100 }),
        S("answer", "The answer", { required: true, maxLength: 1000 }),
      ]),
      sub("remove", "Remove an answer", [S("trigger", "Word or phrase", { required: true })]),
      sub("list", "Show the answers", []),
    ],
  },
  {
    name: "reactionrole",
    description: "Roles people get by pressing a reaction",
    options: [
      sub("create", "Post a message with a reaction role", [
        C("channel", "Channel", { required: true }),
        S("emoji", "One emoji", { required: true, maxLength: 32 }),
        R("role", "Role", { required: true }),
      ]),
      sub("remove", "Delete a reaction role", [S("message", "Message id from /reactionrole list", { required: true })]),
      sub("list", "Show the reaction roles", []),
    ],
  },
  {
    name: "highlight",
    description: "Get a message when a phrase is said",
    options: [
      sub("add", "Watch a phrase", [S("phrase", "Word or phrase", { required: true, maxLength: 60 })]),
      sub("remove", "Stop watching a phrase", [S("phrase", "Word or phrase", { required: true })]),
      sub("list", "Show the phrases you watch", []),
    ],
  },
  {
    name: "remind",
    description: "Reminders",
    options: [
      sub("set", "Ask Dynity to remind you", [
        S("time", "When, for example 10m or 2h", { required: true }),
        S("text", "What about", { required: true, maxLength: 500 }),
      ]),
      sub("list", "Show your reminders", []),
      sub("cancel", "Cancel a reminder", [I("id", "Reminder number", { required: true, min: 1 })]),
    ],
  },
  {
    name: "giveaway",
    description: "Giveaways with a button to enter",
    options: [
      sub("start", "Start a giveaway", [
        S("prize", "What people can win", { required: true, maxLength: 200 }),
        S("time", "How long, for example 1h or 2d", { required: true }),
        I("winners", "How many winners", { min: 1, max: 20 }),
      ]),
      sub("end", "End a giveaway now", [S("message", "Message id", { required: true })]),
      sub("reroll", "Pick new winners", [S("message", "Message id", { required: true })]),
    ],
  },
  {
    name: "poll",
    description: "A poll with up to ten answers",
    options: [
      S("question", "The question", { required: true, maxLength: 200 }),
      S("answers", "Answers, separated by commas", { required: true, maxLength: 900 }),
    ],
  },
  {
    name: "announce",
    description: "Post a message with the bot",
    options: [
      C("channel", "Channel", { required: true }),
      S("text", "The message", { required: true, maxLength: 2000 }),
    ],
  },
  {
    name: "embed",
    description: "Post an embed with the bot",
    options: [
      C("channel", "Channel", { required: true }),
      S("title", "Title", { required: true, maxLength: 200 }),
      S("text", "Body", { required: true, maxLength: 4000 }),
      S("color", "Hex color, like #5865f2", { maxLength: 7 }),
    ],
  },
  {
    name: "afk",
    description: "Tell people you are away",
    options: [S("text", "Why you are away", { maxLength: 200 })],
  },
  {
    name: "help",
    description: "List the commands of Dynity",
    options: [S("command", "One command to explain", { maxLength: 32 })],
  },
  {
    name: "bot",
    description: "Information about Dynity",
    options: [
      sub("info", "What Dynity does", []),
      sub("stats", "Counts and uptime", []),
      sub("uptime", "How long Dynity has been online", []),
    ],
  },
  { name: "ping", description: "Check that Dynity answers" },
  {
    name: "userinfo",
    description: "Information about a member",
    options: [U("who", "Member, you by default")],
  },
  { name: "serverinfo", description: "Information about this server" },
  {
    name: "avatar",
    description: "Show the avatar of a member",
    options: [U("who", "Member, you by default")],
  },
  { name: "membercount", description: "How many members this server has" },
  { name: "roles", description: "List the roles of this server" },
  {
    name: "color",
    description: "Show a color from a hex code",
    options: [S("hex", "For example #5865f2", { required: true, maxLength: 7 })],
  },
  {
    name: "roll",
    description: "Roll dice, like 2d6",
    options: [S("dice", "Dice, like 2d6 or d20", { maxLength: 12 })],
  },
  { name: "flip", description: "Flip a coin" },
  {
    name: "rps",
    description: "Play rock, paper, scissors",
    options: [
      S("pick", "Your move", {
        required: true,
        choices: [
          { name: "Rock", value: "rock" },
          { name: "Paper", value: "paper" },
          { name: "Scissors", value: "scissors" },
        ],
      }),
    ],
  },
];

export const guildOnly = new Set([
  "setup", "backup", "mod", "note", "config", "role", "rank", "tag", "autoresponder", "reactionrole",
  "highlight", "remind", "giveaway", "poll", "announce", "embed", "serverinfo",
  "membercount", "roles", "userinfo", "snipe",
]);
