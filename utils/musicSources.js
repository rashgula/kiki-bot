// KIKI Bot - Multi-Source Resilient Music Metadata & Audio Stream Resolver
// Fixes @distube/ytdl-core player-version / header-overflow failures on cloud hosts
// and provides automatic fallback to JioSaavn (320kbps AAC), SoundCloud, and Audius.

const http = require('http');
const https = require('https');
const { spawn } = require('child_process');
const { Readable, PassThrough } = require('stream');
const ffmpegStatic = require('ffmpeg-static');

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

// Node undici's default fetch throws UND_ERR_HEADERS_OVERFLOW on YouTube endpoints (>16KB headers).
// Using Node http/https with 256KB maxHeaderSize avoids header-overflow crashes cleanly.
function largeHeaderFetch(input, init = {}) {
  const MAX_REDIRECTS = 5;
  function doRequest(urlStr, reqInit, redirectsLeft) {
    return new Promise((resolve, reject) => {
      const parsed = new URL(urlStr);
      const lib = parsed.protocol === 'http:' ? http : https;
      const headers = {};
      if (reqInit.headers) {
        if (typeof reqInit.headers.forEach === 'function') {
          reqInit.headers.forEach((v, k) => { headers[k] = v; });
        } else {
          Object.assign(headers, reqInit.headers);
        }
      }

      const opts = {
        method: reqInit.method || 'GET',
        headers,
        maxHeaderSize: 262144
      };

      const clientReq = lib.request(parsed, opts, res => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsed).toString();
          const nextMethod = res.statusCode === 303 ? 'GET' : opts.method;
          return resolve(doRequest(
            nextUrl,
            { ...reqInit, method: nextMethod, body: nextMethod === 'GET' ? undefined : reqInit.body },
            redirectsLeft - 1
          ));
        }

        const respHeaders = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (Array.isArray(v)) v.forEach(val => respHeaders.append(k, val));
          else if (v !== undefined) respHeaders.set(k, String(v));
        }

        const webBody = res.statusCode === 204 || res.statusCode === 304 || opts.method === 'HEAD'
          ? null
          : Readable.toWeb(res);

        const response = new Response(webBody, {
          status: res.statusCode || 200,
          statusText: res.statusMessage || '',
          headers: respHeaders
        });
        Object.defineProperty(response, 'url', { value: urlStr });
        resolve(response);
      });

      clientReq.setTimeout(15000, () => {
        clientReq.destroy(new Error('HTTP request timed out'));
      });

      if (reqInit.signal) {
        if (reqInit.signal.aborted) {
          clientReq.destroy(reqInit.signal.reason || new Error('Aborted'));
          return reject(reqInit.signal.reason || new Error('Aborted'));
        }
        reqInit.signal.addEventListener('abort', () => {
          clientReq.destroy(reqInit.signal.reason || new Error('Aborted'));
        }, { once: true });
      }

      clientReq.on('error', reject);

      if (reqInit.body !== undefined && reqInit.body !== null) {
        if (typeof reqInit.body === 'string' || Buffer.isBuffer(reqInit.body) || reqInit.body instanceof Uint8Array) {
          clientReq.write(reqInit.body);
          clientReq.end();
        } else if (typeof reqInit.body.getReader === 'function') {
          Readable.fromWeb(reqInit.body).pipe(clientReq);
        } else {
          clientReq.end();
        }
      } else {
        clientReq.end();
      }
    });
  }
  return doRequest(typeof input === 'string' ? input : input.url, init, MAX_REDIRECTS);
}

// Lazy dynamic import for @distube/ytdl-core (ESM-safe on Node 18/20/22/26)
// Restricts to VisionOS (needsPlayer: false), avoiding the broken base.js player solver
let _ytdlInstance = null;
let _ytdlPromise = null;
async function getYtdl() {
  if (_ytdlInstance) return _ytdlInstance;
  if (!_ytdlPromise) {
    _ytdlPromise = import('@distube/ytdl-core').then(({ Ytdl, Client }) => {
      const ytdlOpts = {
        fetch: largeHeaderFetch,
        clients: [Client.VisionOS],
        timeoutMs: 15000
      };
      if (process.env.YOUTUBE_COOKIE) {
        ytdlOpts.cookie = process.env.YOUTUBE_COOKIE;
      }
      _ytdlInstance = new Ytdl(ytdlOpts);
      return _ytdlInstance;
    });
  }
  return _ytdlPromise;
}

// ── Pure-JS DES-ECB decryptor for JioSaavn CDN URLs (Node 22 OpenSSL drops des-ecb) ──
const DES_IP = [58,50,42,34,26,18,10,2,60,52,44,36,28,20,12,4,62,54,46,38,30,22,14,6,64,56,48,40,32,24,16,8,57,49,41,33,25,17,9,1,59,51,43,35,27,19,11,3,61,53,45,37,29,21,13,5,63,55,47,39,31,23,15,7];
const DES_FP = [40,8,48,16,56,24,64,32,39,7,47,15,55,23,63,31,38,6,46,14,54,22,62,30,37,5,45,13,53,21,61,29,36,4,44,12,52,20,60,28,35,3,43,11,51,19,59,27,34,2,42,10,50,18,58,26,33,1,41,9,49,17,57,25];
const DES_E = [32,1,2,3,4,5,4,5,6,7,8,9,8,9,10,11,12,13,12,13,14,15,16,17,16,17,18,19,20,21,20,21,22,23,24,25,24,25,26,27,28,29,28,29,30,31,32,1];
const DES_P = [16,7,20,21,29,12,28,17,1,15,23,26,5,18,31,10,2,8,24,14,32,27,3,9,19,13,30,6,22,11,4,25];
const DES_PC1 = [57,49,41,33,25,17,9,1,58,50,42,34,26,18,10,2,59,51,43,35,27,19,11,3,60,52,44,36,63,55,47,39,31,23,15,7,62,54,46,38,30,22,14,6,61,53,45,37,29,21,13,5,28,20,12,4];
const DES_PC2 = [14,17,11,24,1,5,3,28,15,6,21,10,23,19,12,4,26,8,16,7,27,20,13,2,41,52,31,37,47,55,30,40,51,45,33,48,44,49,39,56,34,53,46,42,50,36,29,32];
const DES_SHIFTS = [1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1];
const DES_SBOX = [
  [[14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7],[0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8],[4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0],[15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13]],
  [[15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10],[3,13,4,7,15,2,8,14,12,0,1,10,6,9,11,5],[0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15],[13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9]],
  [[10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8],[13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1],[13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7],[1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12]],
  [[7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15],[13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9],[10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4],[3,15,0,6,10,1,13,8,9,4,5,11,12,7,2,14]],
  [[2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9],[14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6],[4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14],[11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3]],
  [[12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11],[10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8],[9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6],[4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13]],
  [[4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1],[13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6],[1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2],[6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12]],
  [[13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7],[1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2],[7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8],[2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11]]
];

