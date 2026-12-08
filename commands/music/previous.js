// KIKI Bot - Previous Song Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

async function handlePrevious(guild, member, replyFn) {
  const access = MusicEngine.checkVoiceAccess(guild, member);
  if (!access.ok) return replyFn({ embeds: [KikiEmbed.error('Voice Channel Required 🔊', access.message)], ephemeral: true });
  const djPerm = MusicEngine.checkDjPermission(guild, member);
  if (!djPerm.ok) return replyFn({ embeds: [KikiEmbed.error('DJ Role Required 🎧', djPerm.message)], ephemeral: true });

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
    await handlePrevious(interaction.guild, interaction.member, p => interaction.editReply(p));
  },

  name: 'previous',
  aliases: ['prev', 'back'],
  async run(message) {
    await handlePrevious(message.guild, message.member, p => message.reply(p));
  }
};
