// KIKI Bot - Seek Timestamp Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');
const MusicSources = require('../../utils/musicSources.js');

function parseTimestamp(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return NaN;
  if (/^\d+$/.test(clean)) return parseInt(clean, 10);
  const parts = clean.split(':').map(n => parseInt(n, 10));
  if (parts.some(isNaN)) return NaN;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return NaN;
}

async function handleSeek(guild, channelId, member, rawInput, replyFn) {
  const ctx = MusicEngine.checkCommandContext(guild, channelId, member, { checkVc: true, checkDj: true });
  if (!ctx.ok) return replyFn({ embeds: [KikiEmbed.error(ctx.title, ctx.message)], ephemeral: true });

  const q = MusicEngine.getQueue(guild.id);
  if (!q || !q.current) return replyFn({ embeds: [KikiEmbed.warn('Nothing Playing', 'Abhi koi song play nahi ho raha!')], ephemeral: true });

  const sec = parseTimestamp(rawInput);
  if (isNaN(sec) || sec < 0) {
    return replyFn({ embeds: [KikiEmbed.warn('Invalid Time', 'Usage: `&seek 1:15` ya `&seek 75` (seconds)')], ephemeral: true });
  }

  const jumped = await MusicEngine.seek(guild.id, sec).catch(() => null);
  if (jumped === null) {
    return replyFn({ embeds: [KikiEmbed.error('Seek Failed', 'Is stream par seek karne me error aaya.')], ephemeral: true });
  }
  return replyFn({ embeds: [KikiEmbed.success('Seeked ⏩', `Playback jumped to **${MusicSources.formatTrackDuration(jumped)}**`)] });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('seek')
    .setDescription('⏩ Jump to a specific timestamp in the current song (e.g. 1:30 or 90)')
    .addStringOption(o => o.setName('time').setDescription('Timestamp (e.g. 1:15 or 75)').setRequired(true)),
  category: 'music',

  async execute(interaction) {
    await interaction.deferReply();
    await handleSeek(interaction.guild, interaction.channelId, interaction.member, interaction.options.getString('time'), p => interaction.editReply(p));
  },

  name: 'seek',
  aliases: ['jumpto', 'forward'],
  async run(message, args) {
    await handleSeek(message.guild, message.channel.id, message.member, args[0], p => message.reply(p));
  }
};
