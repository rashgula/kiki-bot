// KIKI Bot - High-Throughput 1K+ RPS L7 DDoS, Slowloris & Event-Loop Protection Shield
// Zero-dependency bounded in-memory defense designed to absorb 1,000+ RPS floods while keeping Discord Bot & Dashboard online.

const { monitorEventLoopDelay } = require('perf_hooks');

const RATE_BUCKETS = new Map();       // key -> { count, resetAt }
const STRIKE_TRACKER = new Map();     // ip -> { strikes, resetAt, banCount }
const IP_BANS = new Map();            // ip -> { until, hitsWhileBanned, reason }
const ACTIVE_CONNS_BY_IP = new Map(); // ip -> count

const MAX_BUCKETS = 50_000;
const MAX_STRIKES = 25_000;
const MAX_BANS = 25_000;

const MAX_CONNS_PER_IP = 25;
const MAX_GLOBAL_CONNS = 1500;
const MAX_URL_LENGTH = 2048;

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'OPTIONS']);

const EXPLOIT_PATH_RE = /(?:^|\/)(?:\.env(?:\.|$)|\.git(?:\/|$)|wp-admin|wp-login|wp-content|wp-includes|xmlrpc\.php|phpmyadmin|pma|adminer|boaform|cgi-bin|actuator|server-status|etc\/passwd)|\.(?:php|asp|aspx|jsp|cgi|sql|bak|old|swp)$/i;

// Pre-allocated static response payloads & headers for fast flood rejection
const FAST_429_BODY = Buffer.from('{"error":"Rate limit exceeded. Shield active."}');
const FAST_503_BODY = Buffer.from('{"error":"Server under heavy load. Try again shortly."}');
const FAST_404_BODY = Buffer.from('{"error":"Not found"}');
const FAST_414_BODY = Buffer.from('{"error":"Request URI invalid or too long."}');
const FAST_405_BODY = Buffer.from('{"error":"Method not allowed."}');

const FAST_HEADERS_429 = { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '60', 'Cache-Control': 'no-store', 'Connection': 'close', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Content-Length': String(FAST_429_BODY.length) };
const FAST_HEADERS_503 = { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '15', 'Cache-Control': 'no-store', 'Connection': 'close', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Content-Length': String(FAST_503_BODY.length) };
const FAST_HEADERS_OTHER = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Connection': 'close', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" };

// Event Loop Lag Monitor to keep Discord Gateway heartbeat healthy under flood
let eld = null;
let currentLagMs = 0;
try {
  eld = monitorEventLoopDelay({ resolution: 20 });
  eld.enable();
} catch {}

let activeGlobalConns = 0;
let surgeWindowStart = Date.now();
let surgeWindowCount = 0;
let surgeUntil = 0;
let heavySurgeUntil = 0;
let lastSurgeLogAt = 0;

const stats = {
  totalRequests: 0,
  blockedRateLimit: 0,
  blockedBan: 0,
  blockedExploit: 0,
  blockedLoadShed: 0,
  droppedSockets: 0,
  surgeActivations: 0,
  heavySurgeActivations: 0
};

function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  if (!ip) return 'unknown';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.slice(0, ip.lastIndexOf(':'));
  }
  if (ip === '::1') return '127.0.0.1';
  return ip.slice(0, 64);
}

function isValidIpToken(ip) {
  return Boolean(ip && ip.length <= 64 && /^[0-9a-fA-F:.]+$/.test(ip));
}

function getClientIp(req) {
  const headers = req?.headers || {};
  if (headers['cf-ray'] && headers['cf-connecting-ip']) {
    const cfIp = normalizeIp(headers['cf-connecting-ip']);
    if (isValidIpToken(cfIp)) return cfIp;
  }
  if (headers['x-envoy-external-address']) {
    const envoyIp = normalizeIp(headers['x-envoy-external-address']);
    if (isValidIpToken(envoyIp)) return envoyIp;
  }
  if (headers['x-forwarded-for']) {
    const raw = String(headers['x-forwarded-for']);
    const lastComma = raw.lastIndexOf(',');
    const candidate = normalizeIp(lastComma >= 0 ? raw.slice(lastComma + 1) : raw);
    if (isValidIpToken(candidate)) return candidate;
  }
  if (headers['x-real-ip']) {
    const realIp = normalizeIp(headers['x-real-ip']);
    if (isValidIpToken(realIp)) return realIp;
  }
  return normalizeIp(req?.socket?.remoteAddress || '127.0.0.1');
}

