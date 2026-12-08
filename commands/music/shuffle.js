// KIKI Bot - Shuffle Music Queue Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

async function handleShuffle(guild, member, replyFn) {
  const access = MusicEngine.checkVoiceAccess(guild, member);
  if (!access.ok) return replyFn({ embeds: [KikiEmbed.error('Voice Channel Required 🔊', access.message)], ephemeral: true });
  const djPerm = MusicEngine.checkDjPermission(guild, member);
  if (!djPerm.ok) return replyFn({ embeds: [KikiEmbed.error('DJ Role Required 🎧', djPerm.message)], ephemeral: true });

  const q = MusicEngine.getQueue(guild.id);
  if (!q || q.tracks.length < 2) {
    return replyFn({ embeds: [KikiEmbed.warn('Shuffle Unavailable', 'Shuffle karne ke liye queue me kam se kam 2 songs hone chahiye!')], ephemeral: true });
  }
  const count = MusicEngine.shuffle(guild.id);
  return replyFn({ embeds: [KikiEmbed.success('Queue Shuffled 🔀', `**${count}** upcoming songs shuffle kar diye gaye hain!`)] });
}

module.exports = {
  data: new SlashCommandBuilder().setName('shuffle').setDescription('🔀 Shuffle the upcoming music queue'),
  category: 'music',

  async execute(interaction) {
    await handleShuffle(interaction.guild, interaction.member, p => interaction.reply(p));
  },

  name: 'shuffle',
  aliases: ['mix'],
  async run(message) {
    await handleShuffle(message.guild, message.member, p => message.reply(p));
  }
};
