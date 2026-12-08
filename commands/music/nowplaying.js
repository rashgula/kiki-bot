// KIKI Bot - Now Playing Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

async function handleNowPlaying(guild, member, replyFn) {
  const mCfg = MusicEngine.getGuildMusicConfig(guild.id);
  if (mCfg.stay247Enabled && mCfg.lockedChannelId && member.voice?.channelId !== mCfg.lockedChannelId) {
    const access = MusicEngine.checkVoiceAccess(guild, member);
    if (!access.ok) return replyFn({ embeds: [KikiEmbed.error('Voice Channel Required 🔊', access.message)], ephemeral: true });
  }
  const q = MusicEngine.getQueue(guild.id);
  if (!q || !q.current) return replyFn({ embeds: [KikiEmbed.warn('Nothing Playing', 'Abhi koi song play nahi ho raha!')], ephemeral: true });
  return replyFn({
    embeds: [MusicEngine.buildNowPlayingEmbed(q)],
    components: [MusicEngine.buildControlsRow(q.paused, q.loop)]
  });
}

module.exports = {
  data: new SlashCommandBuilder().setName('nowplaying').setDescription('🎶 Show the currently playing song'),
  category: 'music',

  async execute(interaction) {
    await handleNowPlaying(interaction.guild, interaction.member, p => interaction.reply(p));
  },

  name: 'nowplaying',
  aliases: ['currentsong', 'songinfo'],
  async run(message) {
    await handleNowPlaying(message.guild, message.member, p => message.reply(p));
  }
};
