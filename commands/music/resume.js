// KIKI Bot - Resume Music Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

async function handleResume(guild, channelId, member, replyFn) {
  const ctx = MusicEngine.checkCommandContext(guild, channelId, member, { checkVc: true, checkDj: true });
  if (!ctx.ok) return replyFn({ embeds: [KikiEmbed.error(ctx.title, ctx.message)], ephemeral: true });
  const ok = MusicEngine.resume(guild.id);
  if (!ok) return replyFn({ embeds: [KikiEmbed.warn('Nothing Paused', 'Koi song pause nahi hai!')], ephemeral: true });
  return replyFn({ embeds: [KikiEmbed.success('Resumed ▶️', 'Music wapas start kar diya gaya hai!')] });
}

module.exports = {
  data: new SlashCommandBuilder().setName('resume').setDescription('▶️ Resume paused music'),
  category: 'music',
  async execute(interaction) { await handleResume(interaction.guild, interaction.channelId, interaction.member, p => interaction.reply(p)); },
  name: 'resume',
  aliases: [],
  async run(message) { await handleResume(message.guild, message.channel.id, message.member, p => message.reply(p)); }
};
