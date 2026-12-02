// KIKI Bot - Volume Control Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('volume')
    .setDescription('🔊 Set the music playback volume (1-150)')
    .addIntegerOption(o => o.setName('level').setDescription('Volume 1-150').setRequired(true).setMinValue(1).setMaxValue(150)),

  category: 'music',

  async execute(interaction) {
    const val = interaction.options.getInteger('level');
    const clean = MusicEngine.setVolume(interaction.guild.id, val);
    if (!clean) return interaction.reply({ embeds: [KikiEmbed.warn('Not Playing', 'Abhi koi song play nahi ho raha!')], ephemeral: true });
    await interaction.reply({ embeds: [KikiEmbed.success('Volume Updated 🔊', `Player volume **${clean}%** par set ho gaya!`)] });
  },

  name: 'volume',
  aliases: ['vol'],
  async run(message, args) {
    const val = parseInt(args[0], 10);
    if (isNaN(val) || val < 1 || val > 150) {
      return message.reply({ embeds: [KikiEmbed.warn('Invalid Volume', 'Usage: `&volume <1-150>` (e.g. `&volume 80`)')] });
    }
    const clean = MusicEngine.setVolume(message.guild.id, val);
    if (!clean) return message.reply({ embeds: [KikiEmbed.warn('Not Playing', 'Abhi koi song play nahi ho raha!')] });
    await message.reply({ embeds: [KikiEmbed.success('Volume Updated 🔊', `Player volume **${clean}%** par set ho gaya!`)] });
  }
};