function getSubnetKey(ip) {
  if (!ip || ip === '127.0.0.1' || ip === 'unknown') return null;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) {
    const lastDot = ip.lastIndexOf('.');
    return lastDot > 0 ? `v4:${ip.slice(0, lastDot)}` : null;
  }
  if (ip.includes(':')) {
    const groups = ip.split(':').slice(0, 3).join(':');
    return `v6:${groups}`;
  }
  return null;
}

function evictOldestIfFull(map, maxEntries) {
  let guard = 0;
  while (map.size >= maxEntries && guard < 64) {
    const firstKey = map.keys().next().value;
    if (firstKey === undefined) break;
    map.delete(firstKey);
    guard++;
  }
}

function pruneMaps() {
  const now = Date.now();
  for (const [k, rec] of RATE_BUCKETS.entries()) {
    if (!rec || now > rec.resetAt) RATE_BUCKETS.delete(k);
  }
  for (const [k, rec] of STRIKE_TRACKER.entries()) {
    if (!rec || (now > rec.resetAt && rec.banCount === 0)) STRIKE_TRACKER.delete(k);
  }
  for (const [k, rec] of IP_BANS.entries()) {
    if (!rec || now > rec.until) IP_BANS.delete(k);
  }
}

const _pruneTimer = setInterval(pruneMaps, 20 * 1000);
if (typeof _pruneTimer.unref === 'function') _pruneTimer.unref();

const _lagTimer = setInterval(() => {
  if (!eld) return;
  try {
    currentLagMs = Math.round((eld.percentile(95) || 0) / 1e6);
    eld.reset();
    if (currentLagMs >= 75) {
      const now = Date.now();
      if (now >= heavySurgeUntil) {
        stats.heavySurgeActivations++;
      }
      heavySurgeUntil = now + 30_000;
      surgeUntil = Math.max(surgeUntil, now + 60_000);
    }
  } catch {}
}, 500);
if (typeof _lagTimer.unref === 'function') _lagTimer.unref();

function getSurgeLevel(now = Date.now()) {
  if (now < heavySurgeUntil || currentLagMs >= 75) return 2; // 1K+ / heavy flood
  if (now < surgeUntil) return 1;
  return 0;
}

function isSurgeActive(now = Date.now()) {
  return getSurgeLevel(now) > 0;
}

function trackGlobalSurge(now = Date.now()) {
  if (now - surgeWindowStart > 10_000) {
    surgeWindowStart = now;
    surgeWindowCount = 0;
  }
  surgeWindowCount++;

  if (surgeWindowCount >= 350 && now >= surgeUntil) {
    surgeUntil = now + 60_000;
    stats.surgeActivations++;
    if (now - lastSurgeLogAt > 15_000) {
      lastSurgeLogAt = now;
      console.warn(`[DDoS SHIELD] ⚡ Surge Mode ACTIVATED (${surgeWindowCount} req/10s). Tightening limits.`);
    }
  }
  if (surgeWindowCount >= 1000 && now >= heavySurgeUntil) {
    heavySurgeUntil = now + 90_000;
    surgeUntil = Math.max(surgeUntil, now + 90_000);
    stats.heavySurgeActivations++;
    if (now - lastSurgeLogAt > 10_000) {
      lastSurgeLogAt = now;
      console.warn(`[DDoS SHIELD] 🚨 1K+ HIGH-VOLUME ATTACK SHIELD ACTIVE (${surgeWindowCount} req/10s)! Load-shedding & fast-drop enabled.`);
    }
  }
}

function checkBucket(key, limit, windowMs = 60_000) {
  const now = Date.now();
  let rec = RATE_BUCKETS.get(key);
  if (!rec || now > rec.resetAt) {
    if (!rec) evictOldestIfFull(RATE_BUCKETS, MAX_BUCKETS);
    rec = { count: 0, resetAt: now + windowMs };
  }
  rec.count++;
  RATE_BUCKETS.set(key, rec);
  return {
    limited: rec.count > limit,
    count: rec.count,
    remaining: Math.max(0, limit - rec.count),
    retryAfterSec: Math.max(1, Math.ceil((rec.resetAt - now) / 1000))
  };
}

