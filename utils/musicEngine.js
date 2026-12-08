// KIKI Bot - High-Reliability Voice Music Engine
// Supports YouTube, YouTube Music, Spotify Playlists/Albums/Tracks, SoundCloud, JioSaavn HD, Audius & Direct Audio URLs,
// real-time progress tracking, seeking, previous/shuffle/autoplay, lyrics, 24/7 VC Lock, and Premium Web Player controls.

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
  StreamType,
  entersState,
  getVoiceConnection
} = require('@discordjs/voice');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits } = require('discord.js');
const chalk = require('chalk');
const KikiEmbed = require('./embed.js');
const KIKI = require('./kiki.js');
const config = require('../config.js');
const MusicSources = require('./musicSources.js');
const AutoLyrics = require('./autoLyrics.js');

const queues = new Map(); // guildId -> GuildQueue
const rejoinTimers = new Map(); // guildId -> timeout

function clampVolume(vol, fallback = 80, maxVol = 200) {
  const num = Number(vol);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(maxVol, Math.round(num)));
}

function getGuildMusicConfig(guildId) {
  const cfg = KIKI.loadConfig();
  const gData = cfg.guilds?.[guildId] || {};
  const lockedChannelId = gData.music_247_channel_id ? String(gData.music_247_channel_id) : '';
  const stay247Enabled = Boolean(gData.music_247_enabled && lockedChannelId);
  const maxVolume = Math.max(50, Math.min(200, Math.round(Number(gData.music_max_volume ?? 200) || 200)));
  const djRoles = [...new Set([
    ...(Array.isArray(gData.music_dj_roles) ? gData.music_dj_roles.map(String) : []),
    ...(gData.music_dj_role_id ? [String(gData.music_dj_role_id)] : [])
  ].filter(Boolean))];
  const djMode = gData.music_dj_mode !== undefined ? Boolean(gData.music_dj_mode) : djRoles.length > 0;
  const lyricsChannelId = gData.music_lyrics_channel_id ? String(gData.music_lyrics_channel_id) : '';
  return {
    enabled: gData.music_enabled !== undefined ? Boolean(gData.music_enabled) : true,
    maxVolume,
    defaultVolume: clampVolume(gData.music_default_volume ?? 80, 80, maxVolume),
    defaultLoop: ['off', 'track', 'queue'].includes(gData.music_default_loop) ? gData.music_default_loop : 'off',
    djMode,
    djRoles,
    djRoleId: djRoles[0] || '',
    requestRoleId: gData.music_request_role_id ? String(gData.music_request_role_id) : '',
    allowedChannels: Array.isArray(gData.music_allowed_channels) ? gData.music_allowed_channels.map(String).filter(Boolean) : [],
    autoplay: Boolean(gData.music_autoplay),
    lyricsEnabled: Boolean(gData.music_lyrics_enabled && lyricsChannelId),
    lyricsChannelId,
    lyricsSynced: gData.music_lyrics_synced !== undefined ? Boolean(gData.music_lyrics_synced) : true,
    stay247Enabled,
    lockedChannelId
  };
}

function getLockedVoiceChannel(guild) {
  if (!guild) return null;
  const mCfg = getGuildMusicConfig(guild.id);
  if (!mCfg.stay247Enabled || !mCfg.lockedChannelId) return null;
  const ch = guild.channels.cache.get(mCfg.lockedChannelId);
  if (!ch) return null;
  if (ch.type !== ChannelType.GuildVoice && ch.type !== ChannelType.GuildStageVoice) return null;
  return ch;
}

function isMemberAdminOrOwner(guild, member) {
  if (!guild || !member) return false;
  if (String(guild.ownerId) === String(member.id)) return true;
  if (KIKI.isSafe(guild, member.id)) return true;
  if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  return false;
}

function checkRequestPermission(guild, member) {
  if (!guild || !member) return { ok: false, message: 'Member not found.' };
  const mCfg = getGuildMusicConfig(guild.id);
  if (!mCfg.requestRoleId || isMemberAdminOrOwner(guild, member)) return { ok: true };
  if (member.roles?.cache?.has(mCfg.requestRoleId)) return { ok: true };
  return {
    ok: false,
    message: `Song request karne ke liye <@&${mCfg.requestRoleId}> role zaroori hai!`
  };
}

function checkMusicChannelAllowed(guild, channelId) {
  if (!guild || !channelId) return { ok: true };
  const mCfg = getGuildMusicConfig(guild.id);
  if (!mCfg.allowedChannels.length) return { ok: true };
  if (mCfg.allowedChannels.includes(String(channelId))) return { ok: true };
  return {
    ok: false,
    message: `🎵 Music commands sirf allowed channel(s) me use kar sakte hain: ${mCfg.allowedChannels.map(id => `<#${id}>`).join(', ')}`
  };
}