const JIOSAAVN_SUBKEYS = (() => {
  const bits = [];
  for (const byte of Buffer.from('38346591', 'utf8')) {
    for (let i = 7; i >= 0; i--) bits.push((byte >> i) & 1);
  }
  const kb = DES_PC1.map(pos => bits[pos - 1]);
  let C = kb.slice(0, 28);
  let D = kb.slice(28, 56);
  const subkeys = [];
  for (let r = 0; r < 16; r++) {
    const sh = DES_SHIFTS[r];
    C = C.slice(sh).concat(C.slice(0, sh));
    D = D.slice(sh).concat(D.slice(0, sh));
    const cd = C.concat(D);
    subkeys.push(DES_PC2.map(pos => cd[pos - 1]));
  }
  return subkeys;
})();

function decryptJioSaavnUrl(b64) {
  const buf = Buffer.from(b64, 'base64');
  const chunks = [];
  for (let offset = 0; offset < buf.length; offset += 8) {
    const blockBits = [];
    for (const byte of buf.subarray(offset, offset + 8)) {
      for (let i = 7; i >= 0; i--) blockBits.push((byte >> i) & 1);
    }
    const p = DES_IP.map(pos => blockBits[pos - 1]);
    let L = p.slice(0, 32);
    let R = p.slice(32, 64);
    for (let i = 0; i < 16; i++) {
      const k = JIOSAAVN_SUBKEYS[15 - i];
      const exp = DES_E.map(pos => R[pos - 1]);
      const xored = exp.map((b, idx) => b ^ k[idx]);
      const sOut = [];
      for (let s = 0; s < 8; s++) {
        const c = xored.slice(s * 6, s * 6 + 6);
        const row = (c[0] << 1) | c[5];
        const col = (c[1] << 3) | (c[2] << 2) | (c[3] << 1) | c[4];
        const val = DES_SBOX[s][row][col];
        for (let b = 3; b >= 0; b--) sOut.push((val >> b) & 1);
      }
      const f = DES_P.map(pos => sOut[pos - 1]);
      const nextR = L.map((b, idx) => b ^ f[idx]);
      L = R;
      R = nextR;
    }
    const rl = R.concat(L);
    const outBits = DES_FP.map(pos => rl[pos - 1]);
    const outBytes = Buffer.alloc(8);
    for (let i = 0; i < 8; i++) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | outBits[i * 8 + j];
      outBytes[i] = b;
    }
    chunks.push(outBytes);
  }
  const raw = Buffer.concat(chunks);
  const pad = raw[raw.length - 1];
  const unpadded = pad >= 1 && pad <= 8 ? raw.subarray(0, raw.length - pad) : raw;
  return unpadded.toString('utf8').replace(/^http:\/\//, 'https://');
}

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

function isSpotifyUrl(str) {
  return /^(https?:\/\/)?(open\.spotify\.com|spotify\.link|spoti\.fi)\//i.test(String(str || '').trim());
}

function isSoundCloudUrl(str) {
  return /^(https?:\/\/)?(www\.|m\.)?soundcloud\.com\//i.test(String(str || '').trim());
}

function isDirectAudioUrl(str) {
  try {
    const u = new URL(String(str || '').trim());
    if (!['http:', 'https:'].includes(u.protocol)) return false;
    const host = u.hostname.toLowerCase();
    // SSRF protection: reject localhost & private network hosts
    if (
      host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0' ||
      host.startsWith('10.') || host.startsWith('192.168.') || host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host.endsWith('.local') || host.endsWith('.internal')
    ) {
      return false;
    }
    return /\.(mp3|wav|ogg|flac|aac|m4a|opus|webm)(\?.*)?$/i.test(u.pathname);
  } catch {
    return false;
  }
}

function cleanSearchTerm(title, author = '') {
  const cleanedTitle = String(title || '')
    .replace(/\([^)]*(official|video|audio|lyrics?|mv|hd|4k|full song)[^)]*\)/gi, ' ')
    .replace(/\[[^\]]*(official|video|audio|lyrics?|mv|hd|4k)[^\]]*\]/gi, ' ')
    .replace(/\|.*$/g, ' ')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cleanedAuthor = String(author || '')
    .replace(/\b(vevo|official|topic|records?|music|t-series)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanedTitle) return String(title || '').trim();
  if (cleanedAuthor && !cleanedTitle.toLowerCase().includes(cleanedAuthor.toLowerCase())) {
    return `${cleanedTitle} ${cleanedAuthor}`.trim();
  }
  return cleanedTitle;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

let cachedSpotifyToken = null;
let cachedSpotifyTokenExpiresAt = 0;

