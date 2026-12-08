// KIKI Bot - Loop Mode Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

async function handleLoop(guild, member, mode, replyFn) {
  const access = MusicEngine.checkVoiceAccess(guild, member);
  if (!access.ok) return replyFn({ embeds: [KikiEmbed.error('Voice Channel Required 🔊', access.message)], ephemeral: true });
  const djPerm = MusicEngine.checkDjPermission(guild, member);
  if (!djPerm.ok) return replyFn({ embeds: [KikiEmbed.error('DJ Role Required 🎧', djPerm.message)], ephemeral: true });
  const next = MusicEngine.setLoop(guild.id, mode);
  if (!next) return replyFn({ embeds: [KikiEmbed.warn('Not Playing', 'Abhi koi song play nahi ho raha!')], ephemeral: true });
  return replyFn({ embeds: [KikiEmbed.success('Loop Updated 🔁', `Loop mode ab **${next.toUpperCase()}** par set hai!`)] });
}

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
    await handleLoop(interaction.guild, interaction.member, mode, p => interaction.reply(p));
  },

  name: 'loop',
  aliases: ['repeat'],
  async run(message, args) {
    const arg = (args[0] || '').toLowerCase();
    const mode = ['off', 'track', 'queue'].includes(arg) ? arg : null;
    await handleLoop(message.guild, message.member, mode, p => message.reply(p));
  }
};
