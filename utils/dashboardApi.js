// KIKI Bot - Public Website, Command Explorer & Visual Dashboard API Handler
// Serves the Waguri-inspired editorial website, searchable commands directory,
// live read-only status/stats, and authenticated server dashboard endpoints.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const axios = require('axios');
const { PermissionsBitField, ChannelType, AuditLogEvent } = require('discord.js');
const KIKI = require('./kiki.js');
const config = require('../config.js');
const DevAccess = require('./devAccess.js');
const DevSecrets = require('./devSecrets.js');
const CloudSync = require('./cloudSync.js');
const MusicEngine = require('./musicEngine.js');
const AutoLyrics = require('./autoLyrics.js');
const HumanVerify = require('./humanVerify.js');
const CloudflareVerify = require('./cloudflareVerify.js');
const ThemeGallery = require('./themeGallery.js');
const EmojiPredictionGame = require('./emojiPredictionGame.js');
const DdosShield = require('./ddosShield.js');

async function verifyHumanOrTurnstile({ turnstileToken = '', humanToken = '' }, ip, opts = { consume: true, exhaust: true }) {
  if (CloudflareVerify.isTurnstileConfigured() && turnstileToken) {
    const cf = await CloudflareVerify.verifyTurnstileToken(turnstileToken, ip);
    if (cf.valid) return { valid: true, via: 'turnstile', remainingUses: 0 };
    return { valid: false, error: cf.error || 'Cloudflare verification failed.', remainingUses: 0 };
  }
  const hv = HumanVerify.verifyAndUseHumanToken(humanToken, ip, opts);
  return { ...hv, via: 'human' };
}

const REPO_ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(REPO_ROOT, 'public');
const ASSETS_DIR = path.join(REPO_ROOT, 'assets');
const REGISTRY_FILE = path.join(REPO_ROOT, 'kiki all cmd', 'commands_registry.json');

const DASH_COOKIE_NAME = 'kiki_dash_sess';
const OTP_CHALLENGES = new Map(); // userId -> { codeHash, nonce, ipHash, expiresAt, attempts, discordTag, avatarUrl }
const OTP_COOLDOWNS = new Map();  // userId -> { lastSentAt, sentCount, windowResetAt, lockedUntil }
const DISCORD_VERIFY_CHALLENGES = new Map(); // verifyToken -> { code, numericCode, ipHash, expiresAt, verifiedUser }
const DISCORD_VERIFY_CODES = new Map();      // code -> verifyToken
const CONSUMED_OAUTH_NONCES = new Map();     // nonce -> expiresAt

const OTP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function generateStrongOtp(len = 8) {
  let out = '';
  for (let i = 0; i < len; i++) {
    out += OTP_ALPHABET[crypto.randomInt(0, OTP_ALPHABET.length)];
  }
  return out;
}

const MAX_CHALLENGE_MAP = 1000;
const STATIC_CACHE = new Map(); // filePath -> { raw, gzip, loadedAt }
const SERVER_TIMER_ORIGIN_MS = Date.now();
const SERVER_TIMER_CYCLE_SEC = 60;

function getServerTimerState() {
  const serverNowMs = Date.now();
  const elapsedMs = Math.max(0, serverNowMs - SERVER_TIMER_ORIGIN_MS);
  const cycleMs = SERVER_TIMER_CYCLE_SEC * 1000;
  const cycleNumber = Math.floor(elapsedMs / cycleMs) + 1;
  const elapsedInCycleSec = Math.floor((elapsedMs % cycleMs) / 1000);
  const remainingSec = SERVER_TIMER_CYCLE_SEC - elapsedInCycleSec;
  return {
    cycleSeconds: SERVER_TIMER_CYCLE_SEC,
    serverNowMs,
    startedAtMs: SERVER_TIMER_ORIGIN_MS,
    cycleNumber,
    remainingSec
  };
}
let cachedStatsEntry = null;
let cachedPublicCommandsEntry = null;

function evictMapToCap(map, cap) {
  while (map.size >= cap) {
    const first = map.keys().next().value;
    if (first === undefined) break;
    map.delete(first);
  }
}

function getCachedFileEntry(filePath, compress = false) {
  const now = Date.now();
  const cached = STATIC_CACHE.get(filePath);
  if (cached && (now - cached.loadedAt) < 30_000) {
    return cached;
  }
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath);
  const gzip = compress ? zlib.gzipSync(raw, { level: 6 }) : null;
  const entry = { raw, gzip, loadedAt: now };
  STATIC_CACHE.set(filePath, entry);
  return entry;
}

function acceptsGzip(req) {
  return String(req?.headers?.['accept-encoding'] || '').toLowerCase().includes('gzip');
}

function consumeOAuthNonce(nonce, ts) {
  if (!nonce || !ts || Date.now() - Number(ts) > 10 * 60 * 1000) return false;
  const now = Date.now();
  if (CONSUMED_OAUTH_NONCES.size > 1500) {
    for (const [k, exp] of CONSUMED_OAUTH_NONCES.entries()) {
      if (exp < now) CONSUMED_OAUTH_NONCES.delete(k);
    }
  }
  if (CONSUMED_OAUTH_NONCES.has(nonce)) return false;
  CONSUMED_OAUTH_NONCES.set(nonce, now + 10 * 60 * 1000);
  return true;
}

function buildOAuthCallbackHandoffHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Verifying Discord Authorization — KIKI</title>
  <link rel="icon" href="/favicon.png?v=3" type="image/png" />
  <style>
    body { margin:0; min-height:100vh; display:grid; place-items:center; font-family:system-ui,-apple-system,sans-serif; background:#f8f1e8; color:#241b16; }
    .card { max-width:420px; width:90%; background:#fffdf9; border:1px solid rgba(36,27,22,.12); border-radius:22px; padding:2rem 1.75rem; text-align:center; box-shadow:0 20px 50px -24px rgba(36,27,22,.22); }
    .ava { width:64px; height:64px; border-radius:50%; border:2px solid #cf4f45; object-fit:cover; margin-bottom:.9rem; }
    h1 { margin:0 0 .45rem; font-size:1.25rem; }
    p { margin:0; font-size:.92rem; color:#5a4a42; line-height:1.5; }
  </style>
</head>
<body>
  <div class="card">
    <img class="ava" src="/assets/kiki-avatar.png?v=3" alt="KIKI" />
    <h1>Completing Discord Verification...</h1>
    <p id="statusMsg">Connecting your authorized Discord account to KIKI Dashboard.</p>
  </div>
  <script>
    (async function () {
      const msgEl = document.getElementById('statusMsg');
      try {
        const hashRaw = location.hash && location.hash.startsWith('#') ? location.hash.slice(1) : '';
        const hp = new URLSearchParams(hashRaw);
        history.replaceState(null, '', location.pathname);

        const err = hp.get('error');
        if (err) {
          location.replace('/dashboard?auth_error=' + encodeURIComponent(err));
          return;
        }
        const accessToken = hp.get('access_token');
        const state = hp.get('state');
        if (!accessToken || !state) {
          location.replace('/dashboard?auth_error=missing_discord_token');
          return;
        }

        const res = await fetch('/api/dashboard/auth/oauth/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accessToken, state })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          location.replace('/dashboard?auth_error=' + encodeURIComponent(data.error || 'oauth_failed'));
          return;
        }
        location.replace('/dashboard');
      } catch (e) {
        msgEl.textContent = 'Authorization failed. Redirecting back...';
        setTimeout(() => location.replace('/dashboard?auth_error=oauth_network_error'), 900);
      }
    })();
  </script>
</body>
</html>`;
}
let cachedRegistry = null;
let cachedRegistryAt = 0;

function loadCommandsRegistry() {
  const now = Date.now();
  if (cachedRegistry && (now - cachedRegistryAt) < 60000) return cachedRegistry;
  try {
    if (fs.existsSync(REGISTRY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8'));
      cachedRegistry = parsed;
      cachedRegistryAt = now;
      return parsed;
    }
  } catch (err) {
    console.error('[DASHBOARD API] Failed reading commands registry:', err.message);
  }
  return { totalCommands: 1143, categories: {} };
}

function getAllPublicCommands(client) {
  const reg = loadCommandsRegistry();
  const list = [];
  const seen = new Set();

  if (reg.categories && typeof reg.categories === 'object') {
    for (const [cat, items] of Object.entries(reg.categories)) {
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        const name = String(item.name || '').trim();
        if (!name || seen.has(`${cat}:${name}`)) continue;
        seen.add(`${cat}:${name}`);
        list.push({
          name,
          category: cat,
          description: item.description || item.desc || 'KIKI utility command',
          aliases: Array.isArray(item.aliases) ? item.aliases.slice(0, 6) : [],
          slash: item.slash || null
        });
      }
    }
  }

  // Merge any runtime prefix commands not in static registry
  if (client?.prefixCommands) {
    for (const [cmdName, cmd] of client.prefixCommands.entries()) {
      const canonical = cmd?.name || cmdName;
      const cat = cmd?.category || 'utility';
      if (!canonical || seen.has(`${cat}:${canonical}`)) continue;
      if (cmd?.name !== cmdName) continue; // skip alias duplicates
      seen.add(`${cat}:${canonical}`);
      list.push({
        name: canonical,
        category: cat,
        description: cmd?.data?.description || cmd?.description || 'KIKI command module',
        aliases: Array.isArray(cmd?.aliases) ? cmd.aliases.slice(0, 6) : [],
        slash: cmd?.data?.name ? `/${cmd.data.name}` : null
      });
    }
  }

  return list;
}

function getCategoryCounts(commands) {
  const counts = {};
  for (const c of commands) {
    counts[c.category] = (counts[c.category] || 0) + 1;
  }
  return counts;
}

function getPublicStats(client, req = null) {
  const cmds = getAllPublicCommands(client);
  const categories = getCategoryCounts(cmds);
  const guilds = client?.guilds?.cache;
  const guildList = guilds ? [...guilds.values()] : [];
  const guildCount = guildList.length;
  const userCount = guildList.reduce((sum, g) => sum + (g.memberCount || 0), 0);
  const botId = client?.user?.id || process.env.CLIENT_ID || '1571080458404503684';
  const baseUrl = DevAccess.getDashboardBaseUrl(req);

  return {
    botName: config.BOT_NAME || 'KIKI',
    version: config.BOT_VERSION || '2.2',
    tagline: config.BOT_TAGLINE || 'Gothic Utility & All-in-One Server Engine',
    prefix: config.PREFIX || '&',
    ready: Boolean(client?.isReady?.()),
    wsPing: client?.ws?.ping ?? 0,
    uptimeSec: Math.floor(process.uptime()),
    guildCount,
    userCount,
    totalCommands: Math.max(cmds.length, client?.totalCommands || 0, 1143),
    categoryCount: Object.keys(categories).length || 10,
    categories,
    inviteUrl: KIKI.getBotInviteUrl(botId),
    dashboardUrl: `${baseUrl}/dashboard`,
    avatarUrl: '/assets/kiki-avatar.png?v=3',
    bannerUrl: '/assets/kiki-banner.png?v=3'
  };
}

function serveFileWithType(res, filePath, contentType, cacheHeader = 'public, max-age=3600', req = null, extraHeaders = {}) {
  const isText = contentType.startsWith('text/') || contentType.includes('javascript') || contentType.includes('json');
  const entry = getCachedFileEntry(filePath, isText);
  if (!entry) return false;
  const useGzip = Boolean(isText && entry.gzip && acceptsGzip(req));
  const payload = useGzip ? entry.gzip : entry.raw;
  const headers = {
    'Content-Type': contentType,
    'Cache-Control': cacheHeader,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Content-Length': String(payload.length),
    ...extraHeaders
  };
  if (useGzip) {
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = 'Accept-Encoding';
  }
  res.writeHead(200, headers);
  res.end((req?.method || 'GET').toUpperCase() === 'HEAD' ? undefined : payload);
  return true;
}

function buildSessionCookie(req, tokenValue, maxAgeSec) {
  const isHttps = String(req.headers['x-forwarded-proto'] || '').toLowerCase().includes('https') || Boolean(process.env.RAILWAY_PUBLIC_DOMAIN);
  const parts = [
    `${DASH_COOKIE_NAME}=${encodeURIComponent(tokenValue)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function clearSessionCookie() {
  return `${DASH_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function createDashSession(userId, discordTag, avatarUrl = '') {
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const payload = Buffer.from(
    JSON.stringify({ uid: String(userId), tag: String(discordTag || userId), ava: String(avatarUrl || ''), exp }),
    'utf8'
  ).toString('base64url');
  return {
    cookieValue: DevSecrets.signPayload(payload),
    maxAgeSec: 7 * 24 * 60 * 60
  };
}

function verifyDashSession(rawCookie) {
  if (!rawCookie) return null;
  const payload = DevSecrets.verifySignedPayload(rawCookie);
  if (!payload) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed?.uid || !parsed?.exp || Date.now() > parsed.exp) return null;
    return {
      discordId: String(parsed.uid),
      discordTag: String(parsed.tag || parsed.uid),
      avatarUrl: String(parsed.ava || ''),
      expiresAt: parsed.exp
    };
  } catch {
    return null;
  }
}

function getOAuthClientId(client) {
  return process.env.CLIENT_ID || client?.user?.id || '1571080458404503684';
}

function hasDashboardOAuth(client) {
  const clientId = getOAuthClientId(client);
  const secret = DevAccess.getSecretFromEnvOrVault('DISCORD_CLIENT_SECRET', 'discordClientSecretEnc');
  return Boolean(clientId && secret);
}

function pruneDiscordVerifyChallenges() {
  const now = Date.now();
  for (const [token, rec] of DISCORD_VERIFY_CHALLENGES.entries()) {
    if (!rec || now > rec.expiresAt) {
      if (rec?.code) DISCORD_VERIFY_CODES.delete(rec.code);
      if (rec?.numericCode) DISCORD_VERIFY_CODES.delete(rec.numericCode);
      DISCORD_VERIFY_CHALLENGES.delete(token);
    }
  }
}

function completeDiscordVerifyCode(rawCode, discordUser) {
  pruneDiscordVerifyChallenges();
  if (!discordUser?.id) return { ok: false, error: 'Missing Discord user.' };

  let normalized = String(rawCode || '').trim().toUpperCase().replace(/\s+/g, '');
  if (/^\d{6}$/.test(normalized)) {
    normalized = `KIKI-${normalized}`;
  }
  const verifyToken = DISCORD_VERIFY_CODES.get(normalized);
  if (!verifyToken) {
    return { ok: false, error: 'Verification code nahi mila ya expire ho chuka hai. Dashboard se naya code generate karein.' };
  }

  const rec = DISCORD_VERIFY_CHALLENGES.get(verifyToken);
  if (!rec || Date.now() > rec.expiresAt) {
    DISCORD_VERIFY_CODES.delete(normalized);
    DISCORD_VERIFY_CHALLENGES.delete(verifyToken);
    return { ok: false, error: 'Verification code expire ho gaya hai. Dashboard se naya code generate karein.' };
  }
  if (rec.verifiedUser) {
    return { ok: false, error: 'Yeh code pehle hi verify ho chuka hai.' };
  }

  const discordTag = discordUser.discriminator && discordUser.discriminator !== '0'
    ? `${discordUser.username}#${discordUser.discriminator}`
    : (discordUser.tag || discordUser.username || String(discordUser.id));
  const avatarUrl = typeof discordUser.displayAvatarURL === 'function'
    ? discordUser.displayAvatarURL({ size: 128, extension: 'png' })
    : '';

  rec.verifiedUser = {
    discordId: String(discordUser.id),
    discordTag,
    avatarUrl
  };
  return { ok: true, discordTag };
}

const auditAdderCache = new Map(); // guildId -> { adderId, checkedAt }

async function resolveGuildAdder(guild, client) {
  if (!guild) return null;
  const cfg = KIKI.loadConfig();
  const saved = cfg.guilds?.[guild.id]?.added_by;
  if (saved) return String(saved);

  const cached = auditAdderCache.get(guild.id);
  if (cached && (Date.now() - cached.checkedAt) < 10 * 60 * 1000) {
    return cached.adderId;
  }

  let adderId = null;
  try {
    if (guild.members?.me?.permissions?.has(PermissionsBitField.Flags.ViewAuditLog)) {
      const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.BotAdd, limit: 25 }).catch(() => null);
      const botId = client?.user?.id || guild.members?.me?.id;
      const entry = logs?.entries?.find(e => e.target?.id === botId);
      if (entry?.executor?.id) {
        adderId = String(entry.executor.id);
        if (!cfg.guilds) cfg.guilds = {};
        if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
        cfg.guilds[guild.id].added_by = adderId;
        KIKI.saveConfig(cfg);
      }
    }
  } catch {}

  auditAdderCache.set(guild.id, { adderId, checkedAt: Date.now() });
  if (auditAdderCache.size > 1000) {
    const first = auditAdderCache.keys().next().value;
    if (first !== undefined) auditAdderCache.delete(first);
  }
  return adderId;
}

// Strict dashboard access rule:
// User MUST be an active member of the guild AND (Server Owner OR the user who added the bot).
async function canMemberAccessDashboardGuild(guild, userId, client) {
  if (!guild || !userId) return { allowed: false, owner: false, isServerOwner: false, isBotAdder: false };
  const uid = String(userId);

  const member = guild.members?.cache?.get(uid) || await guild.members?.fetch?.(uid).catch(() => null);
  if (!member) {
    return { allowed: false, owner: false, isServerOwner: false, isBotAdder: false };
  }

  const isServerOwner = String(guild.ownerId) === uid;
  const adderId = await resolveGuildAdder(guild, client);
  const isBotAdder = Boolean(adderId && String(adderId) === uid);

  if (!isServerOwner && !isBotAdder) {
    return { allowed: false, owner: false, isServerOwner: false, isBotAdder: false };
  }

  return {
    allowed: true,
    owner: isServerOwner || KIKI.isServerOrBotOwner(guild, uid),
    isServerOwner,
    isBotAdder
  };
}

async function resolveTargetUserForOtp(client, input) {
  const clean = String(input || '').trim().replace(/^@/, '');
  if (!clean) return null;

  // Direct ID
  if (/^\d{17,20}$/.test(clean)) {
    const u = client.users.cache.get(clean) || await client.users.fetch(clean).catch(() => null);
    if (u) return u;
  }

  // Username lookup across shared guilds
  const lower = clean.toLowerCase();
  for (const guild of client.guilds.cache.values()) {
    const found = guild.members.cache.find(m =>
      m.user?.username?.toLowerCase() === lower ||
      m.user?.tag?.toLowerCase() === lower ||
      m.displayName?.toLowerCase() === lower
    );
    if (found?.user) return found.user;
  }
  return null;
}

async function getAccessibleGuildsForUser(client, userId) {
  const results = [];
  if (!client?.guilds?.cache || !userId) return results;
  const cfg = KIKI.loadConfig();

  for (const guild of client.guilds.cache.values()) {
    const perm = await canMemberAccessDashboardGuild(guild, userId, client);
    if (perm.allowed) {
      results.push({
        ...buildSanitizedGuildConfig(guild, cfg),
        accessRole: perm.isServerOwner ? 'Owner' : 'Added Bot',
        isServerOwner: perm.isServerOwner,
        isBotAdder: perm.isBotAdder
      });
    }
  }
  return results;
}

function buildSanitizedGuildConfig(guild, cfg) {
  const gData = cfg.guilds?.[guild.id] || {};
  const antiModules = gData.antinuke_modules || cfg.antinuke_modules || {};
  const enabledShields = Object.values(antiModules).filter(Boolean).length;

  return {
    id: guild.id,
    name: guild.name,
    memberCount: guild.memberCount || 0,
    iconUrl: guild.iconURL({ size: 128, extension: 'png' }) || '/assets/kiki-avatar.png?v=3',
    summary: {
      masterAntinuke: Boolean(gData.master_antinuke ?? cfg.master_antinuke),
      antinuke: Boolean(gData.antinuke ?? cfg.antinuke),
      enabledShields,
      punishment: gData.punishment || cfg.punishment || 'ban',
      prefix: gData.prefix || cfg.prefix || config.PREFIX || '&',
      voiceMasterEnabled: Boolean(gData.voice_master_enabled ?? cfg.voice_master_enabled),
      deafMoverEnabled: Boolean(gData.deaf_mover_enabled ?? cfg.deaf_mover_enabled),
      deafTimeoutMinutes: Number(gData.deaf_timeout_minutes ?? cfg.deaf_timeout_minutes ?? 10),
      chatXpEnabled: Boolean(gData.chat_xp_enabled ?? cfg.chat_xp_enabled ?? true),
      chatLevelAlerts: Boolean(gData.chat_level_alerts ?? cfg.chat_level_alerts ?? true),
      levelStackRoles: Boolean(gData.level_stack_roles ?? cfg.level_stack_roles ?? true),
      levelRolesCount: Object.keys(gData.level_roles || cfg.level_roles || {}).length,
      musicEnabled: gData.music_enabled !== undefined ? Boolean(gData.music_enabled) : true
    }
  };
}

function buildEditableGuildDetails(guild, cfg, canOwnerControls) {
  const gData = cfg.guilds?.[guild.id] || {};
  const antiModules = { ...(cfg.antinuke_modules || {}), ...(gData.antinuke_modules || {}) };
  const chList = [...(guild.channels?.cache?.values() || [])];
  const roleList = [...(guild.roles?.cache?.values() || [])];

  const textChannels = chList
    .filter(c => c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement)
    .sort((a, b) => a.position - b.position)
    .map(c => ({ id: c.id, name: `#${c.name}` }));

  const voiceChannels = chList
    .filter(c => c.type === ChannelType.GuildVoice)
    .sort((a, b) => a.position - b.position)
    .map(c => ({ id: c.id, name: `🔊 ${c.name}` }));

  const categories = chList
    .filter(c => c.type === ChannelType.GuildCategory)
    .sort((a, b) => a.position - b.position)
    .map(c => ({ id: c.id, name: c.name }));

  const roles = roleList
    .filter(r => r.id !== guild.id && !r.managed)
    .sort((a, b) => b.position - a.position)
    .map(r => ({ id: r.id, name: `@${r.name}`, color: r.hexColor }));

  return {
    canOwnerControls,
    channels: { text: textChannels, voice: voiceChannels, categories },
    roles,
    musicState: MusicEngine.getGuildPlayerState(guild.id),
    settings: {
      prefix: gData.prefix || cfg.prefix || config.PREFIX || '&',
      antinuke: Boolean(gData.antinuke ?? cfg.antinuke),
      master_antinuke: Boolean(gData.master_antinuke ?? cfg.master_antinuke),
      punishment: gData.punishment || cfg.punishment || 'ban',
      antinuke_modules: antiModules,
      welcome_channel_id: gData.welcome_channel_id || cfg.welcome_channel_id || '',
      welcome_message: gData.welcome_message || '',
      leave_channel_id: gData.leave_channel_id || cfg.leave_channel_id || '',
      leave_message: gData.leave_message || '',
      autorole_id: gData.autorole_id || cfg.autorole_id || '',
      voice_master_enabled: Boolean(gData.voice_master_enabled ?? cfg.voice_master_enabled),
      voice_master_category_id: gData.voice_master_category_id || '',
      voice_master_channel_id: gData.voice_master_channel_id || '',
      voice_master_log_channel_id: gData.voice_master_log_channel_id || '',
      deaf_mover_enabled: Boolean(gData.deaf_mover_enabled ?? cfg.deaf_mover_enabled),
      deaf_afk_channel_id: gData.deaf_afk_channel_id || '',
      deaf_timeout_minutes: Number(gData.deaf_timeout_minutes ?? 10),
      deaf_bypass_users: Array.isArray(gData.deaf_bypass_users) ? gData.deaf_bypass_users : [],
      deaf_bypass_roles: Array.isArray(gData.deaf_bypass_roles) ? gData.deaf_bypass_roles : [],
      chat_xp_enabled: Boolean(gData.chat_xp_enabled ?? cfg.chat_xp_enabled ?? true),
      chat_level_alerts: Boolean(gData.chat_level_alerts ?? cfg.chat_level_alerts ?? true),
      chat_level_channel_id: gData.chat_level_channel_id || cfg.chat_level_channel_id || '',
      level_channel_id: gData.level_channel_id || cfg.level_channel_id || '',
      level_stack_roles: Boolean(gData.level_stack_roles ?? cfg.level_stack_roles ?? true),
      music_enabled: gData.music_enabled !== undefined ? Boolean(gData.music_enabled) : true,
      music_247_enabled: Boolean(gData.music_247_enabled),
      music_247_channel_id: gData.music_247_channel_id || '',
      music_autoplay: Boolean(gData.music_autoplay),
      music_default_volume: Number(gData.music_default_volume ?? 80),
      music_max_volume: Number(gData.music_max_volume ?? 200),
      music_default_loop: ['off', 'track', 'queue'].includes(gData.music_default_loop) ? gData.music_default_loop : 'off',
      music_dj_mode: gData.music_dj_mode !== undefined ? Boolean(gData.music_dj_mode) : Boolean(gData.music_dj_role_id || gData.music_dj_roles?.length),
      music_dj_roles: Array.isArray(gData.music_dj_roles) ? gData.music_dj_roles : (gData.music_dj_role_id ? [gData.music_dj_role_id] : []),
      music_dj_role_id: gData.music_dj_role_id || '',
      music_request_role_id: gData.music_request_role_id || '',
      music_allowed_channels: Array.isArray(gData.music_allowed_channels) ? gData.music_allowed_channels : [],
      music_lyrics_enabled: Boolean(gData.music_lyrics_enabled),
      music_lyrics_channel_id: gData.music_lyrics_channel_id || '',
      music_lyrics_synced: gData.music_lyrics_synced !== undefined ? Boolean(gData.music_lyrics_synced) : true,
      security_log_channel_id: gData.security_log_channel_id || cfg.security_log_channel_id || '',
      voice_log_channel_id: gData.voice_log_channel_id || cfg.voice_log_channel_id || '',
      chat_log_channel_id: gData.chat_log_channel_id || cfg.chat_log_channel_id || '',
      log_channel_id: gData.log_channel_id || cfg.log_channel_id || '',
      whitelist: Array.isArray(cfg.whitelist) ? cfg.whitelist : []
    }
  };
}

async function handlePublicOrDashboardRequest({ req, res, pathname, method, reqUrl, client, helpers }) {
  const { sendJson, readJsonBody, parseCookies, isRateLimited, ip } = helpers;

  // ── 1. Static Assets (Logo, Banner, Favicon, Stylesheet) ────────
  const isGetOrHead = method === 'GET' || method === 'HEAD';
  if (isGetOrHead && (pathname === '/assets/kiki-avatar.png' || pathname === '/favicon.png' || pathname === '/favicon.ico')) {
    if (serveFileWithType(res, path.join(ASSETS_DIR, 'kiki-avatar.png'), 'image/png', 'public, max-age=600, must-revalidate', req)) return true;
  }
  if (isGetOrHead && pathname === '/assets/kiki-banner.png') {
    if (serveFileWithType(res, path.join(ASSETS_DIR, 'kiki-banner.png'), 'image/png', 'public, max-age=600, must-revalidate', req)) return true;
  }
  if (isGetOrHead && pathname === '/styles/kiki.css') {
    if (serveFileWithType(res, path.join(PUBLIC_DIR, 'waguri-kiki.css'), 'text/css; charset=utf-8', 'public, max-age=600, must-revalidate', req)) return true;
  }
  if (isGetOrHead && pathname === '/styles/music-player.css') {
    if (serveFileWithType(res, path.join(PUBLIC_DIR, 'music-player.css'), 'text/css; charset=utf-8', 'public, max-age=300, must-revalidate', req)) return true;
  }
  if (isGetOrHead && pathname === '/styles/custom-theme.css') {
    if (serveFileWithType(res, path.join(PUBLIC_DIR, 'custom-theme.css'), 'text/css; charset=utf-8', 'public, max-age=300, must-revalidate', req)) return true;
  }
  if (isGetOrHead && pathname === '/scripts/music-player.js') {
    if (serveFileWithType(res, path.join(PUBLIC_DIR, 'music-player.js'), 'application/javascript; charset=utf-8', 'public, max-age=300, must-revalidate', req)) return true;
  }
  if (isGetOrHead && pathname === '/scripts/custom-theme.js') {
    if (serveFileWithType(res, path.join(PUBLIC_DIR, 'custom-theme.js'), 'application/javascript; charset=utf-8', 'public, max-age=300, must-revalidate', req)) return true;
  }
  if (isGetOrHead && pathname === '/scripts/corner-timer.js') {
    if (serveFileWithType(res, path.join(PUBLIC_DIR, 'corner-timer.js'), 'application/javascript; charset=utf-8', 'public, max-age=300, must-revalidate', req)) return true;
  }
  if (isGetOrHead && pathname === '/scripts/emoji-game.js') {
    if (serveFileWithType(res, path.join(PUBLIC_DIR, 'emoji-game.js'), 'application/javascript; charset=utf-8', 'public, max-age=300, must-revalidate', req)) return true;
  }
  if (isGetOrHead && (pathname === '/kiki-enhance.css' || pathname.startsWith('/kiki-enhance.css?'))) {
    if (serveFileWithType(res, path.join(PUBLIC_DIR, 'kiki-enhance.css'), 'text/css; charset=utf-8', 'public, max-age=300, must-revalidate', req)) return true;
  }
  if (isGetOrHead && (pathname === '/kiki-enhance.js' || pathname.startsWith('/kiki-enhance.js?'))) {
    if (serveFileWithType(res, path.join(PUBLIC_DIR, 'kiki-enhance.js'), 'application/javascript; charset=utf-8', 'public, max-age=300, must-revalidate', req)) return true;
  }

  // ── 2. Cloudflare Security Verification Gate (/verify & /api/verify/*) ──
  const turnstileCsp = "default-src 'self'; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; frame-src 'self' https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

  if (isGetOrHead && (pathname === '/verify' || pathname === '/verify/')) {
    const verifyHeaders = {
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': turnstileCsp
    };
    if (serveFileWithType(res, path.join(PUBLIC_DIR, 'verify.html'), 'text/html; charset=utf-8', 'no-store', req, verifyHeaders)) {
      return true;
    }
  }

  if (method === 'GET' && pathname === '/api/verify/config') {
    if (isRateLimited(`cfCfg:${ip}`, 60, 60000)) {
      return sendJson(res, 429, { error: 'Too many requests. Please wait a moment.' }), true;
    }
    const cookies = parseCookies(req);
    const { siteKey } = CloudflareVerify.getTurnstileKeys();
    const gateEnabled = CloudflareVerify.isGateEnabled();
    const ua = req.headers?.['user-agent'] || '';
    const alreadyVerified = !gateEnabled || CloudflareVerify.verifyGateCookie(cookies[CloudflareVerify.GATE_COOKIE_NAME], ip, ua);
    return sendJson(res, 200, {
      gateEnabled,
      mode: CloudflareVerify.isTurnstileConfigured() ? 'turnstile' : 'human',
      turnstileConfigured: CloudflareVerify.isTurnstileConfigured(),
      turnstileSiteKey: siteKey || null,
      siteKey: siteKey || null,
      alreadyVerified
    }), true;
  }

  if (method === 'POST' && pathname === '/api/verify/complete') {
    if (isRateLimited(`cfComplete:${ip}`, 35, 60000)) {
      return sendJson(res, 429, { error: 'Too many verification attempts. Please wait a minute.' }), true;
    }
    const body = await readJsonBody(req);
    const nextPath = CloudflareVerify.sanitizeNextPath(body.next || '/');
    const verified = await verifyHumanOrTurnstile(
      { turnstileToken: body.turnstileToken, humanToken: body.humanToken },
      ip,
      { consume: true, exhaust: true }
    );
    if (!verified.valid) {
      return sendJson(res, 403, { error: verified.error || 'Verification failed. Please try again.' }), true;
    }
    const cookieVal = CloudflareVerify.createGateCookieValue(ip, req.headers?.['user-agent'] || '');
    return sendJson(res, 200, {
      ok: true,
      via: verified.via,
      next: nextPath
    }, { 'Set-Cookie': CloudflareVerify.buildGateSetCookie(req, cookieVal) }), true;
  }

  // ── 3. Public Website Pages (Protected by Cloudflare Entry Gate) ──
  const pageMap = {
    '/': 'index.html',
    '/commands': 'commands.html',
    '/commands/': 'commands.html',
    '/dashboard': 'dashboard.html',
    '/dashboard/': 'dashboard.html',
    '/music': 'music.html',
    '/music/': 'music.html',
    '/player': 'music.html',
    '/player/': 'music.html',
    '/kiki-bot-dashboard': 'dashboard.html',
    '/kiki-bot-dashboard/': 'dashboard.html',
    '/panel': 'dashboard.html',
    '/login': 'dashboard.html',
    '/privacy': 'legal.html',
    '/terms': 'legal.html'
  };

  if (isGetOrHead && pageMap[pathname]) {
    if (CloudflareVerify.isGateEnabled()) {
      const cookies = parseCookies(req);
      const passCookie = cookies[CloudflareVerify.GATE_COOKIE_NAME];
      if (!CloudflareVerify.verifyGateCookie(passCookie, ip, req.headers?.['user-agent'] || '')) {
        const rawNext = `${pathname}${reqUrl.search || ''}`;
        const safeNext = CloudflareVerify.sanitizeNextPath(rawNext);
        res.writeHead(302, {
          Location: `/verify?next=${encodeURIComponent(safeNext)}`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        res.end();
        return true;
      }
    }

    const filePath = path.join(PUBLIC_DIR, pageMap[pathname]);
    const isDashPage = pageMap[pathname] === 'dashboard.html' || pageMap[pathname] === 'music.html';
    const pageHeaders = {
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Opener-Policy': isDashPage ? 'same-origin-allow-popups' : 'same-origin',
      'Content-Security-Policy': turnstileCsp
    };
    if (serveFileWithType(res, filePath, 'text/html; charset=utf-8', 'no-cache', req, pageHeaders)) {
      return true;
    }
  }

  // ── 3. Public Read-Only APIs (Cached against Flood) ─────────────
  if (isGetOrHead && pathname === '/api/public/timer') {
    return sendJson(res, 200, getServerTimerState(), { 'Cache-Control': 'no-store' }), true;
  }

  if (isGetOrHead && pathname === '/api/public/stats') {
    const now = Date.now();
    if (!cachedStatsEntry || (now - cachedStatsEntry.at) > 5000) {
      const statsObj = getPublicStats(client, req);
      const raw = Buffer.from(JSON.stringify(statsObj), 'utf8');
      cachedStatsEntry = { at: now, raw, gzip: zlib.gzipSync(raw, { level: 4 }) };
    }
    const useGzip = acceptsGzip(req);
    const out = useGzip ? cachedStatsEntry.gzip : cachedStatsEntry.raw;
    const hdrs = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=5',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      'Content-Length': String(out.length)
    };
    if (useGzip) {
      hdrs['Content-Encoding'] = 'gzip';
      hdrs['Vary'] = 'Accept-Encoding';
    }
    res.writeHead(200, hdrs);
    res.end(method === 'HEAD' ? undefined : out);
    return true;
  }

  if (isGetOrHead && pathname === '/api/public/commands') {
    const q = (reqUrl.searchParams.get('q') || '').trim().toLowerCase().slice(0, 64);
    const cat = (reqUrl.searchParams.get('category') || 'all').trim().toLowerCase().slice(0, 32);

    if (q && DdosShield.isSurgeActive() && isRateLimited(`cmdSearch:${ip}`, 12, 60000)) {
      return sendJson(res, 429, { error: 'Search temporarily rate-limited due to high traffic. Please wait a moment.' }), true;
    }

    const now = Date.now();
    if (!cachedPublicCommandsEntry || (now - cachedPublicCommandsEntry.at) > 30_000) {
      const all = getAllPublicCommands(client);
      const categories = getCategoryCounts(all);
      const fullPayload = {
        total: all.length,
        filteredTotal: all.length,
        prefix: config.PREFIX || '&',
        categories,
        commands: all
      };
      const raw = Buffer.from(JSON.stringify(fullPayload), 'utf8');
      cachedPublicCommandsEntry = {
        at: now,
        all,
        categories,
        raw,
        gzip: zlib.gzipSync(raw, { level: 5 })
      };
    }

    if (!q && (!cat || cat === 'all')) {
      const useGzip = acceptsGzip(req);
      const out = useGzip ? cachedPublicCommandsEntry.gzip : cachedPublicCommandsEntry.raw;
      const hdrs = {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=30',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
        'Content-Length': String(out.length)
      };
      if (useGzip) {
        hdrs['Content-Encoding'] = 'gzip';
        hdrs['Vary'] = 'Accept-Encoding';
      }
      res.writeHead(200, hdrs);
      res.end(method === 'HEAD' ? undefined : out);
      return true;
    }

    const all = cachedPublicCommandsEntry.all;
    let filtered = all;
    if (cat && cat !== 'all') {
      filtered = filtered.filter(c => c.category.toLowerCase() === cat);
    }
    if (q) {
      filtered = filtered.filter(c =>
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.aliases.some(a => a.toLowerCase().includes(q))
      );
    }

    return sendJson(res, 200, {
      total: all.length,
      filteredTotal: filtered.length,
      prefix: config.PREFIX || '&',
      categories: cachedPublicCommandsEntry.categories,
      commands: filtered
    }), true;
  }

  // ── 4. Strict Authenticated Dashboard APIs (/api/dashboard/*) ───
  if (pathname.startsWith('/api/dashboard/')) {
    const cookies = parseCookies(req);
    const session = verifyDashSession(cookies[DASH_COOKIE_NAME]);

    if (method === 'GET' && pathname === '/api/dashboard/me') {
      if (isRateLimited(`dashRead:${ip}`, 45, 60000)) {
        return sendJson(res, 429, { error: 'Too many requests. Please wait a moment.' }), true;
      }
      if (!session) {
        const { siteKey } = CloudflareVerify.getTurnstileKeys();
        return sendJson(res, 200, {
          authenticated: false,
          humanVerifyRequired: true,
          turnstileSiteKey: CloudflareVerify.isTurnstileConfigured() ? siteKey : null
        }), true;
      }
      const hasOAuthCodeFlow = hasDashboardOAuth(client);
      const botId = getOAuthClientId(client);
      const inviteUrl = KIKI.getBotInviteUrl(botId);
      const oauthRedirectUri = `${DevAccess.getDashboardBaseUrl(req)}/api/dashboard/auth/oauth/callback`;
      const accessibleGuilds = await getAccessibleGuildsForUser(client, session.discordId);
      return sendJson(res, 200, {
        authenticated: true,
        hasOAuth: Boolean(botId),
        oauthMode: hasOAuthCodeFlow ? 'code' : 'portal',
        oauthRedirectUri,
        humanVerifyRequired: true,
        botId,
        prefix: config.PREFIX || '&',
        user: {
          discordId: session.discordId,
          discordTag: session.discordTag,
          avatarUrl: session.avatarUrl || '/assets/kiki-avatar.png?v=3'
        },
        manageableGuildIds: accessibleGuilds.map(g => g.id),
        isGlobalOwner: config.OWNER_IDS.includes(session.discordId),
        inviteUrl
      }), true;
    }

    // Authenticated user's own servers (strictly filtered: joined + owner/bot-adder only)
    if (method === 'GET' && pathname === '/api/dashboard/guilds') {
      if (isRateLimited(`dashRead:${ip}`, 45, 60000)) {
        return sendJson(res, 429, { error: 'Too many requests. Please wait a moment.' }), true;
      }
      if (!session) {
        return sendJson(res, 401, { error: 'Connect Discord first to view your servers.' }), true;
      }
      const isGlobalOwner = config.OWNER_IDS.includes(session.discordId);
      const guilds = await getAccessibleGuildsForUser(client, session.discordId);
      const cfg2 = KIKI.loadConfig();
      const isWhitelisted2 = Array.isArray(cfg2.whitelist) && cfg2.whitelist.includes(session.discordId);
      let allBotGuilds;
      let memberGuilds = [];
      if (isGlobalOwner) {
        allBotGuilds = [...(client?.guilds?.cache?.values() || [])].map(g => ({
          ...buildSanitizedGuildConfig(g, cfg2),
          accessRole: 'Bot Owner',
          isServerOwner: false,
          isBotAdder: false
        })).sort((a, b) => (b.memberCount || 0) - (a.memberCount || 0));
      } else {
        const managedIds = new Set(guilds.map(g => g.id));
        for (const g of (client?.guilds?.cache?.values() || [])) {
          if (managedIds.has(g.id)) continue;
          if (isWhitelisted2 || g.members.cache.has(session.discordId)) {
            memberGuilds.push({
              ...buildSanitizedGuildConfig(g, cfg2),
              accessRole: isWhitelisted2 ? 'Whitelisted' : 'Member',
              memberView: !isWhitelisted2,
              isWhitelisted: isWhitelisted2
            });
          }
        }
      }
      return sendJson(res, 200, { guilds, memberGuilds, isGlobalOwner, isWhitelisted: isWhitelisted2, allBotGuilds }), true;
    }

    // ── Human Verification Endpoints (PNG Puzzle Slider & Security Code) ──
    if (method === 'GET' && pathname === '/api/dashboard/auth/human/challenge') {
      const challengeLimit = DdosShield.isSurgeActive() ? 15 : 45;
      if (isRateLimited(`humanChallenge:${ip}`, challengeLimit, 60000)) {
        return sendJson(res, 429, { error: 'Too many verification requests. Wait a moment.' }), true;
      }
      const mode = reqUrl.searchParams.get('mode') || 'slider';
      return sendJson(res, 200, HumanVerify.createChallenge(mode, ip)), true;
    }

    if (method === 'POST' && pathname === '/api/dashboard/auth/human/verify') {
      if (isRateLimited(`humanVerify:${ip}`, 45, 60000)) {
        return sendJson(res, 429, { error: 'Too many attempts. Wait a minute.' }), true;
      }
      const body = await readJsonBody(req);
      const out = HumanVerify.verifyChallenge(body, ip);
      if (!out.valid) {
        return sendJson(res, 400, { error: out.error, retryable: Boolean(out.retryable) }), true;
      }
      return sendJson(res, 200, {
        success: true,
        humanToken: out.humanToken,
        expiresInSec: out.expiresInSec
      }), true;
    }

    // ── Option A: Login / Verify via Discord Account (&verify code or OAuth2) ──
    if (method === 'POST' && pathname === '/api/dashboard/auth/discord-verify/start') {
      if (isRateLimited(`verifyStart:${ip}`, 10, 60000)) {
        return sendJson(res, 429, { error: 'Too many verification requests. Please wait a minute.' }), true;
      }
      const body = await readJsonBody(req);
      const hv = await verifyHumanOrTurnstile(
        { turnstileToken: body.turnstileToken, humanToken: body.humanToken },
        ip,
        { consume: true, exhaust: true }
      );
      if (!hv.valid) {
        return sendJson(res, 403, { error: hv.error, requireHumanVerify: true }), true;
      }

      pruneDiscordVerifyChallenges();
      evictMapToCap(DISCORD_VERIFY_CHALLENGES, MAX_CHALLENGE_MAP);
      const numericCode = String(crypto.randomInt(100000, 999999));
      const code = `KIKI-${numericCode}`;
      const verifyToken = DevSecrets.generateToken(24);
      const now = Date.now();
      const ttlMs = 5 * 60 * 1000;

      DISCORD_VERIFY_CHALLENGES.set(verifyToken, {
        code,
        numericCode,
        ipHash: DevSecrets.hashToken(String(ip || 'unknown')),
        createdAt: now,
        expiresAt: now + ttlMs,
        verifiedUser: null
      });
      DISCORD_VERIFY_CODES.set(code, verifyToken);

      const prefix = config.PREFIX || '&';
      return sendJson(res, 200, {
        success: true,
        verifyToken,
        code,
        commandHint: `${prefix}verify ${code}`,
        dmHint: `verify ${code}`,
        slashHint: `/verify code:${code}`,
        botId: getOAuthClientId(client),
        expiresInSec: Math.floor(ttlMs / 1000)
      }), true;
    }

    if (method === 'GET' && pathname === '/api/dashboard/auth/discord-verify/status') {
      if (isRateLimited(`verifyStatus:${ip}`, 40, 60000)) {
        return sendJson(res, 429, { error: 'Too many polling requests. Please wait a moment.' }), true;
      }
      pruneDiscordVerifyChallenges();
      const verifyToken = reqUrl.searchParams.get('token') || '';
      const rec = DISCORD_VERIFY_CHALLENGES.get(verifyToken);
      if (!rec || Date.now() > rec.expiresAt) {
        DISCORD_VERIFY_CHALLENGES.delete(verifyToken);
        return sendJson(res, 404, { error: 'Verification code expire ho chuka hai. Naya code generate karein.' }), true;
      }
      if (rec.ipHash !== DevSecrets.hashToken(String(ip || 'unknown'))) {
        return sendJson(res, 403, { error: 'Verification session mismatch.' }), true;
      }
      if (!rec.verifiedUser) {
        return sendJson(res, 200, {
          verified: false,
          pending: true,
          expiresInSec: Math.max(1, Math.ceil((rec.expiresAt - Date.now()) / 1000))
        }), true;
      }

      const vu = rec.verifiedUser;
      DISCORD_VERIFY_CODES.delete(rec.code);
      DISCORD_VERIFY_CHALLENGES.delete(verifyToken);

      const sess = createDashSession(vu.discordId, vu.discordTag, vu.avatarUrl);
      const accessible = await getAccessibleGuildsForUser(client, vu.discordId);
      return sendJson(res, 200, {
        verified: true,
        user: vu,
        manageableGuildIds: accessible.map(g => g.id)
      }, { 'Set-Cookie': buildSessionCookie(req, sess.cookieValue, sess.maxAgeSec) }), true;
    }

    // Discord OAuth2 Portal flow for Dashboard (Authorization Code when secret set, or Portal Token verified via /oauth2/@me)
    if (method === 'GET' && pathname === '/api/dashboard/auth/oauth/url') {
      if (isRateLimited(`oauthUrl:${ip}`, 20, 60000)) {
        return sendJson(res, 429, { error: 'Too many authorization requests. Please wait a minute.' }), true;
      }
      const humanToken = reqUrl.searchParams.get('humanToken') || '';
      const turnstileToken = reqUrl.searchParams.get('turnstileToken') || '';
      const hv = await verifyHumanOrTurnstile(
        { turnstileToken, humanToken },
        ip,
        { consume: true, exhaust: true }
      );
      if (!hv.valid) {
        return sendJson(res, 403, { error: hv.error, requireHumanVerify: true }), true;
      }

      const clientId = getOAuthClientId(client);
      const secret = DevAccess.getSecretFromEnvOrVault('DISCORD_CLIENT_SECRET', 'discordClientSecretEnc');
      const redirectUri = `${DevAccess.getDashboardBaseUrl(req)}/api/dashboard/auth/oauth/callback`;
      const state = DevSecrets.signPayload(
        Buffer.from(JSON.stringify({ ts: Date.now(), nonce: crypto.randomBytes(10).toString('hex') })).toString('base64url')
      );
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: secret ? 'code' : 'token',
        scope: 'identify guilds',
        state
      });
      return sendJson(res, 200, {
        url: `https://discord.com/oauth2/authorize?${params.toString()}`,
        mode: secret ? 'code' : 'portal',
        redirectUri
      }), true;
    }

    if (method === 'GET' && pathname === '/api/dashboard/auth/oauth/callback') {
      const oauthError = reqUrl.searchParams.get('error');
      if (oauthError) {
        res.writeHead(302, { Location: `/dashboard?auth_error=${encodeURIComponent(oauthError)}`, 'Cache-Control': 'no-store' });
        res.end();
        return true;
      }
      const code = reqUrl.searchParams.get('code');
      const state = reqUrl.searchParams.get('state');

      // Implicit OAuth2 Portal returns access_token in URL fragment (#access_token=...)
      if (!code) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        res.end(buildOAuthCallbackHandoffHtml());
        return true;
      }

      if (!state) return sendJson(res, 400, { error: 'Missing OAuth state.' }), true;
      const payloadB64 = DevSecrets.verifySignedPayload(state);
      if (!payloadB64) return sendJson(res, 400, { error: 'Invalid OAuth state.' }), true;
      try {
        const st = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
        if (!consumeOAuthNonce(st?.nonce, st?.ts)) {
          res.writeHead(302, { Location: '/dashboard?auth_error=oauth_expired', 'Cache-Control': 'no-store' });
          res.end();
          return true;
        }
      } catch {
        return sendJson(res, 400, { error: 'Malformed OAuth state.' }), true;
      }

      const clientId = getOAuthClientId(client);
      const clientSecret = DevAccess.getSecretFromEnvOrVault('DISCORD_CLIENT_SECRET', 'discordClientSecretEnc');
      const redirectUri = `${DevAccess.getDashboardBaseUrl(req)}/api/dashboard/auth/oauth/callback`;
      if (!clientSecret) {
        res.writeHead(302, { Location: '/dashboard?auth_error=oauth_not_configured', 'Cache-Control': 'no-store' });
        res.end();
        return true;
      }

      try {
        const tokenRes = await axios.post(
          'https://discord.com/api/oauth2/token',
          new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            grant_type: 'authorization_code',
            code: String(code),
            redirect_uri: redirectUri
          }).toString(),
          { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000 }
        );
        const userRes = await axios.get('https://discord.com/api/users/@me', {
          headers: { Authorization: `Bearer ${tokenRes.data.access_token}` },
          timeout: 10000
        });
        const dUser = userRes.data;
        const discordId = String(dUser.id);
        const discordTag = dUser.discriminator && dUser.discriminator !== '0'
          ? `${dUser.username}#${dUser.discriminator}`
          : dUser.username;
        const avatarUrl = dUser.avatar
          ? `https://cdn.discordapp.com/avatars/${discordId}/${dUser.avatar}.${String(dUser.avatar).startsWith('a_') ? 'gif' : 'png'}?size=128`
          : '';

        const sess = createDashSession(discordId, discordTag, avatarUrl);
        res.writeHead(302, {
          Location: '/dashboard',
          'Set-Cookie': buildSessionCookie(req, sess.cookieValue, sess.maxAgeSec),
          'Cache-Control': 'no-store'
        });
        res.end();
        return true;
      } catch (oauthErr) {
        console.error('[DASHBOARD OAUTH CALLBACK ERROR]', oauthErr?.response?.data || oauthErr.message);
        res.writeHead(302, { Location: '/dashboard?auth_error=oauth_failed', 'Cache-Control': 'no-store' });
        res.end();
        return true;
      }
    }

    if (method === 'POST' && pathname === '/api/dashboard/auth/oauth/complete') {
      if (isRateLimited(`oauthComplete:${ip}`, 15, 60000)) {
        return sendJson(res, 429, { error: 'Too many requests. Please wait a minute.' }), true;
      }
      const body = await readJsonBody(req);
      const accessToken = String(body.accessToken || '').trim();
      const state = String(body.state || '').trim();
      if (!accessToken || !state) {
        return sendJson(res, 400, { error: 'Missing Discord authorization token or state.' }), true;
      }
      const payloadB64 = DevSecrets.verifySignedPayload(state);
      if (!payloadB64) {
        return sendJson(res, 400, { error: 'Invalid Discord authorization state.' }), true;
      }
      try {
        const st = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
        if (!consumeOAuthNonce(st?.nonce, st?.ts)) {
          return sendJson(res, 401, { error: 'Discord authorization expired. Try again.' }), true;
        }
      } catch {
        return sendJson(res, 400, { error: 'Malformed authorization state.' }), true;
      }

      try {
        const oauthInfoRes = await axios.get('https://discord.com/api/v10/oauth2/@me', {
          headers: { Authorization: `Bearer ${accessToken}` },
          timeout: 10000
        });
        const oauthInfo = oauthInfoRes.data;
        const expectedAppId = String(getOAuthClientId(client));
        if (!oauthInfo?.application?.id || String(oauthInfo.application.id) !== expectedAppId || !oauthInfo?.user?.id) {
          return sendJson(res, 403, { error: 'Discord token does not match KIKI application.' }), true;
        }

        const dUser = oauthInfo.user;
        const discordId = String(dUser.id);
        const discordTag = dUser.discriminator && dUser.discriminator !== '0'
          ? `${dUser.username}#${dUser.discriminator}`
          : dUser.username;
        const avatarUrl = dUser.avatar
          ? `https://cdn.discordapp.com/avatars/${discordId}/${dUser.avatar}.${String(dUser.avatar).startsWith('a_') ? 'gif' : 'png'}?size=128`
          : '';

        const sess = createDashSession(discordId, discordTag, avatarUrl);
        return sendJson(res, 200, {
          success: true,
          user: { discordId, discordTag, avatarUrl }
        }, { 'Set-Cookie': buildSessionCookie(req, sess.cookieValue, sess.maxAgeSec) }), true;
      } catch (err) {
        console.error('[DASHBOARD OAUTH COMPLETE ERROR]', err?.response?.data || err.message);
        return sendJson(res, 401, { error: 'Could not verify Discord OAuth2 authorization token.' }), true;
      }
    }

    // ── Option B: Login with User ID / Username (Bot DM OTP) ──────────────
    if (method === 'POST' && pathname === '/api/dashboard/auth/send-otp') {
      if (isRateLimited(`sendOtp:${ip}`, 6, 60000)) {
        return sendJson(res, 429, { error: 'Too many requests. Please wait a minute.' }), true;
      }
      const body = await readJsonBody(req);
      const hvCheck = await verifyHumanOrTurnstile(
        { turnstileToken: body.turnstileToken, humanToken: body.humanToken },
        ip,
        { consume: false }
      );
      if (!hvCheck.valid) {
        return sendJson(res, 403, { error: hvCheck.error, requireHumanVerify: true }), true;
      }

      const user = await resolveTargetUserForOtp(client, body.identifier);
      if (!user) {
        if (hvCheck.via === 'turnstile') {
          return sendJson(res, 404, {
            error: 'Discord user nahi mila! Apna Discord User ID ya exact username dalein (server me KIKI ke sath hona chahiye).',
            requireHumanVerify: true
          }), true;
        }
        const retryState = HumanVerify.verifyAndUseHumanToken(body.humanToken, ip, { consume: true, exhaust: false });
        return sendJson(res, 404, {
          error: 'Discord user nahi mila! Apna Discord User ID ya exact username dalein (server me KIKI ke sath hona chahiye).',
          requireHumanVerify: retryState.remainingUses <= 0
        }), true;
      }

      const nowOtp = Date.now();
      let cd = OTP_COOLDOWNS.get(user.id);
      if (cd?.lockedUntil && nowOtp < cd.lockedUntil) {
        const minsLeft = Math.max(1, Math.ceil((cd.lockedUntil - nowOtp) / 60000));
        return sendJson(res, 429, { error: `Too many failed OTP attempts for this account. Try again in ${minsLeft} minute(s).` }), true;
      }
      if (cd?.lastSentAt && (nowOtp - cd.lastSentAt) < 60_000) {
        const waitSec = Math.max(1, Math.ceil((60_000 - (nowOtp - cd.lastSentAt)) / 1000));
        return sendJson(res, 429, { error: `Please wait ${waitSec}s before requesting another OTP.` }), true;
      }
      if (!cd || nowOtp > cd.windowResetAt) {
        evictMapToCap(OTP_COOLDOWNS, MAX_CHALLENGE_MAP);
        cd = { lastSentAt: 0, sentCount: 0, windowResetAt: nowOtp + 15 * 60_000, lockedUntil: 0 };
      }
      if (cd.sentCount >= 3) {
        return sendJson(res, 429, { error: 'Maximum OTP send limit reached for this account. Please wait 15 minutes.' }), true;
      }

      const accessible = await getAccessibleGuildsForUser(client, user.id);
      if (accessible.length === 0) {
        HumanVerify.verifyAndUseHumanToken(body.humanToken, ip, { consume: true, exhaust: true });
        return sendJson(res, 403, { error: 'Aap aise kisi server me joined nahi hain jisme aap Owner hon ya aapne KIKI bot add kiya ho.' }), true;
      }

      const code = generateStrongOtp(8);
      const otpNonce = crypto.randomBytes(12).toString('hex');
      const otpExpiresAt = nowOtp + 3 * 60 * 1000;
      const avatarUrl = typeof user.displayAvatarURL === 'function'
        ? user.displayAvatarURL({ size: 128, extension: 'png' })
        : '';
      for (const [k, rec] of OTP_CHALLENGES.entries()) {
        if (!rec || nowOtp > rec.expiresAt) OTP_CHALLENGES.delete(k);
      }
      evictMapToCap(OTP_CHALLENGES, MAX_CHALLENGE_MAP);
      OTP_CHALLENGES.set(user.id, {
        codeHash: DevSecrets.hashToken(`${user.id}:${code}`),
        nonce: otpNonce,
        ipHash: DevSecrets.hashToken(String(ip || 'unknown')),
        expiresAt: otpExpiresAt,
        attempts: 0,
        discordTag: user.tag || user.username,
        avatarUrl
      });

      cd.lastSentAt = nowOtp;
      cd.sentCount += 1;
      OTP_COOLDOWNS.set(user.id, cd);

      try {
        await user.send({
          content:
            `🔮 **KIKI Dashboard Verification Code**\n` +
            `Your one-time login code is: **\`${code}\`**\n` +
            `*(Expires in 3 minutes • Your Owned/Added Servers: ${accessible.length})*`
        });
      } catch (e) {
        OTP_CHALLENGES.delete(user.id);
        return sendJson(res, 400, { error: 'Aapke Discord DMs band (closed) hain! Server privacy settings me DMs allow karein ya "Verify Discord Account" tab use karein.' }), true;
      }

      // Consume the human pass cleanly once OTP is dispatched
      HumanVerify.verifyAndUseHumanToken(body.humanToken, ip, { consume: true, exhaust: true });

      const otpToken = DevSecrets.signPayload(
        Buffer.from(JSON.stringify({ uid: user.id, nonce: otpNonce, exp: otpExpiresAt })).toString('base64url')
      );

      return sendJson(res, 200, {
        success: true,
        userId: user.id,
        otpToken,
        discordTag: user.tag || user.username,
        message: `8-character verification code sent to ${user.tag || user.username} via Discord DM (valid 3 min)!`
      }), true;
    }

    if (method === 'POST' && pathname === '/api/dashboard/auth/verify-otp') {
      if (isRateLimited(`verifyOtpIp:${ip}`, 5, 60000)) {
        return sendJson(res, 429, { error: 'Too many OTP attempts from this network. Wait a minute.' }), true;
      }
      const body = await readJsonBody(req);
      const userId = String(body.userId || '').trim();
      const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const otpToken = String(body.otpToken || '').trim();

      if (!/^\d{17,20}$/.test(userId)) {
        return sendJson(res, 400, { error: 'Invalid user identifier.' }), true;
      }

      const nowVerify = Date.now();
      const cd = OTP_COOLDOWNS.get(userId);
      if (cd?.lockedUntil && nowVerify < cd.lockedUntil) {
        const minsLeft = Math.max(1, Math.ceil((cd.lockedUntil - nowVerify) / 60000));
        return sendJson(res, 429, { error: `OTP locked due to failed attempts. Wait ${minsLeft} minute(s).` }), true;
      }

      if (isRateLimited(`verifyOtpUser:${userId}`, 4, 5 * 60_000)) {
        return sendJson(res, 429, { error: 'Too many OTP verification attempts for this user. Wait 5 minutes.' }), true;
      }

      // Require server-signed otpToken issued by /send-otp (prevents blind verify-otp probing)
      const tokenPayloadB64 = DevSecrets.verifySignedPayload(otpToken);
      if (!tokenPayloadB64) {
        return sendJson(res, 403, { error: 'Missing or invalid OTP session token. Request a fresh OTP.' }), true;
      }
      let tokenData = null;
      try {
        tokenData = JSON.parse(Buffer.from(tokenPayloadB64, 'base64url').toString('utf8'));
      } catch {
        return sendJson(res, 403, { error: 'Malformed OTP session token.' }), true;
      }
      if (String(tokenData?.uid) !== userId || !tokenData?.nonce || nowVerify > Number(tokenData?.exp || 0)) {
        return sendJson(res, 401, { error: 'OTP session expired or mismatched. Request a new code.' }), true;
      }

      const rec = OTP_CHALLENGES.get(userId);
      if (!rec || nowVerify > rec.expiresAt || !DevSecrets.safeEqual(rec.nonce, tokenData.nonce)) {
        OTP_CHALLENGES.delete(userId);
        return sendJson(res, 401, { error: 'OTP expired or invalid. Request a new code.' }), true;
      }
      if (rec.ipHash && rec.ipHash !== DevSecrets.hashToken(String(ip || 'unknown'))) {
        return sendJson(res, 403, { error: 'Network changed during OTP verification. Request a new code.' }), true;
      }

      rec.attempts++;
      const expected = DevSecrets.hashToken(`${userId}:${code}`);
      if (!code || !DevSecrets.safeEqual(rec.codeHash, expected)) {
        if (rec.attempts >= 3) {
          OTP_CHALLENGES.delete(userId);
          evictMapToCap(OTP_COOLDOWNS, MAX_CHALLENGE_MAP);
          const curCd = OTP_COOLDOWNS.get(userId) || { lastSentAt: nowVerify, sentCount: 1, windowResetAt: nowVerify + 15 * 60_000, lockedUntil: 0 };
          curCd.lockedUntil = nowVerify + 15 * 60_000;
          OTP_COOLDOWNS.set(userId, curCd);
          return sendJson(res, 429, { error: '3 wrong OTP attempts. Account OTP locked for 15 minutes.' }), true;
        }
        return sendJson(res, 401, { error: `Galat verification code! (${3 - rec.attempts} attempt(s) left)` }), true;
      }

      OTP_CHALLENGES.delete(userId);
      OTP_COOLDOWNS.delete(userId);
      const sess = createDashSession(userId, rec.discordTag, rec.avatarUrl || '');
      const accessible = await getAccessibleGuildsForUser(client, userId);

      return sendJson(res, 200, {
        success: true,
        user: { discordId: userId, discordTag: rec.discordTag, avatarUrl: rec.avatarUrl || '/assets/kiki-avatar.png?v=3' },
        manageableGuildIds: accessible.map(g => g.id)
      }, { 'Set-Cookie': buildSessionCookie(req, sess.cookieValue, sess.maxAgeSec) }), true;
    }

    if (method === 'POST' && pathname === '/api/dashboard/auth/logout') {
      return sendJson(res, 200, { success: true }, { 'Set-Cookie': clearSessionCookie() }), true;
    }

    // ── Owner Emergency Backup Login ──
    // Set OWNER_BACKUP_TOKEN env var on Railway to enable.
    // Usage: GET /api/backup-login?token=YOUR_TOKEN
    // Grants 24h owner session, then redirects to /dashboard
    if (isGetOrHead && pathname === '/api/backup-login') {
      const backupToken = process.env.OWNER_BACKUP_TOKEN;
      if (!backupToken) {
        return sendJson(res, 404, { error: 'Not found.' }), true;
      }
      const supplied = reqUrl.searchParams.get('token') || '';
      if (!DevSecrets.safeEqual(supplied, backupToken)) {
        return sendJson(res, 403, { error: 'Invalid token.' }), true;
      }
      const ownerId = process.env.OWNER_ID || '989411027798089778';
      const payload = Buffer.from(
        JSON.stringify({ uid: ownerId, tag: 'rrealrashgula', ava: '', exp: Date.now() + 24 * 60 * 60 * 1000, backup: true }),
        'utf8'
      ).toString('base64url');
      const cookieValue = DevSecrets.signPayload(payload);
      res.writeHead(302, {
        Location: '/dashboard',
        'Set-Cookie': buildSessionCookie(req, cookieValue, 24 * 60 * 60),
        'Cache-Control': 'no-store'
      });
      res.end();
      return true;
    }

    // Curated SFW Custom Theme Wallpaper Gallery (10 categories x up to 100 images)
    if (method === 'GET' && pathname === '/api/dashboard/theme-gallery') {
      if (!session) {
        return sendJson(res, 401, { error: 'Please connect Discord first to browse theme wallpapers.' }), true;
      }
      if (isRateLimited(`themeGal:${ip}`, 50, 60000)) {
        return sendJson(res, 429, { error: 'Too many gallery requests. Please wait a moment.' }), true;
      }
      const cat = reqUrl.searchParams.get('category') || 'anime';
      const page = reqUrl.searchParams.get('page') || '1';
      try {
        const result = await ThemeGallery.fetchGalleryPage(cat, page);
        return sendJson(res, 200, {
          categories: ThemeGallery.getCategories(),
          ...result
        }), true;
      } catch (err) {
        return sendJson(res, 502, {
          error: 'Could not reach wallpaper gallery right now. Please try again in a moment.',
          categories: ThemeGallery.getCategories(),
          items: []
        }), true;
      }
    }

    // Compact Sidebar Emoji Prediction Game (Synced to existing 60s Server Timer)
    if (method === 'GET' && pathname === '/api/dashboard/emoji-game/state') {
      if (!session) {
        return sendJson(res, 401, { error: 'Please connect Discord first to play Emoji Predict.' }), true;
      }
      if (isRateLimited(`emojiState:${ip}`, 45, 60000)) {
        return sendJson(res, 429, { error: 'Too many requests. Please wait a moment.' }), true;
      }
      EmojiPredictionGame.configure({ client, getTimerState: getServerTimerState });
      const usernameParam = reqUrl.searchParams.get('username') || '';
      const state = await EmojiPredictionGame.getGameState(client, {
        username: usernameParam,
        sessionUser: session
      });
      return sendJson(res, 200, state, { 'Cache-Control': 'no-store' }), true;
    }

    if (method === 'POST' && pathname === '/api/dashboard/emoji-game/predict') {
      if (!session) {
        return sendJson(res, 401, { error: 'Please connect Discord first to submit prediction.' }), true;
      }
      if (isRateLimited(`emojiPredict:${ip}`, 15, 60000)) {
        return sendJson(res, 429, { error: 'Too many submissions. Please wait a moment.' }), true;
      }
      EmojiPredictionGame.configure({ client, getTimerState: getServerTimerState });
      const body = await readJsonBody(req);
      const out = await EmojiPredictionGame.submitPrediction(client, {
        username: body.username,
        emojiId: body.emojiId,
        roundNumber: body.roundNumber ?? null,
        sessionUser: session
      });
      return sendJson(res, out.status || (out.ok ? 200 : 400), out, { 'Cache-Control': 'no-store' }), true;
    }

    // Strict allowlist same-origin image proxy for adaptive canvas color extraction
    if (method === 'GET' && pathname === '/api/dashboard/theme-image') {
      if (!session) {
        return sendJson(res, 401, { error: 'Unauthorized' }), true;
      }
      if (isRateLimited(`themeImg:${ip}`, 30, 60000)) {
        return sendJson(res, 429, { error: 'Rate limited' }), true;
      }
      const imgUrl = reqUrl.searchParams.get('url') || '';
      try {
        const fetched = await ThemeGallery.fetchAllowedThemeImage(imgUrl);
        res.writeHead(200, {
          'Content-Type': fetched.contentType,
          'Content-Length': String(fetched.buffer.length),
          'Cache-Control': 'public, max-age=86400',
          'X-Content-Type-Options': 'nosniff'
        });
        res.end(fetched.buffer);
        return true;
      } catch (err) {
        return sendJson(res, 400, { error: err.message || 'Invalid theme image URL' }), true;
      }
    }

    // Match /api/dashboard/guild/:guildId(/settings|/music|/music/lyrics)?
    const guildMatch = pathname.match(/^\/api\/dashboard\/guild\/(\d{17,20})(?:\/(settings|music\/lyrics|music))?$/);
    if (guildMatch) {
      if (!session) {
        return sendJson(res, 401, { error: 'Please connect Discord first to access server dashboard.' }), true;
      }

      const guildId = guildMatch[1];
      const subAction = guildMatch[2] || null;
      const guild = client?.guilds?.cache?.get(guildId);
      if (!guild) return sendJson(res, 404, { error: 'Server not found or bot is not in this server.' }), true;

      const isGlobalOwner = config.OWNER_IDS.includes(session.discordId);
      let perm;
      if (isGlobalOwner) {
        perm = { allowed: true, owner: true, isServerOwner: false, isBotAdder: false };
      } else {
        perm = await canMemberAccessDashboardGuild(guild, session.discordId, client);
        if (!perm.allowed) {
          const cfgCheck = KIKI.loadConfig();
          const isWhitelisted = Array.isArray(cfgCheck.whitelist) && cfgCheck.whitelist.includes(session.discordId);
          if (isWhitelisted) {
            perm = { allowed: true, owner: false, isServerOwner: false, isBotAdder: false, isWhitelisted: true };
          } else {
            const isMember = guild.members.cache.has(session.discordId);
            if (!isMember) return sendJson(res, 403, { error: 'Access Denied: You are not a member of this server.' }), true;
            if (method === 'GET' && !subAction) {
              const cfgMv = KIKI.loadConfig();
              return sendJson(res, 200, {
                memberView: true,
                guild: buildSanitizedGuildConfig(guild, cfgMv),
                perm: { allowed: false, memberView: true }
              }), true;
            }
            return sendJson(res, 403, { error: 'Read-only access. You cannot modify server settings.' }), true;
          }
        }
      }

      if (method === 'GET' && !subAction) {
        const cfg = KIKI.loadConfig();
        const summary = buildSanitizedGuildConfig(guild, cfg);
        return sendJson(res, 200, {
          authenticated: true,
          editable: true,
          guild: {
            ...summary,
            accessRole: perm.isServerOwner ? 'Owner' : 'Added Bot'
          },
          ...buildEditableGuildDetails(guild, cfg, perm.owner)
        }), true;
      }

      if (method === 'GET' && subAction === 'music') {
        return sendJson(res, 200, {
          success: true,
          musicState: MusicEngine.getGuildPlayerState(guild.id)
        }), true;
      }

      if (method === 'GET' && subAction === 'music/lyrics') {
        const lyr = await MusicEngine.getLyrics(guild.id);
        return sendJson(res, 200, lyr), true;
      }

      if (method === 'POST' && subAction === 'music') {
        const body = await readJsonBody(req);
        const action = String(body.action || '').toLowerCase();

        if (action === 'play' || action === 'playnext') {
          const query = String(body.query || '').trim();
          if (!query) return sendJson(res, 400, { error: 'Enter a song name or YouTube / Spotify / SoundCloud / Audio URL.' }), true;

          const member = guild.members.cache.get(session.discordId) || await guild.members.fetch(session.discordId).catch(() => null);
          const mCfg = MusicEngine.getGuildMusicConfig(guild.id);
          let targetVc = null;
          if (mCfg.stay247Enabled && mCfg.lockedChannelId) {
            targetVc = MusicEngine.getLockedVoiceChannel(guild);
            if (!targetVc) {
              return sendJson(res, 400, { error: '24/7 locked voice channel not found in server.' }), true;
            }
          } else {
            if (body.voiceChannelId) {
              targetVc = guild.channels.cache.get(String(body.voiceChannelId));
            }
            if (!targetVc && member?.voice?.channel) {
              targetVc = member.voice.channel;
            }
          }
          if (!targetVc || (targetVc.type !== ChannelType.GuildVoice && targetVc.type !== ChannelType.GuildStageVoice)) {
            return sendJson(res, 400, { error: 'Select a Voice Channel or join one in Discord first!' }), true;
          }

          try {
            const out = await MusicEngine.play(guild, targetVc, null, query, { id: session.discordId, tag: session.discordTag }, { playNext: action === 'playnext' });
            const msg = out.playlistInfo
              ? `Imported ${out.tracksAdded} songs from "${out.playlistInfo.name}"`
              : out.status === 'queued'
                ? `${action === 'playnext' ? 'Playing Next' : 'Queued'}: ${out.track.title}`
                : `Playing: ${out.track.title} in ${targetVc.name}`;
            return sendJson(res, 200, {
              success: true,
              message: msg,
              tracksAdded: out.tracksAdded || 1,
              playlistInfo: out.playlistInfo || null,
              musicState: MusicEngine.getGuildPlayerState(guild.id)
            }), true;
          } catch (err) {
            return sendJson(res, 400, { error: err.message || 'Could not play requested media.' }), true;
          }
        }

        let actionMsg = 'Music player updated!';
        if (action === 'toggle') {
          const paused = MusicEngine.togglePause(guild.id);
          actionMsg = paused ? 'Paused playback' : 'Resumed playback';
        } else if (action === 'pause') {
          MusicEngine.pause(guild.id);
          actionMsg = 'Paused playback';
        } else if (action === 'resume') {
          MusicEngine.resume(guild.id);
          actionMsg = 'Resumed playback';
        } else if (action === 'skip') {
          const sk = MusicEngine.skip(guild.id);
          actionMsg = sk ? `Skipped: ${sk.title}` : 'Skipped track';
        } else if (action === 'previous') {
          const prev = await MusicEngine.previous(guild.id).catch(() => null);
          if (!prev) return sendJson(res, 400, { error: 'No previous song in history.' }), true;
          actionMsg = `Playing previous: ${prev.title}`;
        } else if (action === 'stop') {
          MusicEngine.destroyQueue(guild.id);
          actionMsg = 'Stopped playback';
        } else if (action === 'disconnect') {
          const dc = MusicEngine.disconnect(guild.id, { disable247: Boolean(body.disable247) });
          if (!dc.disconnected) {
            return sendJson(res, 400, { error: '24/7 VC Lock is active. Disable 24/7 mode in Settings to disconnect.' }), true;
          }
          actionMsg = 'Disconnected from Voice Channel';
        } else if (action === 'shuffle') {
          const cnt = MusicEngine.shuffle(guild.id);
          actionMsg = `Shuffled ${cnt} queued tracks`;
        } else if (action === 'loop') {
          const mode = MusicEngine.setLoop(guild.id, body.mode || null);
          actionMsg = `Loop: ${(mode || 'off').toUpperCase()}`;
        } else if (action === 'volume') {
          const vol = MusicEngine.setVolume(guild.id, body.volume);
          actionMsg = `Volume set to ${vol ?? 0}%`;
        } else if (action === 'seek') {
          const jumped = await MusicEngine.seek(guild.id, body.seconds).catch(() => null);
          if (jumped === null) return sendJson(res, 400, { error: 'Cannot seek right now.' }), true;
          actionMsg = `Seeked to ${Math.floor(jumped / 60)}:${String(jumped % 60).padStart(2, '0')}`;
        } else if (action === 'seekforward' || action === 'seekbackward') {
          const delta = action === 'seekforward' ? Number(body.delta || 15) : -Math.abs(Number(body.delta || 15));
          const jumped = await MusicEngine.seekRelative(guild.id, delta).catch(() => null);
          if (jumped === null) return sendJson(res, 400, { error: 'Cannot seek right now.' }), true;
          actionMsg = `Seeked to ${Math.floor(jumped / 60)}:${String(jumped % 60).padStart(2, '0')}`;
        } else if (action === 'postlyrics') {
          const q = MusicEngine.getQueue(guild.id);
          if (!q?.current) return sendJson(res, 400, { error: 'No track currently playing.' }), true;
          const out = await AutoLyrics.onTrackStart(guild, q.current, () => MusicEngine.getPositionSeconds(q), { force: true });
          if (!out.posted) return sendJson(res, 400, { error: out.reason || 'Lyrics channel not configured or disabled.' }), true;
          actionMsg = 'Posted lyrics to configured Lyrics Channel';
        } else if (action === 'autoplay') {
          const ap = MusicEngine.setAutoplay(guild.id, typeof body.enabled === 'boolean' ? body.enabled : null);
          actionMsg = ap ? 'Autoplay enabled' : 'Autoplay disabled';
        } else if (action === 'remove') {
          const rem = MusicEngine.removeTrack(guild.id, body.index);
          if (!rem) return sendJson(res, 400, { error: 'Track not found at queue index.' }), true;
          actionMsg = `Removed: ${rem.title}`;
        } else if (action === 'clear') {
          const cleared = MusicEngine.clearQueue(guild.id);
          actionMsg = `Cleared ${cleared} upcoming tracks`;
        } else if (action === 'move') {
          const moved = MusicEngine.moveTrack(guild.id, body.fromIndex, body.toIndex);
          if (!moved) return sendJson(res, 400, { error: 'Invalid queue indices.' }), true;
          actionMsg = 'Queue order updated';
        } else if (action === 'promote') {
          const promoted = MusicEngine.promoteTrack(guild.id, body.index);
          if (!promoted) return sendJson(res, 400, { error: 'Invalid queue index.' }), true;
          actionMsg = 'Moved track to Play Next';
        } else {
          return sendJson(res, 400, { error: 'Unknown music action.' }), true;
        }

        return sendJson(res, 200, {
          success: true,
          message: actionMsg,
          musicState: MusicEngine.getGuildPlayerState(guild.id)
        }), true;
      }

      if (method === 'POST' && subAction === 'settings') {

        const body = await readJsonBody(req);
        const cfg = KIKI.loadConfig();
        if (!cfg.guilds) cfg.guilds = {};
        if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
        const gData = cfg.guilds[guild.id];

        // Basic prefix & modules
        if (typeof body.prefix === 'string' && body.prefix.trim() && body.prefix.trim().length <= 5) {
          gData.prefix = body.prefix.trim();
        }
        const channelFields = [
          'welcome_channel_id', 'leave_channel_id', 'autorole_id',
          'voice_master_category_id', 'voice_master_channel_id', 'voice_master_log_channel_id',
          'deaf_afk_channel_id', 'chat_level_channel_id', 'level_channel_id', 'music_dj_role_id', 'music_request_role_id',
          'music_lyrics_channel_id', 'security_log_channel_id', 'voice_log_channel_id', 'chat_log_channel_id', 'log_channel_id'
        ];
        for (const f of channelFields) {
          if (body[f] !== undefined) {
            gData[f] = body[f] ? String(body[f]).trim() : null;
          }
        }
        if (typeof body.welcome_message === 'string') gData.welcome_message = body.welcome_message.slice(0, 1000);
        if (typeof body.leave_message === 'string') gData.leave_message = body.leave_message.slice(0, 1000);

        const boolFields = [
          'voice_master_enabled', 'deaf_mover_enabled', 'music_enabled', 'music_247_enabled', 'music_autoplay',
          'music_dj_mode', 'music_lyrics_enabled', 'music_lyrics_synced',
          'chat_xp_enabled', 'chat_level_alerts', 'level_stack_roles'
        ];
        for (const bf of boolFields) {
          if (typeof body[bf] === 'boolean') gData[bf] = body[bf];
        }
        if (typeof body.music_autoplay === 'boolean') {
          MusicEngine.setAutoplay(guild.id, body.music_autoplay);
        }
        if (body.music_lyrics_enabled === false) {
          AutoLyrics.cleanupMessages(guild.id).catch(() => {});
        }
        if (body.music_247_channel_id !== undefined) {
          gData.music_247_channel_id = body.music_247_channel_id ? String(body.music_247_channel_id).trim() : null;
        }
        if (gData.music_247_enabled && gData.music_247_channel_id) {
          MusicEngine.join247Channel(guild).catch(() => {});
        } else if (body.music_247_enabled === false) {
          MusicEngine.destroyQueue(guild.id, { forceLeave: true });
        }
        if (body.music_max_volume !== undefined) {
          const parsedMax = parseInt(body.music_max_volume, 10);
          gData.music_max_volume = Number.isFinite(parsedMax) ? Math.max(50, Math.min(200, parsedMax)) : 200;
        }
        if (body.music_default_volume !== undefined) {
          const parsedVol = parseInt(body.music_default_volume, 10);
          const cap = gData.music_max_volume || 200;
          gData.music_default_volume = Number.isFinite(parsedVol) ? Math.max(0, Math.min(cap, parsedVol)) : 80;
        }
        if (['off', 'track', 'queue'].includes(body.music_default_loop)) {
          gData.music_default_loop = body.music_default_loop;
        }
        if (Array.isArray(body.music_dj_roles)) {
          gData.music_dj_roles = [...new Set(body.music_dj_roles.map(String).filter(id => /^\d{17,20}$/.test(id)))];
          gData.music_dj_role_id = gData.music_dj_roles[0] || '';
        }
        if (Array.isArray(body.music_allowed_channels)) {
          gData.music_allowed_channels = [...new Set(body.music_allowed_channels.map(String).filter(id => /^\d{17,20}$/.test(id)))];
        }

        if (body.deaf_timeout_minutes !== undefined) {
          const mins = Math.max(1, Math.min(60, parseInt(body.deaf_timeout_minutes, 10) || 10));
          gData.deaf_timeout_minutes = mins;
        }
        if (Array.isArray(body.deaf_bypass_users)) {
          gData.deaf_bypass_users = body.deaf_bypass_users.map(String).filter(id => /^\d{17,20}$/.test(id));
        }
        if (Array.isArray(body.deaf_bypass_roles)) {
          gData.deaf_bypass_roles = body.deaf_bypass_roles.map(String).filter(id => /^\d{17,20}$/.test(id));
        }

        // Strict owner-only controls for Anti-Nuke & Whitelist
        if (perm.owner) {
          if (typeof body.antinuke === 'boolean') gData.antinuke = body.antinuke;
          if (typeof body.master_antinuke === 'boolean') gData.master_antinuke = body.master_antinuke;
          if (['ban', 'kick', 'quarantine'].includes(body.punishment)) gData.punishment = body.punishment;
          if (body.antinuke_modules && typeof body.antinuke_modules === 'object') {
            gData.antinuke_modules = { ...(gData.antinuke_modules || {}), ...body.antinuke_modules };
          }
          if (Array.isArray(body.whitelist)) {
            cfg.whitelist = [...new Set(body.whitelist.map(String).filter(id => /^\d{17,20}$/.test(id)))];
          }
        }

        KIKI.saveConfig(cfg);
        CloudSync.schedulePush(client, 3000);

        return sendJson(res, 200, {
          success: true,
          message: `Saved configuration for ${guild.name}!`,
          ...buildEditableGuildDetails(guild, cfg, perm.owner)
        }), true;
      }
    }

    // /api/dashboard/guild/:guildId/(members|bans|ban|unban)
    const memberActMatch = pathname.match(/^\/api\/dashboard\/guild\/(\d{17,20})\/(members|bans|ban|unban)$/);
    if (memberActMatch) {
      if (!session) return sendJson(res, 401, { error: 'Not authenticated.' }), true;
      const guildId2 = memberActMatch[1];
      const act = memberActMatch[2];
      const guild2 = client?.guilds?.cache?.get(guildId2);
      if (!guild2) return sendJson(res, 404, { error: 'Server not found.' }), true;

      const isGO = config.OWNER_IDS.includes(session.discordId);
      const cfgA = KIKI.loadConfig();
      const isWL = Array.isArray(cfgA.whitelist) && cfgA.whitelist.includes(session.discordId);
      const permA = isGO ? { allowed: true, owner: true } : await canMemberAccessDashboardGuild(guild2, session.discordId, client);
      const hasAccess = isGO || permA.allowed || isWL || guild2.members.cache.has(session.discordId);
      if (!hasAccess) return sendJson(res, 403, { error: 'No access.' }), true;

      if (act === 'members' && method === 'GET') {
        const levels = KIKI.loadLevels?.() || (() => {
          try { return JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'data', 'levels.json'), 'utf8')); } catch { return {}; }
        })();
        const gLevels = levels[guildId2] || {};
        try { await guild2.members.fetch({ limit: 1000 }); } catch {}
        const members = guild2.members.cache
          .filter(m => !m.user.bot)
          .map(m => {
            const lv = gLevels[m.id] || {};
            return {
              id: m.id,
              username: m.user.username,
              displayName: m.displayName || m.user.username,
              avatarUrl: m.user.displayAvatarURL({ size: 64, format: 'png' }),
              joinedAt: m.joinedAt?.toISOString() || null,
              roles: m.roles.cache.filter(r => r.id !== guild2.id).map(r => ({ id: r.id, name: r.name, color: r.hexColor })).slice(0, 5),
              level: lv.level || 0,
              xp: lv.xp || 0,
              chatLevel: lv.chatLevel || 0,
              chatXp: lv.chatXp || 0,
              voiceTime: lv.voiceTime || 0,
              messages: lv.messages || 0
            };
          })
          .sort((a, b) => (b.xp + b.chatXp) - (a.xp + a.chatXp));
        return sendJson(res, 200, { members, total: members.length }), true;
      }

      if (act === 'bans' && method === 'GET') {
        if (!isGO && !permA.allowed && !isWL) return sendJson(res, 403, { error: 'Owner/whitelisted only.' }), true;
        try {
          const bans = await guild2.bans.fetch();
          const banList = bans.map(b => ({
            userId: b.user.id,
            username: b.user.username,
            discriminator: b.user.discriminator || '0',
            avatarUrl: b.user.displayAvatarURL({ size: 64, format: 'png' }),
            reason: b.reason || null
          }));
          return sendJson(res, 200, { bans: banList, total: banList.length }), true;
        } catch (e) {
          return sendJson(res, 500, { error: 'Could not fetch bans: ' + e.message }), true;
        }
      }

      if (act === 'ban' && method === 'POST') {
        if (!isGO && !permA.owner && !isWL) return sendJson(res, 403, { error: 'Owner only.' }), true;
        const body2 = await readJsonBody(req);
        const targetId = String(body2.userId || '').trim();
        const reason = String(body2.reason || 'Banned via KIKI Dashboard').slice(0, 512);
        if (!/^\d{17,20}$/.test(targetId)) return sendJson(res, 400, { error: 'Invalid user ID.' }), true;
        try {
          await guild2.members.ban(targetId, { reason: `[Dashboard] ${reason}` });
          return sendJson(res, 200, { success: true, message: `User ${targetId} banned.` }), true;
        } catch (e) {
          return sendJson(res, 400, { error: 'Ban failed: ' + e.message }), true;
        }
      }

      if (act === 'unban' && method === 'POST') {
        if (!isGO && !permA.owner && !isWL) return sendJson(res, 403, { error: 'Owner only.' }), true;
        const body3 = await readJsonBody(req);
        const targetId2 = String(body3.userId || '').trim();
        if (!/^\d{17,20}$/.test(targetId2)) return sendJson(res, 400, { error: 'Invalid user ID.' }), true;
        try {
          await guild2.members.unban(targetId2, 'Unbanned via KIKI Dashboard');
          return sendJson(res, 200, { success: true, message: `User ${targetId2} unbanned.` }), true;
        } catch (e) {
          return sendJson(res, 400, { error: 'Unban failed: ' + e.message }), true;
        }
      }
    }

    return sendJson(res, 404, { error: 'Dashboard endpoint not found' }), true;
  }

  return false;
}

