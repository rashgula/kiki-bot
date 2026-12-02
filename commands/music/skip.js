// KIKI Bot - Skip Music Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('skip')
    .setDescription('⏭️ Skip the currently playing song'),

  category: 'music',

  async execute(interaction) {
    const q = MusicEngine.getQueue(interaction.guild.id);
    if (!q || !q.current) {
      return interaction.reply({ embeds: [KikiEmbed.warn('Nothing Playing', 'Abhi koi song play nahi ho raha!')], ephemeral: true });
    }
    if (interaction.member.voice?.channelId !== q.voiceChannelId) {
      return interaction.reply({ embeds: [KikiEmbed.error('Same VC Required', `Skip karne ke liye <#${q.voiceChannelId}> me join karein!`)], ephemeral: true });
    }
    const skipped = MusicEngine.skip(interaction.guild.id);
    await interaction.reply({ embeds: [KikiEmbed.success('Song Skipped ⏭️', `Skipped **${skipped?.title || 'current track'}**`)] });
  },

  name: 'skip',
  aliases: ['next'],
  async run(message) {
    const q = MusicEngine.getQueue(message.guild.id);
    if (!q || !q.current) {
      return message.reply({ embeds: [KikiEmbed.warn('Nothing Playing', 'Abhi koi song play nahi ho raha!')] });
    }
    if (message.member.voice?.channelId !== q.voiceChannelId) {
      return message.reply({ embeds: [KikiEmbed.error('Same VC Required', `Skip karne ke liye <#${q.voiceChannelId}> me join karein!`)] });
    }
    const skipped = MusicEngine.skip(message.guild.id);
    await message.reply({ embeds: [KikiEmbed.success('Song Skipped ⏭️', `Skipped **${skipped?.title || 'current track'}**`)] });
  }
};