async function getSpotifyAccessToken() {
  const clientId = String(process.env.SPOTIFY_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.SPOTIFY_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) return null;

  if (cachedSpotifyToken && Date.now() < cachedSpotifyTokenExpiresAt) {
    return cachedSpotifyToken;
  }

  const creds = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const res = await largeHeaderFetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${creds}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': BROWSER_UA
    },
    body: 'grant_type=client_credentials'
  }).catch(() => null);

  if (!res?.ok) return null;
  const data = await res.json().catch(() => null);
  if (!data?.access_token) return null;

  cachedSpotifyToken = data.access_token;
  cachedSpotifyTokenExpiresAt = Date.now() + Math.max(60, Number(data.expires_in || 3600) - 60) * 1000;
  return cachedSpotifyToken;
}

async function parseSpotifyUrl(rawUrl) {
  let cleanUrl = String(rawUrl || '').trim();
  if (/spotify\.link|spoti\.fi/i.test(cleanUrl)) {
    const redir = await largeHeaderFetch(cleanUrl, { headers: { 'User-Agent': BROWSER_UA } }).catch(() => null);
    if (redir?.url) cleanUrl = redir.url;
  }
  cleanUrl = cleanUrl.split('?')[0];
  const m = cleanUrl.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|playlist|album)\/([a-zA-Z0-9]+)/i);
  return {
    kind: m ? m[1].toLowerCase() : 'track',
    id: m ? m[2] : null,
    cleanUrl
  };
}

function mapSpotifyApiTrack(item, fallbackCover, requestedBy = {}) {
  if (!item?.name) return null;
  const artists = Array.isArray(item.artists) ? item.artists.map(a => a?.name).filter(Boolean).join(', ') : '';
  const durationSec = Math.round(Number(item.duration_ms || 0) / 1000);
  const cover = item.album?.images?.[0]?.url || fallbackCover || null;
  const spotifyUrl = item.external_urls?.spotify || (item.id ? `https://open.spotify.com/track/${item.id}` : 'https://open.spotify.com');
  return {
    title: item.name,
    url: spotifyUrl,
    author: artists || 'Spotify',
    lengthSeconds: durationSec,
    durationText: formatTrackDuration(durationSec),
    thumbnail: cover,
    searchQuery: cleanSearchTerm(item.name, artists),
    sourceHint: 'spotify',
    requestedById: requestedBy.id || null,
    requestedByTag: requestedBy.tag || requestedBy.username || 'Member'
  };
}

async function resolveSpotifyEmbedFallback(kind, id, cleanUrl, requestedBy = {}) {
  const embedRes = await largeHeaderFetch(`https://open.spotify.com/embed/${kind}/${id}`, {
    headers: { 'User-Agent': BROWSER_UA }
  }).catch(() => null);
  if (!embedRes?.ok) return null;
  const html = await embedRes.text().catch(() => '');
  const nextMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!nextMatch?.[1]) return null;
  let parsed = null;
  try { parsed = JSON.parse(nextMatch[1]); } catch { return null; }

  const entity = parsed?.props?.pageProps?.state?.data?.entity;
  if (!entity) return null;

  const cover = entity.visualIdentity?.image?.[0]?.url || entity.coverArt?.sources?.[0]?.url || null;
  const name = entity.name || entity.title || 'Spotify Collection';
  const trackList = Array.isArray(entity.trackList) ? entity.trackList : [];
  const tracks = trackList.slice(0, 50).map(t => {
    const title = t?.title || t?.name || '';
    const artist = t?.subtitle || '';
    const durSec = Math.round(Number(t?.duration || 0) / 1000);
    if (!title) return null;
    return {
      title,
      url: t?.uri ? `https://open.spotify.com/track/${String(t.uri).split(':').pop()}` : cleanUrl,
      author: artist || 'Spotify',
      lengthSeconds: durSec,
      durationText: formatTrackDuration(durSec),
      thumbnail: cover,
      searchQuery: cleanSearchTerm(title, artist),
      sourceHint: 'spotify',
      requestedById: requestedBy.id || null,
      requestedByTag: requestedBy.tag || requestedBy.username || 'Member'
    };
  }).filter(Boolean);

  if (tracks.length === 0) return null;
  return {
    kind,
    collection: {
      name,
      owner: entity.subtitle || 'Spotify',
      coverUrl: cover,
      totalTracks: trackList.length,
      importedCount: tracks.length,
      url: cleanUrl
    },
    tracks
  };
}