function isRateLimited(bucketOrIp, limit = 25, windowMs = 60_000) {
  return checkBucket(String(bucketOrIp || 'unknown'), limit, windowMs).limited;
}

function banIp(ip, durationMs, reason) {
  if (!ip || ip === '127.0.0.1' || ip === 'unknown') return;
  evictOldestIfFull(IP_BANS, MAX_BANS);
  IP_BANS.set(ip, {
    until: Date.now() + durationMs,
    hitsWhileBanned: 0,
    reason: reason || 'Excessive flood'
  });
}

function recordStrike(ip, weight = 1, reason = 'Rate limit exceeded') {
  if (!ip || ip === '127.0.0.1' || ip === 'unknown') return;
  const now = Date.now();
  let rec = STRIKE_TRACKER.get(ip);
  if (!rec || now > rec.resetAt) {
    if (!rec) evictOldestIfFull(STRIKE_TRACKER, MAX_STRIKES);
    rec = { strikes: 0, resetAt: now + 2 * 60_000, banCount: rec?.banCount || 0 };
  }
  rec.strikes += weight;
  rec.resetAt = now + 2 * 60_000;
  if (rec.strikes >= 4) {
    rec.strikes = 0;
    rec.banCount = Math.min(rec.banCount + 1, 6);
    const banMinutes = rec.banCount === 1 ? 5 : rec.banCount === 2 ? 15 : rec.banCount === 3 ? 30 : 60;
    banIp(ip, banMinutes * 60_000, reason);
  }
  STRIKE_TRACKER.set(ip, rec);
}

function classifyRoute(pathname, method) {
  if (pathname === '/health') return { tier: 'health', limit: 240 };
  if (
    pathname === '/assets/kiki-avatar.png' ||
    pathname === '/assets/kiki-banner.png' ||
    pathname === '/favicon.png' ||
    pathname === '/favicon.ico' ||
    pathname === '/styles/kiki.css' ||
    pathname === '/styles/music-player.css' ||
    pathname === '/styles/custom-theme.css' ||
    pathname === '/scripts/music-player.js' ||
    pathname === '/scripts/custom-theme.js' ||
    pathname === '/scripts/corner-timer.js' ||
    pathname === '/scripts/emoji-game.js'
  ) {
    return { tier: 'static', limit: 150 };
  }
  if (pathname === '/api/public/timer') return { tier: 'publicTimer', limit: 120 };
  if (pathname.startsWith('/api/public/')) return { tier: 'publicApi', limit: 45 };
  if (pathname.startsWith('/api/verify/') || pathname.startsWith('/api/auth/') || pathname.startsWith('/api/dashboard/auth/')) return { tier: 'auth', limit: 35 };
  if (pathname.startsWith('/api/dashboard/')) {
    return method === 'POST' ? { tier: 'dashWrite', limit: 25 } : { tier: 'dashApi', limit: 80 };
  }
  if (pathname.startsWith('/api/dev/') || pathname.startsWith('/api/owner/')) return { tier: 'devApi', limit: 60 };
  if (
    pathname === '/' ||
    pathname === '/verify' || pathname === '/verify/' ||
    pathname === '/commands' || pathname === '/commands/' ||
    pathname === '/dashboard' || pathname === '/dashboard/' ||
    pathname === '/music' || pathname === '/music/' ||
    pathname === '/player' || pathname === '/player/' ||
    pathname === '/kiki-bot-dashboard' || pathname === '/kiki-bot-dashboard/' ||
    pathname === '/panel' || pathname === '/login' ||
    pathname === '/privacy' || pathname === '/terms' ||
    pathname === '/dev' || pathname === '/dev/'
  ) {
    return { tier: 'page', limit: 50 };
  }
  return { tier: 'unknown', limit: 15 };
}

function hasSessionCookie(req) {
  const c = req?.headers?.cookie;
  return Boolean(c && (c.includes('kiki_dash_sess=') || c.includes('kiki_dev_sess=')));
}

