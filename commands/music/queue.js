// KIKI Bot - Queue View Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');
const config = require('../../config.js');

function buildQueueEmbed(guildId) {
  const q = MusicEngine.getQueue(guildId);
  if (!q || (!q.current && q.tracks.length === 0)) {
    return KikiEmbed.info('Music Queue 📜', 'Queue abhi khali hai! `&play <song name>` chalayein.');
  }
  const lines = q.tracks.slice(0, 15).map((t, i) => `**${i + 1}.** [${t.title}](${t.url}) \`[${t.durationText}]\` — *${t.requestedByTag}*`);
  const desc =
    (q.current ? `🎶 **Now Playing:** [${q.current.title}](${q.current.url}) \`[${q.current.durationText}]\`\n\n` : '') +
    (lines.length ? lines.join('\n') : '*Queue me koi aur gaana nahi hai.*');
  return KikiEmbed.build({
    title: `📜 Music Queue (${q.tracks.length} upcoming)`,
    description: desc,
    color: config.COLORS.PRIMARY,
    footer: { text: `Volume: ${q.volume}% • Loop: ${q.loop.toUpperCase()}` }
  });
}

async function handleQueue(guild, member, replyFn) {
  const mCfg = MusicEngine.getGuildMusicConfig(guild.id);
  if (mCfg.stay247Enabled && mCfg.lockedChannelId && member.voice?.channelId !== mCfg.lockedChannelId) {
    const access = MusicEngine.checkVoiceAccess(guild, member);
    if (!access.ok) return replyFn({ embeds: [KikiEmbed.error('Voice Channel Required 🔊', access.message)], ephemeral: true });
  }
  return replyFn({ embeds: [buildQueueEmbed(guild.id)] });
}

module.exports = {
  data: new SlashCommandBuilder().setName('queue').setDescription('📜 View the current music queue'),
  category: 'music',

  async execute(interaction) {
    await handleQueue(interaction.guild, interaction.member, p => interaction.reply(p));
  },

  name: 'queue',
  aliases: ['q', 'playlist'],
  async run(message) {
    await handleQueue(message.guild, message.member, p => message.reply(p));
  }
};
