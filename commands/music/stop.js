// KIKI Bot - Stop & Leave VC Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

async function handleStop(guild, member, replyFn) {
  const access = MusicEngine.checkVoiceAccess(guild, member);
  if (!access.ok) {
    return replyFn({ embeds: [KikiEmbed.error('Voice Channel Required 🔊', access.message)], ephemeral: true });
  }
  const djPerm = MusicEngine.checkDjPermission(guild, member);
  if (!djPerm.ok) {
    return replyFn({ embeds: [KikiEmbed.error('DJ Role Required 🎧', djPerm.message)], ephemeral: true });
  }
  const mCfg = MusicEngine.getGuildMusicConfig(guild.id);
  const q = MusicEngine.getQueue(guild.id);
  if (!q || (mCfg.stay247Enabled && !q.current && q.tracks.length === 0)) {
    return replyFn({ embeds: [KikiEmbed.warn('Not Playing', 'Abhi koi song play nahi ho raha!')], ephemeral: true });
  }
  MusicEngine.destroyQueue(guild.id);
  const msg = mCfg.stay247Enabled && mCfg.lockedChannelId
    ? `Music band kar diya aur queue clear ho gayi! *(24/7 Lock ON hai, isliye KIKI <#${mCfg.lockedChannelId}> me hi rahega.)*`
    : 'Music band kar diya aur KIKI ne VC chhod diya!';
  return replyFn({ embeds: [KikiEmbed.success('Stopped ⏹️', msg)] });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('stop')
    .setDescription('⏹️ Stop music, clear queue, and leave voice channel'),

  category: 'music',

  async execute(interaction) {
    await handleStop(interaction.guild, interaction.member, p => interaction.reply(p));
  },

  name: 'stop',
  aliases: ['leave', 'dc', 'disconnect'],
  async run(message) {
    await handleStop(message.guild, message.member, p => message.reply(p));
  }
};