function checkDjPermission(guild, member) {
  if (!guild || !member) return { ok: false, message: 'Member not found.' };
  const mCfg = getGuildMusicConfig(guild.id);
  if (!mCfg.djMode) return { ok: true };
  if (isMemberAdminOrOwner(guild, member)) return { ok: true };
  if (mCfg.djRoles.some(rid => member.roles?.cache?.has(rid))) return { ok: true };
  const q = queues.get(guild.id);
  const vc = q?.voiceChannelId ? guild.channels.cache.get(q.voiceChannelId) : member.voice?.channel;
  const humans = vc ? vc.members.filter(m => !m.user?.bot).size : 0;
  if (humans <= 1) return { ok: true };
  const roleHint = mCfg.djRoles.length
    ? mCfg.djRoles.map(id => `<@&${id}>`).join(' / ')
    : 'DJ / Administrator';
  return {
    ok: false,
    message: `DJ Mode ON hai! Yeh control use karne ke liye ${roleHint} role zaroori hai.`
  };
}

function checkCommandContext(guild, channelId, member, { checkVc = true, requireVcEvenWhenIdle = false, checkDj = false, checkRequest = false } = {}) {
  if (!guild) return { ok: false, title: 'Error ❌', message: 'Server not found.' };
  const mCfg = getGuildMusicConfig(guild.id);
  if (!mCfg.enabled) {
    return { ok: false, title: 'Music Disabled 🔴', message: 'Is server me Music Commands disabled hain. Admin `&musicpanel` se ON kar sakte hain.' };
  }
  const chCheck = checkMusicChannelAllowed(guild, channelId);
  if (!chCheck.ok) {
    return { ok: false, title: 'Music Channel Restricted 💬', message: chCheck.message };
  }
  if (checkVc) {
    const vcCheck = checkVoiceAccess(guild, member, { requireVcEvenWhenIdle });
    if (!vcCheck.ok) {
      return { ok: false, title: 'Voice Channel Required 🔊', message: vcCheck.message };
    }
  }
  if (checkRequest) {
    const reqCheck = checkRequestPermission(guild, member);
    if (!reqCheck.ok) {
      return { ok: false, title: 'Permission Required 🎧', message: reqCheck.message };
    }
  }
  if (checkDj) {
    const djCheck = checkDjPermission(guild, member);
    if (!djCheck.ok) {
      return { ok: false, title: 'DJ Role Required 🎧', message: djCheck.message };
    }
  }
  return { ok: true, mCfg };
}

function checkVoiceAccess(guild, member, { requireVcEvenWhenIdle = false } = {}) {
  if (!guild) return { ok: false, message: 'Server not found.' };
  const mCfg = getGuildMusicConfig(guild.id);
  const memberVcId = member?.voice?.channelId || null;

  if (mCfg.stay247Enabled && mCfg.lockedChannelId) {
    if (memberVcId !== mCfg.lockedChannelId) {
      return {
        ok: false,
        lockedChannelId: mCfg.lockedChannelId,
        message:
          `🎙️ **Voice Channel Locked (24/7 Music Mode)!**\n` +
          `Main sirf <#${mCfg.lockedChannelId}> Voice Channel me baitha hoon aur kahin aur nahi ja sakta.\n` +
          `Music sunne ya command chalane ke liye **<#${mCfg.lockedChannelId}>** Voice Channel join karo!`
      };
    }
    return { ok: true, lockedChannelId: mCfg.lockedChannelId };
  }

  const q = queues.get(guild.id);
  if (q?.voiceChannelId && memberVcId !== q.voiceChannelId) {
    return {
      ok: false,
      lockedChannelId: q.voiceChannelId,
      message: `Controls ya music commands use karne ke liye <#${q.voiceChannelId}> Voice Channel me join karo!`
    };
  }
  if (requireVcEvenWhenIdle && !memberVcId) {
    return {
      ok: false,
      lockedChannelId: null,
      message: 'Gaana bajane ke liye pehle kisi **Voice Channel** me join karo!'
    };
  }
  return { ok: true, lockedChannelId: null };
}

function getPositionSeconds(queue) {
  if (!queue || !queue.current) return 0;
  let elapsedMs = Number(queue.seekOffsetMs || 0) + Number(queue.accumulatedPlayedMs || 0);
  if (!queue.paused && queue.startedAtMs > 0) {
    elapsedMs += Math.max(0, Date.now() - queue.startedAtMs);
  }
  const sec = Math.max(0, Math.floor(elapsedMs / 1000));
  const total = Number(queue.current.lengthSeconds || 0);
  return total > 0 ? Math.min(total, sec) : sec;
}

function buildProgressBar(posSec, totalSec, width = 14) {
  const posStr = MusicSources.formatTrackDuration(posSec);
  if (!totalSec || totalSec <= 0) {
    return `\`${posStr}\` \`🔘${'─'.repeat(width - 1)}\` \`Live\``;
  }
  const totalStr = MusicSources.formatTrackDuration(totalSec);
  const ratio = Math.max(0, Math.min(1, posSec / totalSec));
  const idx = Math.min(width - 1, Math.round(ratio * (width - 1)));
  const bar = '━'.repeat(idx) + '🔘' + '─'.repeat(Math.max(0, width - 1 - idx));
  return `\`${posStr}\` \`${bar}\` \`${totalStr}\``;
}

