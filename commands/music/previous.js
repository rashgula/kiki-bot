// KIKI Bot - Previous Song Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

async function handlePrevious(guild, channelId, member, replyFn) {
  const ctx = MusicEngine.checkCommandContext(guild, channelId, member, { checkVc: true, checkDj: true });
  if (!ctx.ok) return replyFn({ embeds: [KikiEmbed.error(ctx.title, ctx.message)], ephemeral: true });

  const prev = await MusicEngine.previous(guild.id).catch(() => null);
  if (!prev) {
    return replyFn({ embeds: [KikiEmbed.warn('No Previous Song', 'History me koi pichhla song nahi hai!')], ephemeral: true });
  }
  return replyFn({ embeds: [KikiEmbed.success('Playing Previous ⏮️', `Wapas play ho raha hai: **[${prev.title}](${prev.url})**`)] });
}

module.exports = {
  data: new SlashCommandBuilder().setName('previous').setDescription('⏮️ Play the previous song from history'),
  category: 'music',

  async execute(interaction) {
    await interaction.deferReply();
    await handlePrevious(interaction.guild, interaction.channelId, interaction.member, p => interaction.editReply(p));
  },

  name: 'previous',
  aliases: ['prev', 'back'],
  async run(message) {
    await handlePrevious(message.guild, message.channel.id, message.member, p => message.reply(p));
  }
};
