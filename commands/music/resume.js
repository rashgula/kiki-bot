// KIKI Bot - Resume Music Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

async function handleResume(guild, member, replyFn) {
  const access = MusicEngine.checkVoiceAccess(guild, member);
  if (!access.ok) return replyFn({ embeds: [KikiEmbed.error('Voice Channel Required 🔊', access.message)], ephemeral: true });
  const djPerm = MusicEngine.checkDjPermission(guild, member);
  if (!djPerm.ok) return replyFn({ embeds: [KikiEmbed.error('DJ Role Required 🎧', djPerm.message)], ephemeral: true });
  const ok = MusicEngine.resume(guild.id);
  if (!ok) return replyFn({ embeds: [KikiEmbed.warn('Nothing Paused', 'Koi song pause nahi hai!')], ephemeral: true });
  return replyFn({ embeds: [KikiEmbed.success('Resumed ▶️', 'Music wapas start kar diya gaya hai!')] });
}

module.exports = {
  data: new SlashCommandBuilder().setName('resume').setDescription('▶️ Resume paused music'),
  category: 'music',

  async execute(interaction) {
    await handleResume(interaction.guild, interaction.member, p => interaction.reply(p));
  },

  name: 'resume',
  aliases: [],
  async run(message) {
    await handleResume(message.guild, message.member, p => message.reply(p));
  }
};
