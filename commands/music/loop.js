// KIKI Bot - Loop Mode Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('loop')
    .setDescription('🔁 Toggle music loop mode (off / track / queue)')
    .addStringOption(o =>
      o.setName('mode').setDescription('Loop mode')
        .addChoices({ name: 'Off', value: 'off' }, { name: 'Current Song', value: 'track' }, { name: 'Entire Queue', value: 'queue' })
    ),

  category: 'music',

  async execute(interaction) {
    const mode = interaction.options.getString('mode');
    const next = MusicEngine.setLoop(interaction.guild.id, mode);
    if (!next) return interaction.reply({ embeds: [KikiEmbed.warn('Not Playing', 'Abhi koi song play nahi ho raha!')], ephemeral: true });
    await interaction.reply({ embeds: [KikiEmbed.success('Loop Updated 🔁', `Loop mode ab **${next.toUpperCase()}** par set hai!`)] });
  },

  name: 'loop',
  aliases: ['repeat'],
  async run(message, args) {
    const arg = (args[0] || '').toLowerCase();
    const mode = ['off', 'track', 'queue'].includes(arg) ? arg : null;
    const next = MusicEngine.setLoop(message.guild.id, mode);
    if (!next) return message.reply({ embeds: [KikiEmbed.warn('Not Playing', 'Abhi koi song play nahi ho raha!')] });
    await message.reply({ embeds: [KikiEmbed.success('Loop Updated 🔁', `Loop mode ab **${next.toUpperCase()}** par set hai!`)] });
  }
};
