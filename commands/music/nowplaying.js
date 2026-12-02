// KIKI Bot - Now Playing Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

module.exports = {
  data: new SlashCommandBuilder().setName('nowplaying').setDescription('🎶 Show the currently playing song'),
  category: 'music',

  async execute(interaction) {
    const q = MusicEngine.getQueue(interaction.guild.id);
    if (!q || !q.current) return interaction.reply({ embeds: [KikiEmbed.warn('Nothing Playing', 'Abhi koi song play nahi ho raha!')], ephemeral: true });
    await interaction.reply({
      embeds: [MusicEngine.buildNowPlayingEmbed(q)],
      components: [MusicEngine.buildControlsRow(q.paused, q.loop)]
    });
  },

  name: 'nowplaying',
  aliases: ['currentsong', 'songinfo'],
  async run(message) {
    const q = MusicEngine.getQueue(message.guild.id);
    if (!q || !q.current) return message.reply({ embeds: [KikiEmbed.warn('Nothing Playing', 'Abhi koi song play nahi ho raha!')] });
    await message.reply({
      embeds: [MusicEngine.buildNowPlayingEmbed(q)],
      components: [MusicEngine.buildControlsRow(q.paused, q.loop)]
    });
  }
};
