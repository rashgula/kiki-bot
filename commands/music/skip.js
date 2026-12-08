// KIKI Bot - Skip Music Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

async function handleSkip(guild, member, replyFn) {
  const access = MusicEngine.checkVoiceAccess(guild, member);
  if (!access.ok) {
    return replyFn({ embeds: [KikiEmbed.error('Voice Channel Required 🔊', access.message)], ephemeral: true });
  }
  const djPerm = MusicEngine.checkDjPermission(guild, member);
  if (!djPerm.ok) {
    return replyFn({ embeds: [KikiEmbed.error('DJ Role Required 🎧', djPerm.message)], ephemeral: true });
  }
  const q = MusicEngine.getQueue(guild.id);
  if (!q || !q.current) {
    return replyFn({ embeds: [KikiEmbed.warn('Nothing Playing', 'Abhi koi song play nahi ho raha!')], ephemeral: true });
  }
  const skipped = MusicEngine.skip(guild.id);
  return replyFn({ embeds: [KikiEmbed.success('Song Skipped ⏭️', `Skipped **${skipped?.title || 'current track'}**`)] });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('skip')
    .setDescription('⏭️ Skip the currently playing song'),

  category: 'music',

  async execute(interaction) {
    await handleSkip(interaction.guild, interaction.member, p => interaction.reply(p));
  },

  name: 'skip',
  aliases: ['next'],
  async run(message) {
    await handleSkip(message.guild, message.member, p => message.reply(p));
  }
};