async function resolveSpotifyCollectionOrTrack(rawUrl, requestedBy = {}) {
  const { kind, id, cleanUrl } = await parseSpotifyUrl(rawUrl);

  // 1. Official Spotify Web API when OAuth client credentials are configured
  const token = id ? await getSpotifyAccessToken() : null;
  if (token && id) {
    const headers = { Authorization: `Bearer ${token}`, 'User-Agent': BROWSER_UA };
    if (kind === 'track') {
      const r = await largeHeaderFetch(`https://api.spotify.com/v1/tracks/${encodeURIComponent(id)}`, { headers }).catch(() => null);
      if (r?.ok) {
        const data = await r.json().catch(() => null);
        const mapped = mapSpotifyApiTrack(data, null, requestedBy);
        if (mapped) {
          return {
            kind: 'track',
            collection: { name: mapped.title, owner: mapped.author, coverUrl: mapped.thumbnail, totalTracks: 1, importedCount: 1, url: cleanUrl },
            tracks: [mapped]
          };
        }
      }
    } else if (kind === 'playlist') {
      const r = await largeHeaderFetch(`https://api.spotify.com/v1/playlists/${encodeURIComponent(id)}?market=IN`, { headers }).catch(() => null);
      if (r?.ok) {
        const data = await r.json().catch(() => null);
        const cover = data?.images?.[0]?.url || null;
        const items = Array.isArray(data?.tracks?.items) ? data.tracks.items : [];
        const tracks = items.slice(0, 50).map(it => mapSpotifyApiTrack(it?.track, cover, requestedBy)).filter(Boolean);
        if (tracks.length > 0) {
          return {
            kind: 'playlist',
            collection: {
              name: data.name || 'Spotify Playlist',
              owner: data.owner?.display_name || 'Spotify',
              coverUrl: cover,
              totalTracks: data.tracks?.total || tracks.length,
              importedCount: tracks.length,
              url: cleanUrl
            },
            tracks
          };
        }
      }
    } else if (kind === 'album') {
      const r = await largeHeaderFetch(`https://api.spotify.com/v1/albums/${encodeURIComponent(id)}?market=IN`, { headers }).catch(() => null);
      if (r?.ok) {
        const data = await r.json().catch(() => null);
        const cover = data?.images?.[0]?.url || null;
        const items = Array.isArray(data?.tracks?.items) ? data.tracks.items : [];
        const tracks = items.slice(0, 50).map(it => mapSpotifyApiTrack({ ...it, album: { images: data?.images || [] } }, cover, requestedBy)).filter(Boolean);
        if (tracks.length > 0) {
          return {
            kind: 'album',
            collection: {
              name: data.name || 'Spotify Album',
              owner: data.artists?.map(a => a.name).join(', ') || 'Spotify',
              coverUrl: cover,
              totalTracks: data.total_tracks || tracks.length,
              importedCount: tracks.length,
              url: cleanUrl
            },
            tracks
          };
        }
      }
    }
  }

  // 2. Embed JSON fallback for playlists/albums when Spotify OAuth env vars are not yet configured
  if ((kind === 'playlist' || kind === 'album') && id) {
    const emb = await resolveSpotifyEmbedFallback(kind, id, cleanUrl, requestedBy).catch(() => null);
    if (emb) return emb;
    throw new Error('Spotify Playlist/Album import karne ke liye SPOTIFY_CLIENT_ID aur SPOTIFY_CLIENT_SECRET set karein (ya playlist public honi chahiye).');
  }

  // 3. Single track fallback via oEmbed / HTML meta
  const single = await resolveSpotifyQuery(cleanUrl);
  const track = {
    title: single.title || single.searchQuery,
    url: single.spotifyUrl,
    author: single.artist || 'Spotify',
    lengthSeconds: 0,
    durationText: 'Auto',
    thumbnail: single.thumbnail,
    searchQuery: single.searchQuery,
    sourceHint: 'spotify',
    requestedById: requestedBy.id || null,
    requestedByTag: requestedBy.tag || requestedBy.username || 'Member'
  };
  return {
    kind: 'track',
    collection: { name: track.title, owner: track.author, coverUrl: track.thumbnail, totalTracks: 1, importedCount: 1, url: cleanUrl },
    tracks: [track]
  };
}

async function resolveSpotifyQuery(rawUrl) {
  let cleanUrl = String(rawUrl || '').trim();
  if (/spotify\.link|spoti\.fi/i.test(cleanUrl)) {
    const redir = await largeHeaderFetch(cleanUrl, { headers: { 'User-Agent': BROWSER_UA } }).catch(() => null);
    if (redir?.url) cleanUrl = redir.url;
  }
  cleanUrl = cleanUrl.split('?')[0];

  let title = '';
  let artist = '';
  let thumbnail = null;

  const oeRes = await largeHeaderFetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(cleanUrl)}`, {
    headers: { 'User-Agent': BROWSER_UA }
  }).catch(() => null);
  if (oeRes?.ok) {
    const oe = await oeRes.json().catch(() => null);
    if (oe?.title) title = decodeHtmlEntities(oe.title);
    if (oe?.author_name) artist = decodeHtmlEntities(oe.author_name);
    if (oe?.thumbnail_url) thumbnail = oe.thumbnail_url;
  }

  const pageRes = await largeHeaderFetch(cleanUrl, { headers: { 'User-Agent': BROWSER_UA } }).catch(() => null);
  if (pageRes?.ok) {
    const html = await pageRes.text().catch(() => '');
    const pageTitle = html.match(/<title>([^<]+)<\/title>/i)?.[1] || '';
    if (!/page not found/i.test(pageTitle)) {
      if (!title) {
        const ogTitle = html.match(/property="og:title"\s+content="([^"]+)"/i)?.[1];
        if (ogTitle) title = decodeHtmlEntities(ogTitle);
      }
      const ogDesc = html.match(/property="og:description"\s+content="([^"]+)"/i)?.[1];
      if (ogDesc) {
        const parts = decodeHtmlEntities(ogDesc).split('·').map(s => s.trim()).filter(Boolean);
        if (parts[0] && !artist) artist = parts[0];
      }
    }
  }

  const combined = `${title} ${artist}`.trim();
  if (!combined) {
    throw new Error('Yeh Spotify link private/invalid hai ya available nahi hai! Song ka naam directly likhein (e.g. `&play Kesariya`).');
  }
  return { searchQuery: combined, title, artist, thumbnail, spotifyUrl: cleanUrl };
}

async function searchJioSaavn(query) {
  const url = `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&cc=in&includeMetaTags=1&q=${encodeURIComponent(query)}`;
  const res = await largeHeaderFetch(url, { headers: { 'User-Agent': BROWSER_UA } }).catch(() => null);
  if (!res?.ok) return null;
  const data = await res.json().catch(() => null);
  const first = data?.results?.[0];
  if (!first?.id) return null;

  const detRes = await largeHeaderFetch(`https://www.jiosaavn.com/api.php?__call=song.getDetails&_format=json&_marker=0&cc=in&pids=${encodeURIComponent(first.id)}`, {
    headers: { 'User-Agent': BROWSER_UA }
  }).catch(() => null);
  if (!detRes?.ok) return null;
  const det = await detRes.json().catch(() => null);
  const song = det?.[first.id] || det?.songs?.[0];
  if (!song?.encrypted_media_url) return null;

  const baseDecoded = decryptJioSaavnUrl(song.encrypted_media_url);
  const candidateUrls = [
    baseDecoded.replace(/_96\.mp4$/, '_320.mp4'),
    baseDecoded.replace(/_96\.mp4$/, '_160.mp4'),
    baseDecoded
  ];

  const artist = decodeHtmlEntities(song.primary_artists || song.singers || 'JioSaavn');
  const title = decodeHtmlEntities(song.song || first.song || query);
  const durationSec = Number(song.duration || 0);
  const thumb = String(song.image || first.image || '').replace('150x150', '500x500') || null;

  return {
    title,
    url: song.perma_url || `https://www.jiosaavn.com/song/${first.id}`,
    author: artist,
    lengthSeconds: durationSec,
    durationText: formatTrackDuration(durationSec),
    thumbnail: thumb,
    jioSaavnUrls: [...new Set(candidateUrls)]
  };
}

