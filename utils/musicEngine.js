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
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType } = require('discord.js');
const chalk = require('chalk');
const KikiEmbed = require('./embed.js');
const KIKI = require('./kiki.js');
const config = require('../config.js');
const MusicSources = require('./musicSources.js');

const queues = new Map(); // guildId -> GuildQueue
const rejoinTimers = new Map(); // guildId -> timeout

function getGuildMusicConfig(guildId) {
  const cfg = KIKI.loadConfig();
  const gData = cfg.guilds?.[guildId] || {};
  const lockedChannelId = gData.music_247_channel_id ? String(gData.music_247_channel_id) : '';
  const stay247Enabled = Boolean(gData.music_247_enabled && lockedChannelId);
  return {
    enabled: gData.music_enabled !== undefined ? Boolean(gData.music_enabled) : true,
    defaultVolume: Math.max(5, Math.min(150, Number(gData.music_default_volume ?? 80))),
    djRoleId: gData.music_dj_role_id || '',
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
    footer: { text: `KIKI Music Engine • ${track.activeSource || 'HD Audio'} • VC: ${queue.voiceChannelName || 'Voice Channel'}` },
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

  async _playNext(queue) {
    if (queue.idleTimer) {
      clearTimeout(queue.idleTimer);
      queue.idleTimer = null;
    }

    const nextTrack = queue.tracks.shift();
    if (!nextTrack) {
      queue.current = null;
      queue.paused = false;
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

    let resolved;
    try {
      resolved = await MusicSources.openVerifiedAudioStream(nextTrack);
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

    nextTrack.activeSource = resolved.sourceName;
    queue.current = nextTrack;
    queue.paused = false;

    const resource = createAudioResource(resolved.stream, { inlineVolume: true });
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

    console.log(chalk.magenta(`  🎵 [KIKI MUSIC] Playing "${nextTrack.title}" via ${resolved.sourceName} in ${queue.guild.name} (#${queue.voiceChannelName})`));
    return nextTrack;
  },

  async play(guild, voiceChannel, textChannel, query, requestedBy = {}) {
    const mCfg = getGuildMusicConfig(guild.id);
    if (!mCfg.enabled) {
      throw new Error('Is server me Music System Dashboard se disabled hai.');
    }

    if (mCfg.stay247Enabled && mCfg.lockedChannelId) {
      if (!voiceChannel || voiceChannel.id !== mCfg.lockedChannelId) {
        throw new Error(`Main sirf <#${mCfg.lockedChannelId}> Voice Channel me 24/7 locked hoon — kisi aur VC me nahi ja sakta! Pehle <#${mCfg.lockedChannelId}> join karo.`);
      }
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

  destroyQueue(guildId, { forceLeave = false } = {}) {
    const mCfg = getGuildMusicConfig(guildId);
    const keep247 = !forceLeave && mCfg.stay247Enabled && Boolean(mCfg.lockedChannelId);
    const q = queues.get(guildId);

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
    try { q.player.stop(true); } catch {}

    if (keep247) {
      return true;
    }

    try { q.connection?.destroy(); } catch {}
    queues.delete(guildId);
    return true;
  },

  handleVoiceStateUpdate(oldState, newState) {
    const guild = oldState.guild || newState.guild;
    if (!guild) return;

    const mCfg = getGuildMusicConfig(guild.id);
    const botId = guild.members.me?.id || guild.client?.user?.id;

    // Enforce 24/7 VC Lock if bot itself is disconnected or moved to another VC
    if (mCfg.stay247Enabled && mCfg.lockedChannelId) {
      if (botId && (newState.id === botId || oldState.id === botId)) {
        if (newState.channelId !== mCfg.lockedChannelId) {
          this._schedule247Rejoin(guild, 1500);
        }
      }
      return; // Never auto-disconnect when listeners === 0 in 24/7 mode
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

    if (customId !== 'music_queue') {
      const access = checkVoiceAccess(guild, member);
      if (!access.ok) {
        return interaction.reply({
          embeds: [KikiEmbed.error('Voice Channel Required 🔊', access.message)],
          ephemeral: true
        });
      }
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
        stay247Enabled: mCfg.stay247Enabled,
        lockedChannelId: mCfg.lockedChannelId,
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
      stay247Enabled: mCfg.stay247Enabled,
      lockedChannelId: mCfg.lockedChannelId,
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

  getGuildMusicConfig,
  getLockedVoiceChannel,
  checkVoiceAccess,
  buildNowPlayingEmbed,
  buildControlsRow
};

module.exports = MusicEngine;