async function syncBotProfileBio(client) {
  if (!client || !client.application) return null;
  try {
    await client.application.fetch().catch(() => {});
    const baseUrl = DevAccess.getDashboardBaseUrl();
    const isPublicUrl = Boolean(baseUrl && !/localhost|127\.0\.0\.1/i.test(baseUrl));
    const dashboardBase = isPublicUrl
      ? baseUrl.replace(/\/+$/, '')
      : String(config.PUBLIC_DASHBOARD_URL || 'https://kiki-bot-dashboard.pages.dev').replace(/\/+$/, '');
    const dashboardUrl = `${dashboardBase}/dashboard`;
    const dashboardLine = `﹒  [KIKI MANAGEMENT](${dashboardUrl})`;

    const description =
      `✦  K I K I  •  v${config.BOT_VERSION || '2.2'}\n\n` +
      `Security, Music & Utility Engine\n\n` +
      `${dashboardLine}\n` +
      `﹒  Anti-Nuke Fortress (16 Shields)\n` +
      `﹒  Hi-Fi Music & Voice Master Rooms`;

    // Edit description cleanly (avoid combining customInstallURL + installParams which Discord API rejects)
    await client.application.edit({ description });
    return { updated: true, description, dashboardUrl };
  } catch (err) {
    return { updated: false, error: err.message };
  }
}

function initBackgroundServices(client) {
  EmojiPredictionGame.configure({ client, getTimerState: getServerTimerState });
}

module.exports = {
  handlePublicOrDashboardRequest,
  getPublicStats,
  getAllPublicCommands,
  syncBotProfileBio,
  completeDiscordVerifyCode,
  initBackgroundServices,
  getServerTimerState
};
