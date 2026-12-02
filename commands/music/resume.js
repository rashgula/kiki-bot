// KIKI Bot - Resume Music Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

module.exports = {
  data: new SlashCommandBuilder().setName('resume').setDescription('▶️ Resume paused music'),
  category: 'music',

  async execute(interaction) {
    const ok = MusicEngine.resume(interaction.guild.id);
    if (!ok) return interaction.reply({ embeds: [KikiEmbed.warn('Nothing Paused', 'Koi song pause nahi hai!')], ephemeral: true });
    await interaction.reply({ embeds: [KikiEmbed.success('Resumed ▶️', 'Music wapas start kar diya gaya hai!')] });
  },

  name: 'resume',
  aliases: [],
  async run(message) {
    const ok = MusicEngine.resume(message.guild.id);
    if (!ok) return message.reply({ embeds: [KikiEmbed.warn('Nothing Paused', 'Koi song pause nahi hai!')] });
    await message.reply({ embeds: [KikiEmbed.success('Resumed ▶️', 'Music wapas start kar diya gaya hai!')] });
  }
};
