// KIKI Bot - Automatic & Live Synced Lyrics Channel Engine
// Posts lyrics automatically to the configured per-guild Lyrics Channel,
// prevents duplicates, splits long lyrics cleanly across embeds, deletes/replaces old lyrics on song change,
// and synchronizes timestamped lines with playback, pause, resume, and seek.

const KikiEmbed = require('./embed.js');
const KIKI = require('./kiki.js');
const config = require('../config.js');
const MusicSources = require('./musicSources.js');

const guildLyricsState = new Map(); // guildId -> { trackKey, messages, channelId, syncedLines, lastLineIdx, timer, paused, getPosFn, title, artist, source, thumbnail }

function splitLyricsIntoChunks(text, maxChars = 3400) {
  const lines = String(text || '').split(/\r?\n/);
  const chunks = [];
  let buf = '';
  for (const line of lines) {
    const addition = (buf ? '\n' : '') + line;
    if ((buf.length + addition.length) > maxChars) {
      if (buf) chunks.push(buf);
      if (line.length > maxChars) {
        for (let i = 0; i < line.length; i += maxChars) {
          chunks.push(line.slice(i, i + maxChars));
        }
        buf = '';
      } else {
        buf = line;
      }
    } else {
      buf += addition;
    }
  }
  if (buf) chunks.push(buf);
  return chunks.length ? chunks : ['Lyrics not available for this song.'];
}

function findActiveLineIndex(syncedLines, posSec) {
  if (!Array.isArray(syncedLines) || syncedLines.length === 0) return -1;
  let active = 0;
  for (let i = 0; i < syncedLines.length; i++) {
    if (syncedLines[i].timeSec <= posSec + 0.5) active = i;
    else break;
  }
  return active;
}

function buildSyncedEmbed(state, posSec) {
  const idx = findActiveLineIndex(state.syncedLines, posSec);
  const start = Math.max(0, idx - 3);
  const end = Math.min(state.syncedLines.length, start + 11);

  const windowLines = [];
  for (let i = start; i < end; i++) {
    const line = state.syncedLines[i];
    const ts = MusicSources.formatTrackDuration(Math.floor(line.timeSec));
    if (i === idx) {
      windowLines.push(`**▶ \`[${ts}]\` ${line.text}**`);
    } else {
      windowLines.push(`\`[${ts}]\` ${line.text}`);
    }
  }

  const posText = MusicSources.formatTrackDuration(Math.floor(posSec));
  return KikiEmbed.build({
    title: `🎤 Live Synced Lyrics — ${state.title}`,
    description:
      `*by ${state.artist}* • ${state.paused ? '⏸️ **Paused**' : `▶️ **Live (${posText})**`}\n\n` +
      (windowLines.join('\n') || '*Waiting for vocals...*'),
    thumbnail: state.thumbnail || config.EMBED.THUMBNAIL,
    color: config.COLORS.PRIMARY || 0x9B59B6,
    footer: { text: `Auto Lyrics • Source: ${state.source} • KIKI Music` },
    timestamp: true
  });
}

function getGuildLyricsConfig(guildId) {
  const cfg = KIKI.loadConfig();
  const gData = cfg.guilds?.[guildId] || {};
  return {
    enabled: Boolean(gData.music_lyrics_enabled && gData.music_lyrics_channel_id),
    channelId: gData.music_lyrics_channel_id ? String(gData.music_lyrics_channel_id) : '',
    synced: gData.music_lyrics_synced !== undefined ? Boolean(gData.music_lyrics_synced) : true
  };
}

