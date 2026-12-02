// KIKI Bot - High-Reliability Voice Music Engine
// Supports YouTube search/URL streaming via @distube/ytdl-core + ffmpeg-static,
// interactive Discord buttons, auto-cleanup, and Web Dashboard live controls.

const ffmpegStatic = require('ffmpeg-static');
if (ffmpegStatic && !process.env.FFMPEG_PATH) {
  process.env.FFMPEG_PATH = ffmpegStatic;
}

const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  NoSubscriberBehavior,
  entersState,
  getVoiceConnection
} = require('@discordjs/voice');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { Ytdl } = require('@distube/ytdl-core');
const chalk = require('chalk');
const KikiEmbed = require('./embed.js');
const KIKI = require('./kiki.js');
const config = require('../config.js');

const ytdl = new Ytdl();
const queues = new Map(); // guildId -> GuildQueue

function formatTrackDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  if (!total) return 'Live / Unknown';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function isYoutubeUrl(str) {
  return /^(https?:\/\/)?(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(String(str || '').trim());
}

function getGuildMusicConfig(guildId) {
  const cfg = KIKI.loadConfig();
  const gData = cfg.guilds?.[guildId] || {};
  return {
    enabled: gData.music_enabled !== undefined ? Boolean(gData.music_enabled) : true,
    defaultVolume: Math.max(5, Math.min(150, Number(gData.music_default_volume ?? 80))),
    djRoleId: gData.music_dj_role_id || ''
  };
}

function buildControlsRow(paused = false, loop = 'off') {
  const loopLabel = loop === 'track' ? '🔁 Loop: Song' : loop === 'queue' ? '🔁 Loop: Queue' : '🔁 Loop: Off';
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('music_toggle')
      .setLabel(paused ? '▶️ Resume' : '⏸️ Pause')
      .setStyle(paused ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_skip')
      .setLabel('⏭️ Skip')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('music_stop')
      .setLabel('⏹️ Stop')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('music_loop')
      .setLabel(loopLabel)
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('music_queue')
      .setLabel('📜 Queue')
      .setStyle(ButtonStyle.Secondary)
  );
}

function buildNowPlayingEmbed(queue) {
  const track = queue.current;
  if (!track) return KikiEmbed.info('KIKI Music 🎵', 'Abhi koi song play nahi ho raha hai.');

  return KikiEmbed.build({
    title: '🎵 Now Playing — KIKI Music',
    description:
      `**[${track.title}](${track.url})**\n\n` +
      `• 👤 **Artist / Channel:** \`${track.author || 'Unknown'}\`\n` +
      `• ⏱️ **Duration:** \`${track.durationText}\`\n` +
      `• 🔊 **Volume:** \`${queue.volume}%\` • **Loop:** \`${queue.loop.toUpperCase()}\`\n` +
      `• 🎧 **Requested By:** ${track.requestedByTag || 'Unknown'}\n` +
      `• 📜 **Up Next:** \`${queue.tracks.length} song(s) in queue\``,
    color: config.COLORS.PRIMARY || 0x9B59B6,
    thumbnail: track.thumbnail || config.EMBED.THUMBNAIL,
    footer: { text: `KIKI Music Engine • VC: ${queue.voiceChannelName || 'Voice Channel'}` },
    timestamp: true
  });
}

const MusicEngine = {
  getQueue(guildId) {
    return queues.get(guildId) || null;
  },

  async searchTrack(query, requestedBy = {}) {
    const clean = String(query || '').trim();
    if (!clean) throw new Error('Song name ya YouTube URL provide karein!');

    if (isYoutubeUrl(clean)) {
      const info = await ytdl.getInfo(clean);
      const vd = info?.videoDetails || {};
      const thumbs = vd.thumbnails || [];
      return {
        title: vd.title || 'YouTube Track',
        url: vd.video_url || clean,
        author: vd.author?.name || 'YouTube',
        lengthSeconds: Number(vd.lengthSeconds || 0),
        durationText: formatTrackDuration(vd.lengthSeconds),
        thumbnail: thumbs[thumbs.length - 1]?.url || null,
        requestedById: requestedBy.id || null,
        requestedByTag: requestedBy.tag || requestedBy.username || 'Member'
      };
    }

    const results = await ytdl.search(clean);
    const items = Array.isArray(results) ? results : (results?.results || []);
    const hit = items.find(v => v && v.url && !v.isUpcoming) || items[0];
    if (!hit) {
      throw new Error(`"${clean}" ke liye koi song nahi mila!`);
    }

    const thumbs = hit.thumbnails || [];
    return {
      title: hit.title || hit.name || clean,
      url: hit.url,
      author: hit.author?.name || 'YouTube',
      lengthSeconds: Number(hit.lengthSeconds || 0),
      durationText: formatTrackDuration(hit.lengthSeconds),
      thumbnail: thumbs[thumbs.length - 1]?.url || null,
      requestedById: requestedBy.id || null,
      requestedByTag: requestedBy.tag || requestedBy.username || 'Member'
    };
  },

  _createGuildQueue(guild, voiceChannel, textChannel) {
    const mCfg = getGuildMusicConfig(guild.id);
    const player = createAudioPlayer({
      behaviors: { noSubscriber: NoSubscriberBehavior.Pause }
    });

    const queue = {
      guild,
      guildId: guild.id,
      voiceChannelId: voiceChannel.id,
      voiceChannelName: voiceChannel.name,
      textChannel,
      connection: null,
      player,
      tracks: [],
      current: null,
      currentResource: null,
      volume: mCfg.defaultVolume,
      loop: 'off',
      paused: false,
      idleTimer: null
    };

    player.on(AudioPlayerStatus.Idle, async () => {
      const finished = queue.current;
      if (finished) {
        if (queue.loop === 'track') {
          queue.tracks.unshift(finished);
        } else if (queue.loop === 'queue') {
          queue.tracks.push(finished);
        }
      }
      queue.current = null;
      queue.currentResource = null;
      await this._playNext(queue).catch(err => {
        console.error('[MUSIC PLAY NEXT ERROR]', err.message);
      });
    });

    player.on('error', async (err) => {
      console.error(`[MUSIC PLAYER ERROR] (${guild.name}):`, err.message);
      if (queue.textChannel?.send) {
        queue.textChannel.send({
          embeds: [KikiEmbed.error('Playback Error ⚠️', `Song stream karne me error aaya: \`${err.message}\`\nAgla song skip kar rahe hain...`)]
        }).catch(() => {});
      }
      queue.current = null;
      await this._playNext(queue).catch(() => {});
    });

    queues.set(guild.id, queue);
    return queue;
  },

  async _ensureConnection(queue, voiceChannel) {
    let conn = getVoiceConnection(queue.guildId) || queue.connection;
    if (conn && conn.joinConfig?.channelId !== voiceChannel.id) {
      try { conn.destroy(); } catch {}
      conn = null;
    }

    if (!conn) {
      conn = joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId: queue.guildId,
        adapterCreator: voiceChannel.guild.voiceAdapterCreator,
        selfDeaf: true,
        selfMute: false
      });

      conn.on(VoiceConnectionStatus.Disconnected, async () => {
        try {
          await Promise.race([
            entersState(conn, VoiceConnectionStatus.Signalling, 5000),
            entersState(conn, VoiceConnectionStatus.Connecting, 5000)
          ]);
        } catch {
          this.destroyQueue(queue.guildId);
        }
      });

      conn.on(VoiceConnectionStatus.Destroyed, () => {
        if (queues.get(queue.guildId)?.connection === conn) {
          queues.delete(queue.guildId);
        }
      });
    }

    await entersState(conn, VoiceConnectionStatus.Ready, 15000);
    conn.subscribe(queue.player);
    queue.connection = conn;
    queue.voiceChannelId = voiceChannel.id;
    queue.voiceChannelName = voiceChannel.name;
    return conn;
  },

  async _playNext(queue) {
    if (queue.idleTimer) {
      clearTimeout(queue.idleTimer);
      queue.idleTimer = null;
    }

    const nextTrack = queue.tracks.shift();
    if (!nextTrack) {
      queue.current = null;
      queue.paused = false;
      queue.idleTimer = setTimeout(() => {
        const q = queues.get(queue.guildId);
        if (q && !q.current && q.tracks.length === 0) {
          this.destroyQueue(queue.guildId);
        }
      }, 3 * 60 * 1000);
      return null;
    }

    queue.current = nextTrack;
    queue.paused = false;

    const stream = await ytdl.download(nextTrack.url, {
      filter: f => f.hasAudio && !f.hasVideo
    });
    const resource = createAudioResource(stream, { inlineVolume: true });
    if (resource.volume) {
      resource.volume.setVolume(Math.max(0.05, Math.min(1.5, queue.volume / 100)));
    }
    queue.currentResource = resource;
    queue.player.play(resource);

    if (queue.textChannel?.send) {
      queue.textChannel.send({
        embeds: [buildNowPlayingEmbed(queue)],
        components: [buildControlsRow(false, queue.loop)]
      }).catch(() => {});
    }

    console.log(chalk.magenta(`  🎵 [KIKI MUSIC] Playing "${nextTrack.title}" in ${queue.guild.name} (#${queue.voiceChannelName})`));
    return nextTrack;
  },

  async play(guild, voiceChannel, textChannel, query, requestedBy = {}) {
    const mCfg = getGuildMusicConfig(guild.id);
    if (!mCfg.enabled) {
      throw new Error('Is server me Music System Dashboard se disabled hai.');
    }

    const track = await this.searchTrack(query, requestedBy);
    let queue = queues.get(guild.id);
    if (!queue) {
      queue = this._createGuildQueue(guild, voiceChannel, textChannel);
    } else if (textChannel) {
      queue.textChannel = textChannel;
    }

    await this._ensureConnection(queue, voiceChannel);

    const wasIdle = !queue.current && queue.player.state.status === AudioPlayerStatus.Idle;
    queue.tracks.push(track);

    if (wasIdle) {
      await this._playNext(queue);
      return { status: 'playing', track, queue };
    }

    return { status: 'queued', track, queue, position: queue.tracks.length };
  },

  pause(guildId) {
    const q = queues.get(guildId);
    if (!q || !q.current) return false;
    q.player.pause();
    q.paused = true;
    return true;
  },

  resume(guildId) {
    const q = queues.get(guildId);
    if (!q || !q.current) return false;
    q.player.unpause();
    q.paused = false;
    return true;
  },

  togglePause(guildId) {
    const q = queues.get(guildId);
    if (!q || !q.current) return null;
    if (q.paused) {
      this.resume(guildId);
    } else {
      this.pause(guildId);
    }
    return q.paused;
  },

  skip(guildId) {
    const q = queues.get(guildId);
    if (!q || (!q.current && q.tracks.length === 0)) return null;
    const skipped = q.current;
    if (q.loop === 'track') q.loop = 'off';
    q.player.stop(true);
    return skipped;
  },

  setVolume(guildId, vol) {
    const q = queues.get(guildId);
    const clean = Math.max(1, Math.min(150, Math.round(Number(vol) || 80)));
    if (!q) return null;
    q.volume = clean;
    if (q.currentResource?.volume) {
      q.currentResource.volume.setVolume(clean / 100);
    }
    return clean;
  },

  setLoop(guildId, mode = null) {
    const q = queues.get(guildId);
    if (!q) return null;
    const modes = ['off', 'track', 'queue'];
    if (mode && modes.includes(mode)) {
      q.loop = mode;
    } else {
      const idx = modes.indexOf(q.loop);
      q.loop = modes[(idx + 1) % modes.length];
    }
    return q.loop;
  },

  destroyQueue(guildId) {
    const q = queues.get(guildId);
    if (!q) {
      const orphan = getVoiceConnection(guildId);
      if (orphan) try { orphan.destroy(); } catch {}
      return false;
    }
    if (q.idleTimer) clearTimeout(q.idleTimer);
    q.tracks = [];
    q.current = null;
    try { q.player.stop(true); } catch {}
    try { q.connection?.destroy(); } catch {}
    queues.delete(guildId);
    return true;
  },

  handleVoiceStateUpdate(oldState, newState) {
    const guild = oldState.guild || newState.guild;
    if (!guild) return;
    const q = queues.get(guild.id);
    if (!q || !q.voiceChannelId) return;

    const vc = guild.channels.cache.get(q.voiceChannelId);
    if (!vc) {
      this.destroyQueue(guild.id);
      return;
    }

    const listeners = vc.members.filter(m => !m.user?.bot).size;
    if (listeners === 0) {
      if (!q.idleTimer) {
        q.idleTimer = setTimeout(() => {
          const cur = queues.get(guild.id);
          if (!cur) return;
          const freshVc = guild.channels.cache.get(cur.voiceChannelId);
          const freshListeners = freshVc ? freshVc.members.filter(m => !m.user?.bot).size : 0;
          if (freshListeners === 0) {
            this.destroyQueue(guild.id);
          }
        }, 15000);
      }
    } else if (q.idleTimer && q.current) {
      clearTimeout(q.idleTimer);
      q.idleTimer = null;
    }
  },

  async handleButton(interaction) {
    const customId = interaction.customId;
    const guild = interaction.guild;
    const member = interaction.member;
    if (!guild || !member) return;

    const q = queues.get(guild.id);
    if (!q) {
      return interaction.reply({
        embeds: [KikiEmbed.warn('No Active Player 🎵', 'Abhi koi song nahi chal raha hai! `&play <song name>` use karein.')],
        ephemeral: true
      });
    }

    if (customId !== 'music_queue' && member.voice?.channelId !== q.voiceChannelId) {
      return interaction.reply({
        embeds: [KikiEmbed.error('Same VC Required 🔊', `Controls use karne ke liye aapko <#${q.voiceChannelId}> me hona hoga!`)],
        ephemeral: true
      });
    }

    if (customId === 'music_toggle') {
      const paused = this.togglePause(guild.id);
      return interaction.update({
        embeds: [buildNowPlayingEmbed(q)],
        components: [buildControlsRow(Boolean(paused), q.loop)]
      }).catch(async () => {
        await interaction.reply({ content: paused ? '⏸️ Music Paused!' : '▶️ Music Resumed!', ephemeral: true });
      });
    }

    if (customId === 'music_skip') {
      const skipped = this.skip(guild.id);
      return interaction.reply({
        embeds: [KikiEmbed.success('Song Skipped ⏭️', skipped ? `Skipped **${skipped.title}**` : 'Skipped track!')],
        ephemeral: true
      });
    }

    if (customId === 'music_stop') {
      this.destroyQueue(guild.id);
      return interaction.reply({
        embeds: [KikiEmbed.warn('Music Stopped ⏹️', 'Playback band kar diya aur VC chhod diya.')]
      });
    }

    if (customId === 'music_loop') {
      const nextMode = this.setLoop(guild.id);
      return interaction.update({
        embeds: [buildNowPlayingEmbed(q)],
        components: [buildControlsRow(q.paused, nextMode)]
      }).catch(async () => {
        await interaction.reply({ content: `🔁 Loop mode: **${nextMode.toUpperCase()}**`, ephemeral: true });
      });
    }

    if (customId === 'music_queue') {
      const lines = q.tracks.slice(0, 12).map((t, i) => `**${i + 1}.** [${t.title}](${t.url}) \`[${t.durationText}]\``);
      const desc =
        (q.current ? `🎶 **Now Playing:** [${q.current.title}](${q.current.url}) \`[${q.current.durationText}]\`\n\n` : '') +
        (lines.length ? lines.join('\n') : '*Queue khali hai!*');
      return interaction.reply({
        embeds: [KikiEmbed.build({ title: `📜 Music Queue (${q.tracks.length} upcoming)`, description: desc, color: config.COLORS.PRIMARY })],
        ephemeral: true
      });
    }
  },

  // Read-only serialized state for Web Dashboard
  getGuildPlayerState(guildId) {
    const q = queues.get(guildId);
    const mCfg = getGuildMusicConfig(guildId);
    if (!q) {
      return {
        active: false,
        enabled: mCfg.enabled,
        defaultVolume: mCfg.defaultVolume,
        djRoleId: mCfg.djRoleId,
        current: null,
        queue: [],
        paused: false,
        loop: 'off',
        volume: mCfg.defaultVolume,
        voiceChannelName: null
      };
    }
    return {
      active: Boolean(q.current || q.tracks.length > 0),
      enabled: mCfg.enabled,
      defaultVolume: mCfg.defaultVolume,
      djRoleId: mCfg.djRoleId,
      voiceChannelId: q.voiceChannelId,
      voiceChannelName: q.voiceChannelName,
      paused: q.paused,
      loop: q.loop,
      volume: q.volume,
      current: q.current ? {
        title: q.current.title,
        url: q.current.url,
        author: q.current.author,
        durationText: q.current.durationText,
        thumbnail: q.current.thumbnail,
        requestedByTag: q.current.requestedByTag
      } : null,
      queue: q.tracks.slice(0, 15).map(t => ({
        title: t.title,
        url: t.url,
        author: t.author,
        durationText: t.durationText,
        requestedByTag: t.requestedByTag
      }))
    };
  },

  buildNowPlayingEmbed,
  buildControlsRow
};

module.exports = MusicEngine;
