// KIKI Bot - Play Music Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');
const config = require('../../config.js');

async function handlePlay(guild, member, channel, query, replyFn, editFn) {
  const access = MusicEngine.checkVoiceAccess(guild, member, { requireVcEvenWhenIdle: true });
  if (!access.ok) {
    return replyFn({
      embeds: [KikiEmbed.error('Voice Channel Required 🔊', access.message)],
      ephemeral: true
    });
  }
  const reqPerm = MusicEngine.checkRequestPermission(guild, member);
  if (!reqPerm.ok) {
    return replyFn({
      embeds: [KikiEmbed.error('Permission Required 🎧', reqPerm.message)],
      ephemeral: true
    });
  }
  const vc = member.voice?.channel;
  if (!vc) {
    return replyFn({
      embeds: [KikiEmbed.error('Join Voice Channel 🔊', 'Gaana bajane ke liye pehle kisi **Voice Channel** me join karo!')],
      ephemeral: true
    });
  }

  if (!query || !query.trim()) {
    return replyFn({
      embeds: [KikiEmbed.warn('Song Name Missing 🎵', 'Usage: `&play <song name ya YouTube/Spotify/SoundCloud link>`\nExample: `&play kesariya brahmastra`')],
      ephemeral: true
    });
  }

  await replyFn({
    embeds: [KikiEmbed.info('Searching Song 🔍', `Processing **\`${query.slice(0, 120)}\`** for **${vc.name}**...`)]
  });

  try {
    const out = await MusicEngine.play(guild, vc, channel, query, member.user);
    if (out.playlistInfo) {
      return editFn({
        embeds: [KikiEmbed.build({
          title: `💚 Imported Spotify ${out.playlistInfo.kind === 'album' ? 'Album' : 'Playlist'}`,
          description:
            `**[${out.playlistInfo.name}](${out.playlistInfo.url})**\n` +
            `• 👤 **Creator:** \`${out.playlistInfo.owner || 'Spotify'}\`\n` +
            `• 🎶 **Songs Added:** \`${out.tracksAdded}\` / \`${out.playlistInfo.totalTracks}\`\n` +
            `• ▶️ **Now / First Track:** **${out.track?.title || 'Queued'}**\n` +
            `• 🎧 **Requested By:** ${member.user.tag}`,
          thumbnail: out.playlistInfo.coverUrl || out.track?.thumbnail || config.EMBED.THUMBNAIL,
          color: config.COLORS.PRIMARY
        })]
      });
    }

    if (out.status === 'queued') {
      return editFn({
        embeds: [KikiEmbed.build({
          title: '📜 Added to Queue',
          description:
            `**[${out.track.title}](${out.track.url})**\n` +
            `• ⏱️ **Duration:** \`${out.track.durationText}\`\n` +
            `• 📍 **Queue Position:** \`#${out.position}\`\n` +
            `• 🎧 **Requested By:** ${member.user.tag}`,
          thumbnail: out.track.thumbnail || config.EMBED.THUMBNAIL,
          color: config.COLORS.PRIMARY
        })]
      });
    }

    return editFn({
      embeds: [KikiEmbed.success('Music Started 🎵', `Joined **${vc.name}** & started playing **[${out.track.title}](${out.track.url})**!`)]
    });
  } catch (err) {
    return editFn({
      embeds: [KikiEmbed.error('Music Error ❌', `Gaana play karne me problem aayi: \`${err.message}\``)]
    });
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('play')
    .setDescription('🎵 Play a song by name or YouTube URL in your voice channel')
    .addStringOption(opt =>
      opt.setName('song')
        .setDescription('Song name or YouTube link')
        .setRequired(true)
    ),

  category: 'music',

  async execute(interaction) {
    const query = interaction.options.getString('song');
    let deferred = false;
    await handlePlay(
      interaction.guild,
      interaction.member,
      interaction.channel,
      query,
      async (p) => {
        if (!deferred && !p.ephemeral) {
          deferred = true;
          return interaction.reply(p);
        }
        return interaction.reply(p);
      },
      async (p) => interaction.editReply(p)
    );
  },

  name: 'play',
  aliases: ['song', 'music', 'bajao'],
  async run(message, args) {
    const query = args.join(' ').trim();
    let statusMsg = null;
    await handlePlay(
      message.guild,
      message.member,
      message.channel,
      query,
      async (p) => { statusMsg = await message.reply(p); },
      async (p) => { if (statusMsg) await statusMsg.edit(p).catch(() => {}); }
    );
  }
};