function fastReject(res, status, dropSocket = false) {
  try {
    if (dropSocket || !res || res.destroyed || res.headersSent) {
      try { res?.destroy(); } catch {}
      return;
    }
    if (status === 429) {
      res.writeHead(429, FAST_HEADERS_429);
      res.end(FAST_429_BODY);
    } else if (status === 503) {
      res.writeHead(503, FAST_HEADERS_503);
      res.end(FAST_503_BODY);
    } else {
      const body = status === 404 ? FAST_404_BODY : status === 414 ? FAST_414_BODY : FAST_405_BODY;
      res.writeHead(status, { ...FAST_HEADERS_OTHER, 'Content-Length': String(body.length) });
      res.end(body);
    }
  } catch {
    try { res?.destroy(); } catch {}
  }
}

// Ultra-fast request gate running BEFORE URL object parsing or any disk/session work.
function inspectRequest(req, pathname, method) {
  stats.totalRequests++;
  const ip = getClientIp(req);
  const rawUrl = String(req?.url || '/');

  // 1. Reject oversized URLs & path traversal immediately
  if (rawUrl.length > MAX_URL_LENGTH || pathname.includes('\0') || pathname.includes('..')) {
    stats.blockedExploit++;
    recordStrike(ip, 4, 'Malformed or oversized URL');
    return { allowed: false, ip, status: 414, fast: true, reason: 'Request URI invalid or too long.' };
  }

  // 2. Reject unsupported HTTP methods
  if (!ALLOWED_METHODS.has(method)) {
    stats.blockedExploit++;
    return { allowed: false, ip, status: 405, fast: true, reason: 'Method not allowed.' };
  }

  // 3. Always preserve /health for Railway uptime checks
  if (pathname === '/health' && (method === 'GET' || method === 'HEAD')) {
    const hCheck = checkBucket(`health:${ip}`, 240, 60_000);
    if (hCheck.limited) {
      stats.blockedRateLimit++;
      return { allowed: false, ip, status: 429, fast: true, retryAfterSec: hCheck.retryAfterSec, reason: 'Health check rate limit exceeded.' };
    }
    return { allowed: true, ip, tier: 'health', surge: getSurgeLevel() };
  }

  // 4. Fast-drop banned IPs immediately
  const now = Date.now();
  const ban = IP_BANS.get(ip);
  if (ban) {
    if (now < ban.until) {
      ban.hitsWhileBanned++;
      stats.blockedBan++;
      const dropLimit = getSurgeLevel(now) >= 2 ? 3 : 20;
      return {
        allowed: false,
        ip,
        status: 429,
        fast: true,
        dropSocket: ban.hitsWhileBanned > dropLimit,
        retryAfterSec: Math.max(1, Math.ceil((ban.until - now) / 1000)),
        reason: 'Too many requests. Access temporarily blocked.'
      };
    }
    IP_BANS.delete(ip);
  }

  // 5. Exploit / scanner flood detection
  if (EXPLOIT_PATH_RE.test(pathname)) {
    stats.blockedExploit++;
    recordStrike(ip, 3, 'Scanner / exploit probe');
    return { allowed: false, ip, status: 404, fast: true, reason: 'Not found.' };
  }

  // 6. Track global traffic & surge circuit breaker
  trackGlobalSurge(now);
  const surgeLevel = getSurgeLevel(now);

  // 7. Under 1K+ Attack Surge (level 2): block headless flood scripts & shed heavy unauthenticated load
  if (surgeLevel >= 2) {
    const ua = String(req?.headers?.['user-agent'] || '').trim();
    if (!ua || ua.length < 8) {
      stats.blockedLoadShed++;
      recordStrike(ip, 2, 'Missing User-Agent during attack surge');
      return { allowed: false, ip, status: 429, fast: true, reason: 'Shield active.' };
    }
    // If event loop is under stress (>75ms lag), protect Discord bot & authenticated users by shedding unauthenticated unknowns/heavy requests
    if (currentLagMs >= 75 && !hasSessionCookie(req)) {
      const isExpensive = pathname === '/api/dashboard/auth/human/challenge' || pathname === '/api/public/commands' || !pathname.startsWith('/assets/');
      if (isExpensive && checkBucket(`shed:${ip}`, 3, 10_000).limited) {
        stats.blockedLoadShed++;
        return { allowed: false, ip, status: 503, fast: true, reason: 'Server under heavy load.' };
      }
    }
  }

  // 8. Subnet flood check (/24 IPv4 or /48 IPv6)
  const subnet = getSubnetKey(ip);
  if (subnet) {
    const subLimit = surgeLevel >= 2 ? 150 : surgeLevel === 1 ? 300 : 700;
    const subCheck = checkBucket(`sub:${subnet}`, subLimit, 60_000);
    if (subCheck.limited) {
      stats.blockedRateLimit++;
      return {
        allowed: false,
        ip,
        status: 429,
        fast: surgeLevel >= 1,
        retryAfterSec: subCheck.retryAfterSec,
        reason: 'Network flood protection triggered. Please try again shortly.'
      };
    }
  }

  // 9. Global per-IP ceiling across all routes
  const globalLimit = surgeLevel >= 2 ? 40 : surgeLevel === 1 ? 80 : 180;
  const globalCheck = checkBucket(`global:${ip}`, globalLimit, 60_000);
  if (globalCheck.limited) {
    stats.blockedRateLimit++;
    recordStrike(ip, 2, 'Global per-IP flood');
    return {
      allowed: false,
      ip,
      status: 429,
      fast: surgeLevel >= 1,
      retryAfterSec: globalCheck.retryAfterSec,
      reason: 'Rate limit exceeded. Slow down and try again.'
    };
  }

  // 10. Route-tier limit
  const route = classifyRoute(pathname, method);
  const factor = surgeLevel >= 2 ? 0.35 : surgeLevel === 1 ? 0.5 : 1;
  const tierLimit = Math.max(4, Math.floor(route.limit * factor));
  const tierCheck = checkBucket(`tier:${route.tier}:${ip}`, tierLimit, 60_000);
  if (tierCheck.limited) {
    stats.blockedRateLimit++;
    recordStrike(ip, route.tier === 'unknown' ? 2 : 1, `Tier ${route.tier} limit exceeded`);
    return {
      allowed: false,
      ip,
      status: 429,
      fast: surgeLevel >= 1,
      retryAfterSec: tierCheck.retryAfterSec,
      reason: 'Too many requests to this endpoint. Please wait a moment.'
    };
  }

  return { allowed: true, ip, tier: route.tier, surge: surgeLevel };
}