const AutoLyrics = {
  splitLyricsIntoChunks,
  findActiveLineIndex,
  getGuildLyricsConfig,

  stopTimer(guildId) {
    const st = guildLyricsState.get(guildId);
    if (st?.timer) {
      clearInterval(st.timer);
      st.timer = null;
    }
  },

  async cleanupMessages(guildId) {
    this.stopTimer(guildId);
    const st = guildLyricsState.get(guildId);
    if (!st) return;
    const msgs = Array.isArray(st.messages) ? [...st.messages] : [];
    guildLyricsState.delete(guildId);
    for (const msg of msgs) {
      await msg?.delete?.().catch(() => {});
    }
  },

  _startSyncInterval(guildId) {
    this.stopTimer(guildId);
    const st = guildLyricsState.get(guildId);
    if (!st || !st.syncedLines?.length || st.paused) return;

    st.timer = setInterval(async () => {
      const cur = guildLyricsState.get(guildId);
      if (!cur || cur.paused || !cur.messages?.[0] || typeof cur.getPosFn !== 'function') {
        this.stopTimer(guildId);
        return;
      }
      const posSec = cur.getPosFn();
      const idx = findActiveLineIndex(cur.syncedLines, posSec);
      if (idx === cur.lastLineIdx) return;
      cur.lastLineIdx = idx;
      await cur.messages[0].edit({ embeds: [buildSyncedEmbed(cur, posSec)] }).catch(() => {});
    }, 3500);
    if (typeof st.timer.unref === 'function') st.timer.unref();
  },

  async onTrackStart(guild, track, getPosFn, { force = false } = {}) {
    if (!guild || !track) return { posted: false, reason: 'Missing guild or track' };
    const lCfg = getGuildLyricsConfig(guild.id);
    if (!lCfg.enabled || !lCfg.channelId) {
      return { posted: false, reason: 'Auto lyrics disabled or channel not configured' };
    }

    const trackKey = `${String(track.title || '').toLowerCase()}::${String(track.url || '').toLowerCase()}`;
    const existing = guildLyricsState.get(guild.id);
    if (!force && existing && existing.trackKey === trackKey && existing.channelId === lCfg.channelId && existing.messages?.length > 0) {
      return { posted: false, duplicate: true, reason: 'Lyrics already posted for this track' };
    }

    const channel = guild.channels.cache.get(lCfg.channelId) || await guild.channels.fetch(lCfg.channelId).catch(() => null);
    if (!channel || !channel.isTextBased?.()) {
      return { posted: false, reason: 'Configured lyrics channel not found or not text-based' };
    }

    await this.cleanupMessages(guild.id);

    const lyr = await MusicSources.fetchLyrics(track.title, track.author).catch(() => null);
    const sentMessages = [];

    if (!lyr?.found) {
      const msg = await channel.send({
        embeds: [KikiEmbed.build({
          title: `🎤 ${track.title}`,
          description: `*by ${track.author || 'Unknown Artist'}*\n\nLyrics not available for this song.`,
          thumbnail: track.thumbnail || config.EMBED.THUMBNAIL,
          color: config.COLORS.PRIMARY || 0x9B59B6,
          footer: { text: 'Auto Lyrics • KIKI Music' }
        })]
      }).catch(() => null);
      if (msg) sentMessages.push(msg);
      guildLyricsState.set(guild.id, {
        trackKey,
        channelId: channel.id,
        messages: sentMessages,
        syncedLines: [],
        lastLineIdx: -1,
        timer: null,
        paused: false,
        getPosFn
      });
      return { posted: sentMessages.length > 0, found: false };
    }

    // Live Synced Lyrics mode
    if (lCfg.synced && Array.isArray(lyr.syncedLines) && lyr.syncedLines.length > 0) {
      const posSec = typeof getPosFn === 'function' ? getPosFn() : 0;
      const state = {
        trackKey,
        channelId: channel.id,
        messages: [],
        syncedLines: lyr.syncedLines,
        lastLineIdx: findActiveLineIndex(lyr.syncedLines, posSec),
        timer: null,
        paused: false,
        getPosFn,
        title: lyr.title || track.title,
        artist: lyr.artist || track.author || 'Unknown Artist',
        source: lyr.source || 'LRCLIB',
        thumbnail: track.thumbnail || null
      };
      const msg = await channel.send({ embeds: [buildSyncedEmbed(state, posSec)] }).catch(() => null);
      if (msg) {
        state.messages.push(msg);
        guildLyricsState.set(guild.id, state);
        this._startSyncInterval(guild.id);
      }
      return { posted: Boolean(msg), found: true, synced: true };
    }

    // Plain complete lyrics split cleanly across embeds
    const chunks = splitLyricsIntoChunks(lyr.lyrics, 3400);
    for (let i = 0; i < chunks.length; i++) {
      const partLabel = chunks.length > 1 ? ` (Part ${i + 1}/${chunks.length})` : '';
      const msg = await channel.send({
        embeds: [KikiEmbed.build({
          title: `🎤 ${lyr.title || track.title}${partLabel}`,
          description: (i === 0 ? `*by ${lyr.artist || track.author || 'Unknown Artist'}*\n\n` : '') + chunks[i],
          thumbnail: i === 0 ? (track.thumbnail || config.EMBED.THUMBNAIL) : undefined,
          color: config.COLORS.PRIMARY || 0x9B59B6,
          footer: { text: `Auto Lyrics • Source: ${lyr.source || 'Permitted API'} • KIKI Music` }
        })]
      }).catch(() => null);
      if (msg) sentMessages.push(msg);
    }

    guildLyricsState.set(guild.id, {
      trackKey,
      channelId: channel.id,
      messages: sentMessages,
      syncedLines: [],
      lastLineIdx: -1,
      timer: null,
      paused: false,
      getPosFn
    });
    return { posted: sentMessages.length > 0, found: true, synced: false, parts: sentMessages.length };
  },

  async pauseSync(guildId) {
    const st = guildLyricsState.get(guildId);
    if (!st) return;
    st.paused = true;
    this.stopTimer(guildId);
    if (st.syncedLines?.length && st.messages?.[0] && typeof st.getPosFn === 'function') {
      await st.messages[0].edit({ embeds: [buildSyncedEmbed(st, st.getPosFn())] }).catch(() => {});
    }
  },

  async resumeSync(guildId) {
    const st = guildLyricsState.get(guildId);
    if (!st) return;
    st.paused = false;
    if (st.syncedLines?.length && st.messages?.[0] && typeof st.getPosFn === 'function') {
      const posSec = st.getPosFn();
      st.lastLineIdx = findActiveLineIndex(st.syncedLines, posSec);
      await st.messages[0].edit({ embeds: [buildSyncedEmbed(st, posSec)] }).catch(() => {});
      this._startSyncInterval(guildId);
    }
  },

  async onSeek(guildId) {
    const st = guildLyricsState.get(guildId);
    if (!st || !st.syncedLines?.length || !st.messages?.[0] || typeof st.getPosFn !== 'function') return;
    const posSec = st.getPosFn();
    st.lastLineIdx = findActiveLineIndex(st.syncedLines, posSec);
    await st.messages[0].edit({ embeds: [buildSyncedEmbed(st, posSec)] }).catch(() => {});
  }
};

module.exports = AutoLyrics;
