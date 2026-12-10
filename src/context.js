// Turn a Freedm interaction into the small object the handlers use.
// The library walks the subcommand levels and leaves only plain options in
// `data`, so the subcommand and group come from the resolver itself.
export function buildContext(interaction) {
  const resolver = interaction.options;
  const args = {};
  for (const option of resolver?.data ?? []) args[option.name] = option.value;
  const resolved = resolver?.resolved ?? { users: {} };

  return {
    interaction,
    guildId: interaction.guildId ?? null,
    channelId: interaction.channelId ?? null,
    user: interaction.user,
    sub: resolver?.subcommand ?? null,
    group: resolver?.group ?? null,
    args,
    userArg: (name) => resolved.users?.[args[name]] ?? { id: args[name], name: String(args[name]) },
  };
}
