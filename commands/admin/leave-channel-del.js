const { SlashCommandBuilder } = require('discord.js');
const KIKI = require('../../utils/kiki.js');
const CloudSync = require('../../utils/cloudSync.js');
const KikiEmbed = require('../../utils/embed.js');

function disableLeaveChannel(guild, client) {
  const cfg = KIKI.loadConfig();
  if (!cfg.guilds) cfg.guilds = {};
  if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
  cfg.guilds[guild.id].leave_enabled = false;
  cfg.guilds[guild.id].leave_channel_id = null;
  KIKI.saveConfig(cfg);
  CloudSync.schedulePush(client, 3000);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('leave-channel-del')
    .setDescription('❌ Disable automated member farewells')
    .addStringOption(o => o.setName('query').setDescription('Optional note').setRequired(false)),

  async execute(interaction, client) {
    if (!interaction.guild) {
      return interaction.reply({ embeds: [KikiEmbed.error('Server Only', 'This command can only be used inside a server.')], ephemeral: true });
    }
    if (!KIKI.isSafe(interaction.guild, interaction.user.id, client)) {
      return interaction.reply({ embeds: [KikiEmbed.error('Access Denied', 'You do not have permission to configure leave settings.')], ephemeral: true });
    }

    disableLeaveChannel(interaction.guild, client);

    const embed = KikiEmbed.success('❌ Leave Channel Removed',
      'Automated member farewell messages have been disabled and the leave channel has been cleared for this server.\n\n' +
      'Use `/leave-channel-set` or `/setleave` anytime to re-enable farewells.'
    );
    await interaction.reply({ embeds: [embed] });
  },

  name: 'leave-channel-del',
  aliases: ['k-leave-channel-del', 'leavechanneldel'],
  async run(message, args, client) {
    if (!message.guild) return;
    if (!KIKI.isSafe(message.guild, message.author.id, client)) {
      return message.reply({ embeds: [KikiEmbed.error('Access Denied', 'You do not have permission to configure leave settings.')] });
    }

    disableLeaveChannel(message.guild, client);

    const embed = KikiEmbed.success('❌ Leave Channel Removed',
      'Automated member farewell messages have been disabled and the leave channel has been cleared for this server.\n\n' +
      'Use `!leave-channel-set` or `!setleave` anytime to re-enable farewells.'
    );
    return message.reply({ embeds: [embed] });
  }
};