let cachedScClientId = null;
let cachedScClientAt = 0;

async function getSoundCloudClientId() {
  if (cachedScClientId && Date.now() - cachedScClientAt < 2 * 60 * 60 * 1000) {
    return cachedScClientId;
  }
  const htmlRes = await largeHeaderFetch('https://soundcloud.com', { headers: { 'User-Agent': BROWSER_UA } }).catch(() => null);
  if (!htmlRes?.ok) return null;
  const html = await htmlRes.text().catch(() => '');
  const scripts = [...html.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map(m => m[1]);
  for (const scriptUrl of scripts.slice(-5)) {
    const jsRes = await largeHeaderFetch(scriptUrl, { headers: { 'User-Agent': BROWSER_UA } }).catch(() => null);
    if (!jsRes?.ok) continue;
    const js = await jsRes.text().catch(() => '');
    const match = js.match(/client_id\s*:\s*"([a-zA-Z0-9]{20,40})"/);
    if (match) {
      cachedScClientId = match[1];
      cachedScClientAt = Date.now();
      return cachedScClientId;
    }
  }
  return null;
}

async function resolveSoundCloudStream(query) {
  const clientId = await getSoundCloudClientId();
  if (!clientId) return null;

  const endpoint = isSoundCloudUrl(query)
    ? `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(query)}&client_id=${clientId}`
    : `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&client_id=${clientId}&limit=8`;
  const res = await largeHeaderFetch(endpoint, { headers: { 'User-Agent': BROWSER_UA } }).catch(() => null);
  if (!res?.ok) return null;
  const data = await res.json().catch(() => null);
  const candidates = Array.isArray(data?.collection) ? data.collection : (data?.kind === 'track' ? [data] : []);

  // Prefer full-length progressive tracks (skip 30s Go+ previews unless URL was explicitly provided)
  const hit = candidates.find(t => t && !t.snipped && (t.duration || 0) > 45000 && t.media?.transcodings?.some(x => x.format?.protocol === 'progressive'))
    || candidates.find(t => t && (t.duration || 0) > 45000 && t.media?.transcodings?.length)
    || candidates[0];
  if (!hit?.media?.transcodings?.length) return null;

  const prog = hit.media.transcodings.find(x => x.format?.protocol === 'progressive') || hit.media.transcodings[0];
  if (!prog?.url) return null;

  const streamMetaRes = await largeHeaderFetch(`${prog.url}?client_id=${clientId}`, { headers: { 'User-Agent': BROWSER_UA } }).catch(() => null);
  if (!streamMetaRes?.ok) return null;
  const streamMeta = await streamMetaRes.json().catch(() => null);
  if (!streamMeta?.url) return null;

  return {
    title: hit.title || query,
    url: hit.permalink_url || query,
    author: hit.user?.username || 'SoundCloud',
    lengthSeconds: Math.round((hit.duration || 0) / 1000),
    durationText: formatTrackDuration(Math.round((hit.duration || 0) / 1000)),
    thumbnail: hit.artwork_url ? hit.artwork_url.replace('-large', '-t500x500') : null,
    streamUrl: streamMeta.url
  };
}

async function resolveAudiusTrack(query) {
  const url = `https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=KIKIBot`;
  const res = await largeHeaderFetch(url, { headers: { 'User-Agent': BROWSER_UA } }).catch(() => null);
  if (!res?.ok) return null;
  const data = await res.json().catch(() => null);
  const hit = data?.data?.[0];
  if (!hit?.id) return null;
  return {
    title: hit.title || query,
    url: hit.permalink ? `https://audius.co${hit.permalink}` : `https://audius.co`,
    author: hit.user?.name || 'Audius',
    lengthSeconds: Number(hit.duration || 0),
    durationText: formatTrackDuration(hit.duration),
    thumbnail: hit.artwork?.['480x480'] || hit.artwork?.['150x150'] || null,
    streamUrl: `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(hit.id)}/stream?app_name=KIKIBot`
  };
}

// Verify stream produces actual bytes BEFORE passing it to @discordjs/voice so Playback Error spam never occurs
function bufferFirstChunkAndPipe(nodeStream, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const out = new PassThrough();

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { nodeStream.destroy(); } catch {}
      reject(new Error('Audio stream timed out before starting'));
    }, timeoutMs);

    function onFirstData(chunk) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      nodeStream.removeListener('error', onEarlyError);
      nodeStream.removeListener('end', onEarlyEnd);
      out.write(chunk);
      nodeStream.pipe(out);
      nodeStream.on('error', err => {
        if (!out.destroyed) out.destroy(err);
      });
      resolve(out);
    }

    function onEarlyError(err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err || new Error('Stream failed'));
    }

    function onEarlyEnd() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('Audio stream ended with 0 bytes'));
    }

    nodeStream.once('data', onFirstData);
    nodeStream.once('error', onEarlyError);
    nodeStream.once('end', onEarlyEnd);
  });
}

