const { SlashCommandBuilder, ChannelType } = require('discord.js');
const KIKI = require('../../utils/kiki.js');
const CloudSync = require('../../utils/cloudSync.js');
const KikiEmbed = require('../../utils/embed.js');

function resolveTargetChannel(guild, fallbackChannel, channelOpt, query) {
  if (channelOpt) return channelOpt;
  const q = (query || '').trim();
  if (!q) return fallbackChannel || null;
  const id = q.replace(/[<#>]/g, '');
  if (id && guild.channels.cache.has(id)) {
    return guild.channels.cache.get(id);
  }
  const needle = q.toLowerCase();
  return guild.channels.cache.find(
    ch => ch && ch.type !== ChannelType.GuildCategory && typeof ch.send === 'function' && ch.name.toLowerCase() === needle
  ) || guild.channels.cache.find(
    ch => ch && ch.type !== ChannelType.GuildCategory && typeof ch.send === 'function' && ch.name.toLowerCase().includes(needle)
  ) || null;
}

function applyLeaveChannel(guild, client, target) {
  const cfg = KIKI.loadConfig();
  if (!cfg.guilds) cfg.guilds = {};
  if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
  cfg.guilds[guild.id].leave_channel_id = target.id;
  cfg.guilds[guild.id].leave_enabled = true;
  KIKI.saveConfig(cfg);
  CloudSync.schedulePush(client, 3000);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('leave-channel-set')
    .setDescription('🚪 Set channel where member farewells appear')
    .addChannelOption(o => o.setName('channel').setDescription('Channel for farewell messages').setRequired(false))
    .addStringOption(o => o.setName('query').setDescription('Channel mention, ID, or name').setRequired(false)),

  async execute(interaction, client) {
    if (!interaction.guild) {
      return interaction.reply({ embeds: [KikiEmbed.error('Server Only', 'This command can only be used inside a server.')], ephemeral: true });
    }
    if (!KIKI.isSafe(interaction.guild, interaction.user.id, client)) {
      return interaction.reply({ embeds: [KikiEmbed.error('Access Denied', 'You do not have permission to configure leave settings.')], ephemeral: true });
    }

    const channelOpt = interaction.options.getChannel('channel');
    const query = interaction.options.getString('query');
    const target = resolveTargetChannel(interaction.guild, interaction.channel, channelOpt, query);

    if (!target || target.type === ChannelType.GuildCategory || typeof target.send !== 'function') {
      return interaction.reply({
        embeds: [KikiEmbed.error('Invalid Channel', 'Could not find a valid text channel. Mention a `#channel`, provide a channel ID, or run this in the target channel.')],
        ephemeral: true
      });
    }

    applyLeaveChannel(interaction.guild, client, target);

    const embed = KikiEmbed.success('🚪 Leave Channel Set',
      `Farewell notifications will now be sent to <#${target.id}>.\n\n` +
      `**Leave Greeting:** \`Enabled\`\n` +
      `**Channel:** <#${target.id}> (\`${target.id}\`)`
    );
    await interaction.reply({ embeds: [embed] });
  },

  name: 'leave-channel-set',
  aliases: ['k-leave-channel-set', 'leavechannelset'],
  async run(message, args, client) {
    if (!message.guild) return;
    if (!KIKI.isSafe(message.guild, message.author.id, client)) {
      return message.reply({ embeds: [KikiEmbed.error('Access Denied', 'You do not have permission to configure leave settings.')] });
    }

    const mentionCh = message.mentions?.channels?.first?.() || null;
    const query = args.join(' ');
    const target = resolveTargetChannel(message.guild, message.channel, mentionCh, query);

    if (!target || target.type === ChannelType.GuildCategory || typeof target.send !== 'function') {
      return message.reply({
        embeds: [KikiEmbed.error('Invalid Channel', 'Could not find a valid text channel. Mention a `#channel`, provide a channel ID, or run this inside the target channel.')]
      });
    }

    applyLeaveChannel(message.guild, client, target);

    const embed = KikiEmbed.success('🚪 Leave Channel Set',
      `Farewell notifications will now be sent to <#${target.id}>.\n\n` +
      `**Leave Greeting:** \`Enabled\`\n` +
      `**Channel:** <#${target.id}> (\`${target.id}\`)`
    );
    return message.reply({ embeds: [embed] });
  }
};
