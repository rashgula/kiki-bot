// KIKI Bot - Live Lyrics Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');
const MusicSources = require('../../utils/musicSources.js');
const config = require('../../config.js');

async function handleLyrics(guild, channelId, member, queryArg, replyFn) {
  const ctx = MusicEngine.checkCommandContext(guild, channelId, member, { checkVc: false });
  if (!ctx.ok) return replyFn({ embeds: [KikiEmbed.error(ctx.title, ctx.message)], ephemeral: true });

  let lyr;
  if (queryArg && queryArg.trim()) {
    lyr = await MusicSources.fetchLyrics(queryArg.trim(), '');
  } else {
    lyr = await MusicEngine.getLyrics(guild.id);
  }
  if (!lyr?.found) {
    return replyFn({ embeds: [KikiEmbed.warn('Lyrics Unavailable 🎤', lyr?.error || 'Lyrics not available for this song.')], ephemeral: true });
  }
  return replyFn({
    embeds: [KikiEmbed.build({
      title: `🎤 Lyrics — ${lyr.title}`,
      description: `${lyr.artist ? `*${lyr.artist}*\n\n` : ''}${lyr.lyrics.slice(0, 3800)}`,
      color: config.COLORS.PRIMARY,
      footer: { text: `Source: ${lyr.source}` }
    })]
  });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('lyrics')
    .setDescription('🎤 Show lyrics for the currently playing song (or search a song)')
    .addStringOption(o => o.setName('song').setDescription('Optional song name')),
  category: 'music',

  async execute(interaction) {
    await interaction.deferReply();
    await handleLyrics(interaction.guild, interaction.channelId, interaction.member, interaction.options.getString('song'), p => interaction.editReply(p));
  },

  name: 'lyrics',
  aliases: ['ly'],
  async run(message, args) {
    await handleLyrics(message.guild, message.channel.id, message.member, args.join(' '), p => message.reply(p));
  }
};