async function openHttpAudioStream(streamUrl) {
  const res = await largeHeaderFetch(streamUrl, { headers: { 'User-Agent': BROWSER_UA } });
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status} while opening audio stream`);
  }
  const nodeReadable = Readable.fromWeb(res.body);
  return bufferFirstChunkAndPipe(nodeReadable);
}

async function searchTrackMetadata(query, requestedBy = {}) {
  const clean = String(query || '').trim();
  if (!clean) throw new Error('Song name ya YouTube / Spotify URL provide karein!');

  let searchQuery = clean;
  let spotifyMeta = null;

  if (isSpotifyUrl(clean)) {
    spotifyMeta = await resolveSpotifyQuery(clean);
    searchQuery = spotifyMeta.searchQuery;
  }

  const reqMeta = {
    requestedById: requestedBy.id || null,
    requestedByTag: requestedBy.tag || requestedBy.username || 'Member'
  };

  if (isDirectAudioUrl(searchQuery)) {
    const parsed = new URL(searchQuery);
    const fileName = decodeURIComponent(parsed.pathname.split('/').pop() || 'Direct Audio');
    return {
      title: fileName.replace(/\.[a-z0-9]+$/i, '') || 'Direct Audio Stream',
      url: searchQuery,
      streamUrl: searchQuery,
      author: parsed.hostname,
      lengthSeconds: 0,
      durationText: 'Stream',
      thumbnail: null,
      searchQuery,
      sourceHint: 'direct',
      ...reqMeta
    };
  }

  if (isSoundCloudUrl(searchQuery)) {
    const sc = await resolveSoundCloudStream(searchQuery);
    if (sc) {
      return { ...sc, searchQuery: cleanSearchTerm(sc.title, sc.author), sourceHint: 'soundcloud', ...reqMeta };
    }
  }

  if (isYoutubeUrl(searchQuery)) {
    try {
      const ytdl = await getYtdl();
      const info = await ytdl.getInfo(searchQuery);
      const vd = info?.videoDetails || {};
      const thumbs = vd.thumbnails || [];
      return {
        title: vd.title || 'YouTube Track',
        url: vd.video_url || searchQuery,
        author: vd.author?.name || 'YouTube',
        lengthSeconds: Number(vd.lengthSeconds || 0),
        durationText: formatTrackDuration(vd.lengthSeconds),
        thumbnail: thumbs[thumbs.length - 1]?.url || null,
        searchQuery: cleanSearchTerm(vd.title, vd.author?.name),
        ytInfo: info,
        sourceHint: 'youtube',
        ...reqMeta
      };
    } catch {
      // Fallback to YouTube oEmbed so even if datacenter IP blocks getInfo we still resolve title for fallback sources!
      const oeRes = await largeHeaderFetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(searchQuery)}&format=json`).catch(() => null);
      if (oeRes?.ok) {
        const oe = await oeRes.json().catch(() => null);
        if (oe?.title) {
          return {
            title: oe.title,
            url: searchQuery,
            author: oe.author_name || 'YouTube',
            lengthSeconds: 0,
            durationText: 'Auto',
            thumbnail: oe.thumbnail_url || null,
            searchQuery: cleanSearchTerm(oe.title, oe.author_name),
            sourceHint: 'youtube',
            ...reqMeta
          };
        }
      }
    }
  }

  // Try YouTube search (fast), fallback cleanly to JioSaavn / SoundCloud metadata
  try {
    const ytdl = await getYtdl();
    const results = await ytdl.search(searchQuery);
    const items = Array.isArray(results) ? results : (results?.results || []);
    const hit = items.find(v => v && v.url && !v.isUpcoming) || items[0];
    if (hit) {
      const thumbs = hit.thumbnails || [];
      return {
        title: spotifyMeta?.title || hit.title || hit.name || searchQuery,
        url: hit.url,
        author: spotifyMeta?.artist || hit.author?.name || 'YouTube',
        lengthSeconds: Number(hit.lengthSeconds || 0),
        durationText: formatTrackDuration(hit.lengthSeconds),
        thumbnail: spotifyMeta?.thumbnail || thumbs[thumbs.length - 1]?.url || null,
        searchQuery: spotifyMeta?.searchQuery || cleanSearchTerm(hit.title || hit.name, hit.author?.name),
        sourceHint: 'youtube',
        ...reqMeta
      };
    }
  } catch {}

  const jio = await searchJioSaavn(searchQuery);
  if (jio) {
    return { ...jio, searchQuery, sourceHint: 'jiosaavn', ...reqMeta };
  }

  const sc = await resolveSoundCloudStream(searchQuery);
  if (sc) {
    return { ...sc, searchQuery, sourceHint: 'soundcloud', ...reqMeta };
  }

  const aud = await resolveAudiusTrack(searchQuery);
  if (aud) {
    return { ...aud, searchQuery, sourceHint: 'audius', ...reqMeta };
  }

  throw new Error(`"${searchQuery}" ke liye koi playable song nahi mila!`);
}

function spawnSeekFfmpegFromUrl(mediaUrl, seekSeconds) {
  const ffmpegBin = process.env.FFMPEG_PATH || ffmpegStatic;
  if (!ffmpegBin) throw new Error('ffmpeg binary missing for seek');
  const args = [
    '-ss', String(Math.max(0, Math.floor(seekSeconds))),
    '-reconnect', '1',
    '-reconnect_streamed', '1',
    '-reconnect_delay_max', '3',
    '-i', mediaUrl,
    '-vn',
    '-f', 's16le',
    '-ar', '48000',
    '-ac', '2',
    'pipe:1'
  ];
  const proc = spawn(ffmpegBin, args, { stdio: ['ignore', 'pipe', 'ignore'] });
  proc.stdout.on('close', () => { try { proc.kill('SIGKILL'); } catch {} });
  return bufferFirstChunkAndPipe(proc.stdout, 14000);
}

