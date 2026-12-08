// KIKI Bot - Pause Music Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

async function handlePause(guild, channelId, member, replyFn) {
  const ctx = MusicEngine.checkCommandContext(guild, channelId, member, { checkVc: true, checkDj: true });
  if (!ctx.ok) return replyFn({ embeds: [KikiEmbed.error(ctx.title, ctx.message)], ephemeral: true });
  const ok = MusicEngine.pause(guild.id);
  if (!ok) return replyFn({ embeds: [KikiEmbed.warn('Nothing Playing', 'Abhi koi song chal nahi raha!')], ephemeral: true });
  return replyFn({ embeds: [KikiEmbed.info('Paused ⏸️', 'Song pause kar diya gaya hai. `&resume` se wapas chalu karein!')] });
}

module.exports = {
  data: new SlashCommandBuilder().setName('pause').setDescription('⏸️ Pause the currently playing song'),
  category: 'music',
  async execute(interaction) { await handlePause(interaction.guild, interaction.channelId, interaction.member, p => interaction.reply(p)); },
  name: 'pause',
  aliases: [],
  async run(message) { await handlePause(message.guild, message.channel.id, message.member, p => message.reply(p)); }
};