function buildControlsRows(queueOrPaused = false, loopArg = 'off') {
  const isQueueObj = queueOrPaused && typeof queueOrPaused === 'object';
  const paused = isQueueObj ? Boolean(queueOrPaused.paused) : Boolean(queueOrPaused);
  const loop = isQueueObj ? (queueOrPaused.loop || 'off') : (loopArg || 'off');
  const hasPrev = isQueueObj ? (queueOrPaused.history?.length || 0) > 0 : false;

  const loopLabel = loop === 'track' ? '🔁 Song' : loop === 'queue' ? '🔁 Queue' : '🔁 Off';

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('music_prev').setLabel('⏮️ Prev').setStyle(ButtonStyle.Secondary).setDisabled(!hasPrev),
    new ButtonBuilder().setCustomId('music_toggle').setLabel(paused ? '▶️ Resume' : '⏸️ Pause').setStyle(paused ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('music_skip').setLabel('⏭️ Skip').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('music_stop').setLabel('⏹️ Stop').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('music_shuffle').setLabel('🔀 Shuffle').setStyle(ButtonStyle.Secondary)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('music_loop').setLabel(loopLabel).setStyle(loop === 'off' ? ButtonStyle.Secondary : ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('music_voldown').setLabel('🔉 -10%').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('music_volup').setLabel('🔊 +10%').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('music_queue').setLabel('📜 Queue').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('music_lyrics').setLabel('🎤 Lyrics').setStyle(ButtonStyle.Secondary)
  );

  return [row1, row2];
}

function buildControlsRow(paused = false, loop = 'off') {
  return buildControlsRows(paused, loop)[0];
}

function buildNowPlayingEmbed(queue) {
  const track = queue?.current;
  if (!track) return KikiEmbed.info('KIKI Music 🎵', 'Abhi koi song play nahi ho raha hai.');

  const mCfg = getGuildMusicConfig(queue.guildId);
  const posSec = getPositionSeconds(queue);
  const progress = buildProgressBar(posSec, track.lengthSeconds || 0);
  const badges = [
    `🔊 **${queue.volume}%**`,
    `🔁 **${queue.loop.toUpperCase()}**`,
    queue.autoplay ? '✨ **Autoplay ON**' : null,
    mCfg.stay247Enabled ? '🔒 **24/7 VC**' : null
  ].filter(Boolean).join(' • ');

  const nextTrack = queue.tracks[0];

  return KikiEmbed.build({
    title: '🎵 Now Playing — KIKI Premium Music',
    description:
      `**[${track.title}](${track.url})**\n` +
      `by \`${track.author || 'Unknown Artist'}\`\n\n` +
      `${progress}\n\n` +
      `${badges}\n` +
      `• 🎧 **Requested By:** ${track.requestedByTag || 'Unknown'}\n` +
      `• 📜 **Up Next:** ${nextTrack ? `\`${nextTrack.title}\` (+${Math.max(0, queue.tracks.length - 1)} more)` : '`Queue empty`'}`,
    color: config.COLORS.PRIMARY || 0x9B59B6,
    thumbnail: track.thumbnail || config.EMBED.THUMBNAIL,
    footer: { text: `KIKI Music • ${track.activeSource || 'HD Audio'} • VC: ${queue.voiceChannelName || 'Voice Channel'}` },
    timestamp: true
  });
}

const MusicEngine = {
  getQueue(guildId) {
    return queues.get(guildId) || null;
  },

  async searchTrack(query, requestedBy = {}) {
    return MusicSources.searchTrackMetadata(query, requestedBy);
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
      history: [],
      lastPlayedTrack: null,
      lastPlaylistImport: null,
      current: null,
      currentResource: null,
      volume: mCfg.defaultVolume,
      loop: mCfg.defaultLoop,
      autoplay: mCfg.autoplay,
      paused: false,
      startedAtMs: 0,
      accumulatedPlayedMs: 0,
      seekOffsetMs: 0,
      suppressNextIdle: false,
      idleTimer: null
    };

    player.on(AudioPlayerStatus.Idle, async () => {
      if (queue.suppressNextIdle) {
        queue.suppressNextIdle = false;
        return;
      }
      const finished = queue.current;
      if (finished) {
        queue.lastPlayedTrack = finished;
        queue.history.push(finished);
        if (queue.history.length > 25) queue.history.shift();
        if (queue.loop === 'track') {
          queue.tracks.unshift(finished);
        } else if (queue.loop === 'queue') {
          queue.tracks.push(finished);
        }
      }
      queue.current = null;
      queue.currentResource = null;
      queue.startedAtMs = 0;
      queue.accumulatedPlayedMs = 0;
      queue.seekOffsetMs = 0;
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
      queue.currentResource = null;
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
          const mCfg = getGuildMusicConfig(queue.guildId);
          if (mCfg.stay247Enabled && mCfg.lockedChannelId) {
            this._schedule247Rejoin(queue.guild, 2000);
          } else {
            this.destroyQueue(queue.guildId, { forceLeave: true });
          }
        }
      });

      conn.on(VoiceConnectionStatus.Destroyed, () => {
        const cur = queues.get(queue.guildId);
        if (cur?.connection === conn) {
          cur.connection = null;
          const mCfg = getGuildMusicConfig(queue.guildId);
          if (!mCfg.stay247Enabled || !mCfg.lockedChannelId) {
            queues.delete(queue.guildId);
          }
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

  _schedule247Rejoin(guild, delayMs = 1500) {
    if (!guild) return;
    if (rejoinTimers.has(guild.id)) return;
    const t = setTimeout(async () => {
      rejoinTimers.delete(guild.id);
      await this.join247Channel(guild).catch(() => {});
    }, delayMs);
    if (typeof t.unref === 'function') t.unref();
    rejoinTimers.set(guild.id, t);
  },

  async join247Channel(guild, explicitChannel = null) {
    if (!guild) return { joined: false, reason: 'Guild not found' };
    const mCfg = getGuildMusicConfig(guild.id);
    const vc = explicitChannel || getLockedVoiceChannel(guild);
    if (!vc) return { joined: false, reason: '24/7 Voice Channel not configured or missing' };

    let queue = queues.get(guild.id);
    if (!queue) {
      queue = this._createGuildQueue(guild, vc, null);
    }
    if (queue.idleTimer) {
      clearTimeout(queue.idleTimer);
      queue.idleTimer = null;
    }
    await this._ensureConnection(queue, vc);
    return { joined: true, channel: vc, lockedChannelId: mCfg.lockedChannelId || vc.id };
  },

  async init247(client) {
    if (!client?.guilds?.cache) return;
    let joinedCount = 0;
    for (const guild of client.guilds.cache.values()) {
      const mCfg = getGuildMusicConfig(guild.id);
      if (mCfg.stay247Enabled && mCfg.lockedChannelId) {
        const res = await this.join247Channel(guild).catch(() => ({ joined: false }));
        if (res.joined) joinedCount++;
      }
    }
    if (joinedCount > 0) {
      console.log(chalk.magenta(`  🎧 [MUSIC 24/7] Auto-joined ${joinedCount} locked 24/7 Voice Channel(s).`));
    }
  },

  async _playTrackNow(queue, track, seekSec = 0, { announce = true } = {}) {
    const resolved = await MusicSources.openVerifiedAudioStream(track, seekSec);
    track.activeSource = resolved.sourceName;
    queue.current = track;
    queue.lastPlayedTrack = track;
    queue.paused = false;
    queue.seekOffsetMs = Math.max(0, Math.floor(Number(seekSec) || 0)) * 1000;
    queue.accumulatedPlayedMs = 0;
    queue.startedAtMs = Date.now();

    const resource = createAudioResource(resolved.stream, {
      inputType: resolved.isRawPcm ? StreamType.Raw : undefined,
      inlineVolume: true
    });
    if (resource.volume) {
      resource.volume.setVolume(Math.max(0, Math.min(2, queue.volume / 100)));
    }
    queue.currentResource = resource;
    queue.player.play(resource);

    if (announce) {
      AutoLyrics.onTrackStart(queue.guild, track, () => getPositionSeconds(queue)).catch(() => {});
    }

    if (announce && queue.textChannel?.send) {
      queue.textChannel.send({
        embeds: [buildNowPlayingEmbed(queue)],
        components: buildControlsRows(queue)
      }).catch(() => {});
    }

    console.log(chalk.magenta(`  🎵 [KIKI MUSIC] Playing "${track.title}" via ${resolved.sourceName} in ${queue.guild.name} (#${queue.voiceChannelName})`));
    return track;
  },

  async _playNext(queue) {
    if (queue.idleTimer) {
      clearTimeout(queue.idleTimer);
      queue.idleTimer = null;
    }

    let nextTrack = queue.tracks.shift();

    // Autoplay: pick a related track when queue finishes
    if (!nextTrack && queue.autoplay && queue.lastPlayedTrack) {
      const recentUrls = [
        queue.lastPlayedTrack.url,
        ...queue.history.slice(-10).map(t => t.url)
      ];
      nextTrack = await MusicSources.findAutoplayTrack(queue.lastPlayedTrack, recentUrls).catch(() => null);
    }

    if (!nextTrack) {
      queue.current = null;
      queue.paused = false;
      queue.startedAtMs = 0;
      queue.accumulatedPlayedMs = 0;
      queue.seekOffsetMs = 0;
      const mCfg = getGuildMusicConfig(queue.guildId);
      if (mCfg.stay247Enabled && mCfg.lockedChannelId === queue.voiceChannelId) {
        return null; // Stay connected 24/7 in locked VC!
      }
      queue.idleTimer = setTimeout(() => {
        const q = queues.get(queue.guildId);
        if (q && !q.current && q.tracks.length === 0) {
          this.destroyQueue(queue.guildId, { forceLeave: true });
        }
      }, 3 * 60 * 1000);
      return null;
    }

    try {
      return await this._playTrackNow(queue, nextTrack, 0, { announce: true });
    } catch (err) {
      queue.current = null;
      queue.currentResource = null;
      if (queue.tracks.length > 0) {
        if (queue.textChannel?.send) {
          queue.textChannel.send({
            embeds: [KikiEmbed.warn('Track Unavailable ⚠️', `**${nextTrack.title}** play nahi ho paya — agla song try kar rahe hain...`)]
          }).catch(() => {});
        }
        return this._playNext(queue);
      }
      throw err;
    }
  },

  async play(guild, voiceChannel, textChannel, query, requestedBy = {}, { playNext = false } = {}) {
    const mCfg = getGuildMusicConfig(guild.id);
    if (!mCfg.enabled) {
      throw new Error('Is server me Music System Dashboard se disabled hai.');
    }

    if (mCfg.stay247Enabled && mCfg.lockedChannelId) {
      if (!voiceChannel || voiceChannel.id !== mCfg.lockedChannelId) {
        throw new Error(`Main sirf <#${mCfg.lockedChannelId}> Voice Channel me 24/7 locked hoon — kisi aur VC me nahi ja sakta! Pehle <#${mCfg.lockedChannelId}> join karo.`);
      }
    }

    let importedTracks = [];
    let playlistInfo = null;

    if (MusicSources.isSpotifyUrl(query)) {
      const sp = await MusicSources.resolveSpotifyCollectionOrTrack(query, requestedBy);
      importedTracks = sp.tracks;
      if (sp.kind === 'playlist' || sp.kind === 'album') {
        playlistInfo = { ...sp.collection, kind: sp.kind, importedAt: Date.now() };
      }
    } else {
      const track = await this.searchTrack(query, requestedBy);
      importedTracks = [track];
    }

    if (!importedTracks.length) {
      throw new Error('Koi playable track nahi mila!');
    }

    let queue = queues.get(guild.id);
    if (!queue) {
      queue = this._createGuildQueue(guild, voiceChannel, textChannel);
    } else if (textChannel) {
      queue.textChannel = textChannel;
    }
    if (playlistInfo) {
      queue.lastPlaylistImport = playlistInfo;
    }

    await this._ensureConnection(queue, voiceChannel);

    const wasIdle = !queue.current && queue.player.state.status === AudioPlayerStatus.Idle;
    if (playNext) {
      queue.tracks.unshift(...importedTracks);
    } else {
      queue.tracks.push(...importedTracks);
    }

    if (wasIdle) {
      const started = await this._playNext(queue);
      return {
        status: playlistInfo ? 'playlist' : 'playing',
        track: started || importedTracks[0],
        tracksAdded: importedTracks.length,
        playlistInfo,
        queue
      };
    }

    return {
      status: playlistInfo ? 'playlist' : 'queued',
      track: importedTracks[0],
      tracksAdded: importedTracks.length,
      playlistInfo,
      queue,
      position: playNext ? 1 : queue.tracks.length
    };
  },

  pause(guildId) {
    const q = queues.get(guildId);
    if (!q || !q.current || q.paused) return false;
    if (q.startedAtMs > 0) {
      q.accumulatedPlayedMs += Math.max(0, Date.now() - q.startedAtMs);
      q.startedAtMs = 0;
    }
    q.player.pause();
    q.paused = true;
    AutoLyrics.pauseSync(guildId).catch(() => {});
    return true;
  },

  resume(guildId) {
    const q = queues.get(guildId);
    if (!q || !q.current || !q.paused) return false;
    q.startedAtMs = Date.now();
    q.player.unpause();
    q.paused = false;
    AutoLyrics.resumeSync(guildId).catch(() => {});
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
    q.suppressNextIdle = false;
    q.player.stop(true);
    return skipped;
  },

  async previous(guildId) {
    const q = queues.get(guildId);
    if (!q || !q.history.length) return null;
    const prevTrack = q.history.pop();
    if (q.current) {
      q.tracks.unshift(q.current);
    }
    q.suppressNextIdle = true;
    try { q.player.stop(true); } catch {}
    await this._playTrackNow(q, prevTrack, 0, { announce: true });
    return prevTrack;
  },

  async seek(guildId, seconds) {
    const q = queues.get(guildId);
    if (!q || !q.current) return null;
    const total = Number(q.current.lengthSeconds || 0);
    let targetSec = Math.max(0, Math.floor(Number(seconds) || 0));
    if (total > 1) targetSec = Math.min(total - 1, targetSec);
    q.suppressNextIdle = true;
    try { q.player.stop(true); } catch {}
    await this._playTrackNow(q, q.current, targetSec, { announce: false });
    AutoLyrics.onSeek(guildId).catch(() => {});
    return targetSec;
  },

  async seekRelative(guildId, deltaSeconds) {
    const q = queues.get(guildId);
    if (!q || !q.current) return null;
    const cur = getPositionSeconds(q);
    return this.seek(guildId, Math.max(0, cur + Number(deltaSeconds || 0)));
  },

  shuffle(guildId) {
    const q = queues.get(guildId);
    if (!q || q.tracks.length < 2) return q ? q.tracks.length : 0;
    for (let i = q.tracks.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [q.tracks[i], q.tracks[j]] = [q.tracks[j], q.tracks[i]];
    }
    return q.tracks.length;
  },

  removeTrack(guildId, index) {
    const q = queues.get(guildId);
    const idx = Number(index);
    if (!q || !Number.isInteger(idx) || idx < 0 || idx >= q.tracks.length) return null;
    const [removed] = q.tracks.splice(idx, 1);
    return removed || null;
  },

  clearQueue(guildId) {
    const q = queues.get(guildId);
    if (!q) return 0;
    const count = q.tracks.length;
    q.tracks = [];
    return count;
  },

  moveTrack(guildId, fromIndex, toIndex) {
    const q = queues.get(guildId);
    const from = Number(fromIndex);
    const to = Number(toIndex);
    if (!q || !Number.isInteger(from) || !Number.isInteger(to)) return false;
    if (from < 0 || from >= q.tracks.length || to < 0 || to >= q.tracks.length) return false;
    if (from === to) return true;
    const [item] = q.tracks.splice(from, 1);
    q.tracks.splice(to, 0, item);
    return true;
  },

  promoteTrack(guildId, index) {
    return this.moveTrack(guildId, index, 0);
  },

  setVolume(guildId, vol) {
    const q = queues.get(guildId);
    const mCfg = getGuildMusicConfig(guildId);
    const clean = clampVolume(vol, 80, mCfg.maxVolume);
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

  setAutoplay(guildId, enabled = null) {
    const cfg = KIKI.loadConfig();
    if (!cfg.guilds) cfg.guilds = {};
    if (!cfg.guilds[guildId]) cfg.guilds[guildId] = {};
    const next = typeof enabled === 'boolean' ? enabled : !Boolean(cfg.guilds[guildId].music_autoplay);
    cfg.guilds[guildId].music_autoplay = next;
    KIKI.saveConfig(cfg);
    const q = queues.get(guildId);
    if (q) q.autoplay = next;
    return next;
  },

  async getLyrics(guildId) {
    const q = queues.get(guildId);
    if (!q || !q.current) return { found: false, error: 'Abhi koi song play nahi ho raha hai.' };
    return MusicSources.fetchLyrics(q.current.title, q.current.author);
  },

  destroyQueue(guildId, { forceLeave = false } = {}) {
    const mCfg = getGuildMusicConfig(guildId);
    const keep247 = !forceLeave && mCfg.stay247Enabled && Boolean(mCfg.lockedChannelId);
    const q = queues.get(guildId);
    AutoLyrics.cleanupMessages(guildId).catch(() => {});

    if (!q) {
      if (!keep247) {
        const orphan = getVoiceConnection(guildId);
        if (orphan) try { orphan.destroy(); } catch {}
      }
      return false;
    }
    if (q.idleTimer) {
      clearTimeout(q.idleTimer);
      q.idleTimer = null;
    }
    q.tracks = [];
    q.current = null;
    q.currentResource = null;
    q.paused = false;
    q.startedAtMs = 0;
    q.accumulatedPlayedMs = 0;
    q.seekOffsetMs = 0;
    q.suppressNextIdle = true;
    try { q.player.stop(true); } catch {}

    if (keep247) {
      return true;
    }

    try { q.connection?.destroy(); } catch {}
    queues.delete(guildId);
    return true;
  },

  disconnect(guildId, { disable247 = false } = {}) {
    const mCfg = getGuildMusicConfig(guildId);
    if (mCfg.stay247Enabled && mCfg.lockedChannelId && !disable247) {
      return { disconnected: false, lockedChannelId: mCfg.lockedChannelId };
    }
    if (disable247) {
      const cfg = KIKI.loadConfig();
      if (cfg.guilds?.[guildId]) {
        cfg.guilds[guildId].music_247_enabled = false;
        KIKI.saveConfig(cfg);
      }
    }
    this.destroyQueue(guildId, { forceLeave: true });
    return { disconnected: true };
  },

  handleVoiceStateUpdate(oldState, newState) {
    const guild = oldState.guild || newState.guild;
    if (!guild) return;

    const mCfg = getGuildMusicConfig(guild.id);
    const botId = guild.members.me?.id || guild.client?.user?.id;

    if (mCfg.stay247Enabled && mCfg.lockedChannelId) {
      if (botId && (newState.id === botId || oldState.id === botId)) {
        if (newState.channelId !== mCfg.lockedChannelId) {
          this._schedule247Rejoin(guild, 1500);
        }
      }
      return;
    }

    const q = queues.get(guild.id);
    if (!q || !q.voiceChannelId) return;

    const vc = guild.channels.cache.get(q.voiceChannelId);
    if (!vc) {
      this.destroyQueue(guild.id, { forceLeave: true });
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
            this.destroyQueue(guild.id, { forceLeave: true });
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
    if (!q || (!q.current && q.tracks.length === 0 && customId !== 'music_queue')) {
      const mCfg = getGuildMusicConfig(guild.id);
      const hint = mCfg.stay247Enabled && mCfg.lockedChannelId
        ? `Abhi koi song nahi chal raha! <#${mCfg.lockedChannelId}> me join karke \`&play <song name>\` chalayein.`
        : 'Abhi koi song nahi chal raha hai! `&play <song name>` use karein.';
      return interaction.reply({
        embeds: [KikiEmbed.warn('No Active Player 🎵', hint)],
        ephemeral: true
      });
    }

    if (customId !== 'music_queue' && customId !== 'music_lyrics') {
      const access = checkVoiceAccess(guild, member);
      if (!access.ok) {
        return interaction.reply({
          embeds: [KikiEmbed.error('Voice Channel Required 🔊', access.message)],
          ephemeral: true
        });
      }
      const djPerm = checkDjPermission(guild, member);
      if (!djPerm.ok) {
        return interaction.reply({
          embeds: [KikiEmbed.error('DJ Role Required 🎧', djPerm.message)],
          ephemeral: true
        });
      }
    }

    if (customId === 'music_toggle') {
      const paused = this.togglePause(guild.id);
      return interaction.update({
        embeds: [buildNowPlayingEmbed(q)],
        components: buildControlsRows(q)
      }).catch(async () => {
        await interaction.reply({ content: paused ? '⏸️ Music Paused!' : '▶️ Music Resumed!', ephemeral: true });
      });
    }

    if (customId === 'music_prev') {
      const prev = await this.previous(guild.id).catch(() => null);
      if (!prev) {
        return interaction.reply({ embeds: [KikiEmbed.warn('No Previous Song', 'History me koi pichhla song nahi hai.')], ephemeral: true });
      }
      return interaction.reply({
        embeds: [KikiEmbed.success('Playing Previous ⏮️', `**[${prev.title}](${prev.url})**`)],
        ephemeral: true
      });
    }

    if (customId === 'music_skip') {
      const skipped = this.skip(guild.id);
      return interaction.reply({
        embeds: [KikiEmbed.success('Song Skipped ⏭️', skipped ? `Skipped **${skipped.title}**` : 'Skipped track!')],
        ephemeral: true
      });
    }

    if (customId === 'music_shuffle') {
      const count = this.shuffle(guild.id);
      return interaction.reply({
        embeds: [KikiEmbed.success('Queue Shuffled 🔀', `${count} upcoming song(s) shuffle ho gaye!`)],
        ephemeral: true
      });
    }

    if (customId === 'music_voldown' || customId === 'music_volup') {
      const delta = customId === 'music_volup' ? 10 : -10;
      const newVol = this.setVolume(guild.id, (q.volume ?? 80) + delta);
      return interaction.update({
        embeds: [buildNowPlayingEmbed(q)],
        components: buildControlsRows(q)
      }).catch(async () => {
        await interaction.reply({ content: `🔊 Volume: **${newVol}%**`, ephemeral: true });
      });
    }

    if (customId === 'music_seekback' || customId === 'music_seekfwd') {
      const delta = customId === 'music_seekfwd' ? 15 : -15;
      const jumped = await this.seekRelative(guild.id, delta).catch(() => null);
      if (jumped === null) {
        return interaction.reply({ embeds: [KikiEmbed.warn('Seek Unavailable', 'Abhi koi song play nahi ho raha.')], ephemeral: true });
      }
      return interaction.reply({
        embeds: [KikiEmbed.success(delta > 0 ? 'Seek Forward ⏩' : 'Seek Backward ⏪', `Jumped to **${MusicSources.formatTrackDuration(jumped)}**`)],
        ephemeral: true
      });
    }

    if (customId === 'music_stop') {
      const mCfg = getGuildMusicConfig(guild.id);
      this.destroyQueue(guild.id);
      const msg = mCfg.stay247Enabled && mCfg.lockedChannelId
        ? `Music band kar diya aur queue clear ho gayi! *(24/7 Lock ON hai, KIKI <#${mCfg.lockedChannelId}> me hi rahega.)*`
        : 'Playback band kar diya aur VC chhod diya.';
      return interaction.reply({
        embeds: [KikiEmbed.warn('Music Stopped ⏹️', msg)]
      });
    }

    if (customId === 'music_loop') {
      const nextMode = this.setLoop(guild.id);
      return interaction.update({
        embeds: [buildNowPlayingEmbed(q)],
        components: buildControlsRows(q)
      }).catch(async () => {
        await interaction.reply({ content: `🔁 Loop mode: **${nextMode.toUpperCase()}**`, ephemeral: true });
      });
    }

    if (customId === 'music_queue') {
      const lines = q.tracks.slice(0, 12).map((t, i) => `**${i + 1}.** [${t.title}](${t.url}) \`[${t.durationText}]\` — *${t.requestedByTag || 'Member'}*`);
      const desc =
        (q.current ? `🎶 **Now Playing:** [${q.current.title}](${q.current.url}) \`[${q.current.durationText}]\`\n\n` : '') +
        (lines.length ? lines.join('\n') : '*Queue khali hai!*');
      return interaction.reply({
        embeds: [KikiEmbed.build({ title: `📜 Music Queue (${q.tracks.length} upcoming)`, description: desc, color: config.COLORS.PRIMARY })],
        ephemeral: true
      });
    }

    if (customId === 'music_lyrics') {
      await interaction.deferReply({ ephemeral: true }).catch(() => {});
      const lyr = await this.getLyrics(guild.id);
      if (!lyr.found) {
        return interaction.editReply({ embeds: [KikiEmbed.warn('Lyrics Unavailable 🎤', lyr.error || 'Lyrics nahi mile.')] }).catch(() => {});
      }
      return interaction.editReply({
        embeds: [KikiEmbed.build({
          title: `🎤 Lyrics — ${lyr.title}`,
          description: `${lyr.artist ? `*${lyr.artist}*\n\n` : ''}${lyr.lyrics.slice(0, 3800)}`,
          color: config.COLORS.PRIMARY,
          footer: { text: `Source: ${lyr.source}` }
        })]
      }).catch(() => {});
    }
  },

  // Read-only serialized state for Web Dashboard & /music player
  getGuildPlayerState(guildId) {
    const q = queues.get(guildId);
    const mCfg = getGuildMusicConfig(guildId);
    const baseCfg = {
      enabled: mCfg.enabled,
      stay247Enabled: mCfg.stay247Enabled,
      lockedChannelId: mCfg.lockedChannelId,
      autoplay: mCfg.autoplay,
      defaultVolume: mCfg.defaultVolume,
      maxVolume: mCfg.maxVolume,
      defaultLoop: mCfg.defaultLoop,
      djMode: mCfg.djMode,
      djRoles: mCfg.djRoles,
      djRoleId: mCfg.djRoleId,
      requestRoleId: mCfg.requestRoleId,
      allowedChannels: mCfg.allowedChannels,
      lyricsEnabled: mCfg.lyricsEnabled,
      lyricsChannelId: mCfg.lyricsChannelId,
      lyricsSynced: mCfg.lyricsSynced
    };
    if (!q) {
      return {
        active: false,
        ...baseCfg,
        positionSec: 0,
        durationSec: 0,
        historyCount: 0,
        lastPlaylistImport: null,
        current: null,
        queue: [],
        paused: false,
        loop: mCfg.defaultLoop,
        volume: mCfg.defaultVolume,
        voiceChannelName: null
      };
    }
    const posSec = getPositionSeconds(q);
    return {
      active: Boolean(q.current || q.tracks.length > 0),
      ...baseCfg,
      voiceChannelId: q.voiceChannelId,
      voiceChannelName: q.voiceChannelName,
      paused: q.paused,
      loop: q.loop,
      volume: q.volume,
      positionSec: posSec,
      durationSec: Number(q.current?.lengthSeconds || 0),
      historyCount: q.history?.length || 0,
      lastPlaylistImport: q.lastPlaylistImport || null,
      current: q.current ? {
        title: q.current.title,
        url: q.current.url,
        author: q.current.author,
        lengthSeconds: Number(q.current.lengthSeconds || 0),
        durationText: q.current.durationText,
        thumbnail: q.current.thumbnail,
        activeSource: q.current.activeSource || q.current.sourceHint || 'HD',
        requestedByTag: q.current.requestedByTag
      } : null,
      queue: q.tracks.slice(0, 50).map(t => ({
        title: t.title,
        url: t.url,
        author: t.author,
        lengthSeconds: Number(t.lengthSeconds || 0),
        durationText: t.durationText,
        thumbnail: t.thumbnail || null,
        sourceHint: t.sourceHint || 'audio',
        requestedByTag: t.requestedByTag || 'Member'
      }))
    };
  },

  getGuildMusicConfig,
  getLockedVoiceChannel,
  checkMusicChannelAllowed,
  checkCommandContext,
  checkVoiceAccess,
  checkDjPermission,
  checkRequestPermission,
  getPositionSeconds,
  buildNowPlayingEmbed,
  buildControlsRow,
  buildControlsRows
};

module.exports = MusicEngine;