function attachSocketGuard(server) {
  if (!server) return;
  server.requestTimeout = 10_000;
  server.headersTimeout = 4_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 40;
  server.maxRequestsPerSocket = 50;

  server.on('connection', socket => {
    const ip = normalizeIp(socket.remoteAddress || 'unknown');
    const now = Date.now();
    const ban = IP_BANS.get(ip);

    const dropThresh = getSurgeLevel(now) >= 2 ? 3 : 20;
    if ((ban && now < ban.until && ban.hitsWhileBanned > dropThresh) || activeGlobalConns >= MAX_GLOBAL_CONNS) {
      stats.droppedSockets++;
      trackGlobalSurge(now);
      socket.destroy();
      return;
    }

    const cur = ACTIVE_CONNS_BY_IP.get(ip) || 0;
    if (cur >= MAX_CONNS_PER_IP) {
      stats.droppedSockets++;
      trackGlobalSurge(now);
      recordStrike(ip, 1, 'Too many concurrent sockets');
      socket.destroy();
      return;
    }

    activeGlobalConns++;
    ACTIVE_CONNS_BY_IP.set(ip, cur + 1);

    let decremented = false;
    const cleanup = () => {
      if (decremented) return;
      decremented = true;
      activeGlobalConns = Math.max(0, activeGlobalConns - 1);
      const latest = ACTIVE_CONNS_BY_IP.get(ip) || 0;
      if (latest <= 1) ACTIVE_CONNS_BY_IP.delete(ip);
      else ACTIVE_CONNS_BY_IP.set(ip, latest - 1);
    };

    socket.once('close', cleanup);
    socket.once('error', cleanup);
  });
}

function getShieldStats() {
  const surgeLevel = getSurgeLevel();
  return {
    ...stats,
    surgeActive: surgeLevel > 0,
    surgeLevel,
    eventLoopLagMs: currentLagMs,
    activeGlobalConns,
    activeBannedIps: IP_BANS.size,
    trackedBuckets: RATE_BUCKETS.size,
    capacity: { maxBuckets: MAX_BUCKETS, maxBans: MAX_BANS, maxGlobalConns: MAX_GLOBAL_CONNS }
  };
}

module.exports = {
  getClientIp,
  isRateLimited,
  checkBucket,
  inspectRequest,
  fastReject,
  attachSocketGuard,
  isSurgeActive,
  getSurgeLevel,
  recordStrike,
  getShieldStats
};