function spawnSeekFfmpegFromStream(inputStream, seekSeconds) {
  const ffmpegBin = process.env.FFMPEG_PATH || ffmpegStatic;
  if (!ffmpegBin) throw new Error('ffmpeg binary missing for seek');
  const args = [
    '-i', 'pipe:0',
    '-ss', String(Math.max(0, Math.floor(seekSeconds))),
    '-vn',
    '-f', 's16le',
    '-ar', '48000',
    '-ac', '2',
    'pipe:1'
  ];
  const proc = spawn(ffmpegBin, args, { stdio: ['pipe', 'pipe', 'ignore'] });
  inputStream.pipe(proc.stdin).on('error', () => {});
  proc.stdin.on('error', () => {});
  proc.stdout.on('close', () => {
    try { inputStream.destroy(); } catch {}
    try { proc.kill('SIGKILL'); } catch {}
  });
  return bufferFirstChunkAndPipe(proc.stdout, 16000);
}

async function openVerifiedAudioStream(track, seekSeconds = 0) {
  const attempts = [];
  const fallbackQuery = track.searchQuery || cleanSearchTerm(track.title, track.author);
  const seekSec = Math.max(0, Math.floor(Number(seekSeconds) || 0));

  // 0. Direct audio URL (.mp3, .ogg, .flac, .aac, .m4a, .wav)
  if (track.sourceHint === 'direct' && track.streamUrl) {
    try {
      if (seekSec > 0) {
        const pcm = await spawnSeekFfmpegFromUrl(track.streamUrl, seekSec);
        return { stream: pcm, sourceName: 'Direct Audio', isRawPcm: true, resolvedTitle: track.title };
      }
      const verified = await openHttpAudioStream(track.streamUrl);
      return { stream: verified, sourceName: 'Direct Audio', isRawPcm: false, resolvedTitle: track.title };
    } catch (err) {
      attempts.push(`Direct: ${err.message}`);
    }
  }

  // 1. YouTube (VisionOS — zero player JS solver!)
  if (track.sourceHint === 'youtube' || isYoutubeUrl(track.url)) {
    try {
      const ytdl = await getYtdl();
      const target = track.ytInfo || track.url;
      const ytStream = await ytdl.download(target, {
        filter: f => f.hasAudio && !f.hasVideo
      });
      if (seekSec > 0) {
        const pcm = await spawnSeekFfmpegFromStream(ytStream, seekSec);
        return { stream: pcm, sourceName: 'YouTube', isRawPcm: true, resolvedTitle: track.title };
      }
      const verified = await bufferFirstChunkAndPipe(ytStream, 12000);
      return { stream: verified, sourceName: 'YouTube', isRawPcm: false, resolvedTitle: track.title };
    } catch (err) {
      attempts.push(`YouTube: ${err.message}`);
    }
  }

  // 2. JioSaavn 320kbps AAC direct CDN (immune to YouTube cloud blocks & player solver)
  try {
    const jio = track.jioSaavnUrls ? track : await searchJioSaavn(fallbackQuery);
    if (jio?.jioSaavnUrls?.length) {
      for (const cdnUrl of jio.jioSaavnUrls) {
        try {
          if (seekSec > 0) {
            const pcm = await spawnSeekFfmpegFromUrl(cdnUrl, seekSec);
            return { stream: pcm, sourceName: 'JioSaavn HD', isRawPcm: true, resolvedTitle: jio.title || track.title };
          }
          const verified = await openHttpAudioStream(cdnUrl);
          return { stream: verified, sourceName: 'JioSaavn HD', isRawPcm: false, resolvedTitle: jio.title || track.title };
        } catch (err) {
          attempts.push(`JioSaavn(${cdnUrl.slice(-8)}): ${err.message}`);
        }
      }
    }
  } catch (err) {
    attempts.push(`JioSaavn: ${err.message}`);
  }

  // 3. SoundCloud full-length fallback
  try {
    const sc = track.sourceHint === 'soundcloud' && track.streamUrl
      ? track
      : await resolveSoundCloudStream(fallbackQuery);
    if (sc?.streamUrl) {
      if (seekSec > 0) {
        const pcm = await spawnSeekFfmpegFromUrl(sc.streamUrl, seekSec);
        return { stream: pcm, sourceName: 'SoundCloud', isRawPcm: true, resolvedTitle: sc.title || track.title };
      }
      const verified = await openHttpAudioStream(sc.streamUrl);
      return { stream: verified, sourceName: 'SoundCloud', isRawPcm: false, resolvedTitle: sc.title || track.title };
    }
  } catch (err) {
    attempts.push(`SoundCloud: ${err.message}`);
  }

  // 4. Audius fallback
  try {
    const aud = track.sourceHint === 'audius' && track.streamUrl
      ? track
      : await resolveAudiusTrack(fallbackQuery);
    if (aud?.streamUrl) {
      if (seekSec > 0) {
        const pcm = await spawnSeekFfmpegFromUrl(aud.streamUrl, seekSec);
        return { stream: pcm, sourceName: 'Audius', isRawPcm: true, resolvedTitle: aud.title || track.title };
      }
      const verified = await openHttpAudioStream(aud.streamUrl);
      return { stream: verified, sourceName: 'Audius', isRawPcm: false, resolvedTitle: aud.title || track.title };
    }
  } catch (err) {
    attempts.push(`Audius: ${err.message}`);
  }

  throw new Error(`Koi audio source stream nahi ho saka (${attempts.slice(0, 3).join(' | ') || 'no stream'})`);
}

const LYRICS_CACHE = new Map();

