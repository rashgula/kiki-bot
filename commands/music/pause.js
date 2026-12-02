// KIKI Bot - Pause Music Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

module.exports = {
  data: new SlashCommandBuilder().setName('pause').setDescription('⏸️ Pause the currently playing song'),
  category: 'music',

  async execute(interaction) {
    const ok = MusicEngine.pause(interaction.guild.id);
    if (!ok) return interaction.reply({ embeds: [KikiEmbed.warn('Nothing Playing', 'Abhi koi song chal nahi raha!')], ephemeral: true });
    await interaction.reply({ embeds: [KikiEmbed.info('Paused ⏸️', 'Song pause kar diya gaya hai. `&resume` se wapas chalu karein!')] });
  },

  name: 'pause',
  aliases: [],
  async run(message) {
    const ok = MusicEngine.pause(message.guild.id);
    if (!ok) return message.reply({ embeds: [KikiEmbed.warn('Nothing Playing', 'Abhi koi song chal nahi raha!')] });
    await message.reply({ embeds: [KikiEmbed.info('Paused ⏸️', 'Song pause kar diya gaya hai. `&resume` se wapas chalu karein!')] });
  }
};
