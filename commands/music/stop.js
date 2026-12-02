// KIKI Bot - Stop & Leave VC Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('stop')
    .setDescription('⏹️ Stop music, clear queue, and leave voice channel'),

  category: 'music',

  async execute(interaction) {
    const q = MusicEngine.getQueue(interaction.guild.id);
    if (!q) {
      return interaction.reply({ embeds: [KikiEmbed.warn('Not Playing', 'Bot kisi voice channel me music play nahi kar raha!')], ephemeral: true });
    }
    MusicEngine.destroyQueue(interaction.guild.id);
    await interaction.reply({ embeds: [KikiEmbed.success('Stopped ⏹️', 'Music band kar diya aur KIKI ne VC chhod diya!')] });
  },

  name: 'stop',
  aliases: ['leave', 'dc', 'disconnect'],
  async run(message) {
    const ok = MusicEngine.destroyQueue(message.guild.id);
    if (!ok) {
      return message.reply({ embeds: [KikiEmbed.warn('Not Playing', 'Bot kisi voice channel me music play nahi kar raha!')] });
    }
    await message.reply({ embeds: [KikiEmbed.success('Stopped ⏹️', 'Music band kar diya aur KIKI ne VC chhod diya!')] });
  }
};