function parseLrcTimestamps(lrcRaw) {
  if (!lrcRaw || typeof lrcRaw !== 'string') return [];
  const lines = [];
  for (const rawLine of lrcRaw.split(/\r?\n/)) {
    const matches = [...rawLine.matchAll(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
    if (!matches.length) continue;
    const text = rawLine.replace(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g, '').trim();
    if (!text) continue;
    for (const m of matches) {
      const mins = parseInt(m[1], 10);
      const secs = parseInt(m[2], 10);
      const frac = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) / 1000 : 0;
      lines.push({ timeSec: mins * 60 + secs + frac, text });
    }
  }
  lines.sort((a, b) => a.timeSec - b.timeSec);
  return lines;
}

async function fetchLyrics(title, artist = '') {
  const cleanTitle = cleanSearchTerm(title, '');
  const cleanArtist = String(artist || '').replace(/\b(vevo|official|topic|youtube|jiosaavn|soundcloud|spotify)\b/gi, '').trim();
  if (!cleanTitle) return { found: false, error: 'Lyrics not available for this song.' };

  const cacheKey = `${cleanTitle.toLowerCase()}::${cleanArtist.toLowerCase()}`;
  if (LYRICS_CACHE.has(cacheKey)) return LYRICS_CACHE.get(cacheKey);

  let result = null;

  // 1. LRCLIB public lyrics API (supports both synced LRC timestamps & plain text)
  const q = `${cleanTitle} ${cleanArtist}`.trim();
  const lrcRes = await largeHeaderFetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, {
    headers: { 'User-Agent': BROWSER_UA }
  }).catch(() => null);
  if (lrcRes?.ok) {
    const list = await lrcRes.json().catch(() => []);
    const hit = Array.isArray(list)
      ? (list.find(x => x?.syncedLyrics) || list.find(x => x?.plainLyrics))
      : null;
    if (hit) {
      const syncedLines = hit.syncedLyrics ? parseLrcTimestamps(hit.syncedLyrics) : [];
      const text = hit.plainLyrics || String(hit.syncedLyrics || '').replace(/\[\d{1,2}:\d{2}(?:\.\d+)?\]\s*/g, '');
      if (text.trim() || syncedLines.length > 0) {
        result = {
          found: true,
          title: hit.trackName || cleanTitle,
          artist: hit.artistName || cleanArtist || 'Unknown Artist',
          source: 'LRCLIB',
          synced: syncedLines.length > 0,
          syncedLines,
          lyrics: text.trim().slice(0, 12000)
        };
      }
    }
  }

  // 2. Fallback to lyrics.ovh
  if (!result && cleanArtist) {
    const ovhRes = await largeHeaderFetch(
      `https://api.lyrics.ovh/v1/${encodeURIComponent(cleanArtist)}/${encodeURIComponent(cleanTitle)}`,
      { headers: { 'User-Agent': BROWSER_UA } }
    ).catch(() => null);
    if (ovhRes?.ok) {
      const ovh = await ovhRes.json().catch(() => null);
      if (ovh?.lyrics?.trim()) {
        result = {
          found: true,
          title: cleanTitle,
          artist: cleanArtist,
          source: 'Lyrics.ovh',
          synced: false,
          syncedLines: [],
          lyrics: ovh.lyrics.trim().slice(0, 12000)
        };
      }
    }
  }

  if (!result) {
    result = {
      found: false,
      title: cleanTitle,
      artist: cleanArtist,
      synced: false,
      syncedLines: [],
      error: 'Lyrics not available for this song.'
    };
  }

  if (LYRICS_CACHE.size >= 200) {
    const first = LYRICS_CACHE.keys().next().value;
    if (first !== undefined) LYRICS_CACHE.delete(first);
  }
  LYRICS_CACHE.set(cacheKey, result);
  return result;
}

async function findAutoplayTrack(lastTrack, excludeUrls = [], requestedBy = { id: 'autoplay', tag: 'Autoplay ✨' }) {
  if (!lastTrack) return null;
  const blocked = new Set((excludeUrls || []).map(u => String(u || '').toLowerCase()));
  const artistClean = String(lastTrack.author || '').replace(/\b(vevo|official|topic|youtube|jiosaavn|soundcloud|spotify)\b/gi, '').trim();
  const seedQuery = artistClean && artistClean.length >= 2 ? `${artistClean} hit songs` : `${cleanSearchTerm(lastTrack.title)} mix`;

  // Try YouTube search results for variety
  try {
    const ytdl = await getYtdl();
    const results = await ytdl.search(seedQuery);
    const items = Array.isArray(results) ? results : (results?.results || []);
    for (const hit of items) {
      if (!hit?.url || hit.isUpcoming) continue;
      if (blocked.has(String(hit.url).toLowerCase())) continue;
      if (hit.title && lastTrack.title && hit.title.toLowerCase() === lastTrack.title.toLowerCase()) continue;
      const thumbs = hit.thumbnails || [];
      return {
        title: hit.title || hit.name || 'Autoplay Track',
        url: hit.url,
        author: hit.author?.name || artistClean || 'YouTube',
        lengthSeconds: Number(hit.lengthSeconds || 0),
        durationText: formatTrackDuration(hit.lengthSeconds),
        thumbnail: thumbs[thumbs.length - 1]?.url || null,
        searchQuery: cleanSearchTerm(hit.title || hit.name, hit.author?.name),
        sourceHint: 'youtube',
        requestedById: requestedBy.id || 'autoplay',
        requestedByTag: requestedBy.tag || 'Autoplay ✨'
      };
    }
  } catch {}

  const jio = await searchJioSaavn(`${seedQuery} remix`).catch(() => null);
  if (jio && !blocked.has(String(jio.url || '').toLowerCase())) {
    return {
      ...jio,
      searchQuery: cleanSearchTerm(jio.title, jio.author),
      sourceHint: 'jiosaavn',
      requestedById: requestedBy.id || 'autoplay',
      requestedByTag: requestedBy.tag || 'Autoplay ✨'
    };
  }
  return null;
}

module.exports = {
  largeHeaderFetch,
  decryptJioSaavnUrl,
  formatTrackDuration,
  cleanSearchTerm,
  isYoutubeUrl,
  isSpotifyUrl,
  isSoundCloudUrl,
  isDirectAudioUrl,
  resolveSpotifyQuery,
  resolveSpotifyCollectionOrTrack,
  searchJioSaavn,
  resolveSoundCloudStream,
  resolveAudiusTrack,
  searchTrackMetadata,
  openVerifiedAudioStream,
  parseLrcTimestamps,
  fetchLyrics,
  findAutoplayTrack
};
