// KIKI Bot - Multi-Layer L7 DDoS, Slowloris & Flood Protection Shield
// Zero-dependency bounded in-memory defense keeping both the Dashboard and Discord Bot online under attack.

const RATE_BUCKETS = new Map();     // key -> { count, resetAt }
const STRIKE_TRACKER = new Map();   // ip -> { strikes, resetAt, banCount }
const IP_BANS = new Map();          // ip -> { until, hitsWhileBanned, reason }
const ACTIVE_CONNS_BY_IP = new Map(); // ip -> count

const MAX_BUCKETS = 10000;
const MAX_STRIKES = 5000;
const MAX_BANS = 5000;

const MAX_CONNS_PER_IP = 35;
const MAX_GLOBAL_CONNS = 800;
const MAX_URL_LENGTH = 2048;

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'OPTIONS']);

const EXPLOIT_PATH_RE = /(?:^|\/)(?:\.env(?:\.|$)|\.git(?:\/|$)|wp-admin|wp-login|wp-content|wp-includes|xmlrpc\.php|phpmyadmin|pma|adminer|boaform|cgi-bin|actuator|server-status|etc\/passwd)|\.(?:php|asp|aspx|jsp|cgi|sql|bak|old|swp)$/i;

let activeGlobalConns = 0;
let surgeWindowStart = Date.now();
let surgeWindowCount = 0;
let surgeUntil = 0;
let lastSurgeLogAt = 0;

const stats = {
  totalRequests: 0,
  blockedRateLimit: 0,
  blockedBan: 0,
  blockedExploit: 0,
  droppedSockets: 0,
  surgeActivations: 0
};

function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  if (!ip) return 'unknown';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  // Strip port on IPv4:port if present
  if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.slice(0, ip.lastIndexOf(':'));
  }
  if (ip === '::1') return '127.0.0.1';
  return ip.slice(0, 64);
}

function isValidIpToken(ip) {
  if (!ip || ip.length > 64) return false;
  return /^[0-9a-fA-F:.]+$/.test(ip);
}

function getClientIp(req) {
  const headers = req?.headers || {};
  // Trusted Cloudflare edge header when CF-Ray is present
  if (headers['cf-ray'] && headers['cf-connecting-ip']) {
    const cfIp = normalizeIp(headers['cf-connecting-ip']);
    if (isValidIpToken(cfIp)) return cfIp;
  }
  // Railway / Envoy trusted external address header
  if (headers['x-envoy-external-address']) {
    const envoyIp = normalizeIp(headers['x-envoy-external-address']);
    if (isValidIpToken(envoyIp)) return envoyIp;
  }
  // Reverse proxies (Railway) append the true peer IP on the right; taking index 0 is spoofable
  if (headers['x-forwarded-for']) {
    const parts = String(headers['x-forwarded-for'])
      .split(',')
      .map(s => normalizeIp(s))
      .filter(isValidIpToken);
    if (parts.length > 0) return parts[parts.length - 1];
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
    const parts = ip.split('.');
    return `v4:${parts[0]}.${parts[1]}.${parts[2]}`;
  }
  if (ip.includes(':')) {
    const groups = ip.split(':').slice(0, 3).join(':');
    return `v6:${groups}`;
  }
  return null;
}

function evictOldestIfFull(map, maxEntries) {
  while (map.size >= maxEntries) {
    const firstKey = map.keys().next().value;
    if (firstKey === undefined) break;
    map.delete(firstKey);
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

const _pruneTimer = setInterval(pruneMaps, 30 * 1000);
if (typeof _pruneTimer.unref === 'function') _pruneTimer.unref();

function isSurgeActive(now = Date.now()) {
  return now < surgeUntil;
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
      console.warn(`[DDoS SHIELD] ⚡ Surge Mode ACTIVATED (${surgeWindowCount} req/10s). Tightening limits for 60s.`);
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
    rec.banCount = Math.min(rec.banCount + 1, 5);
    const banMinutes = rec.banCount === 1 ? 5 : rec.banCount === 2 ? 15 : 30;
    banIp(ip, banMinutes * 60_000, reason);
  }
  STRIKE_TRACKER.set(ip, rec);
}

function classifyRoute(pathname, method) {
  if (pathname === '/health') return { tier: 'health', limit: 180 };
  if (pathname === '/assets/kiki-avatar.png' || pathname === '/assets/kiki-banner.png' || pathname === '/favicon.png' || pathname === '/favicon.ico' || pathname === '/styles/kiki.css') {
    return { tier: 'static', limit: 150 };
  }
  if (pathname.startsWith('/api/public/')) {
    return { tier: 'publicApi', limit: 45 };
  }
  if (pathname.startsWith('/api/auth/') || pathname.startsWith('/api/dashboard/auth/')) {
    return { tier: 'auth', limit: 35 };
  }
  if (pathname.startsWith('/api/dashboard/')) {
    if (method === 'POST') return { tier: 'dashWrite', limit: 25 };
    return { tier: 'dashApi', limit: 80 };
  }
  if (pathname.startsWith('/api/dev/') || pathname.startsWith('/api/owner/')) {
    return { tier: 'devApi', limit: 60 };
  }
  if (
    pathname === '/' ||
    pathname === '/commands' || pathname === '/commands/' ||
    pathname === '/dashboard' || pathname === '/dashboard/' ||
    pathname === '/kiki-bot-dashboard' || pathname === '/kiki-bot-dashboard/' ||
    pathname === '/panel' || pathname === '/login' ||
    pathname === '/privacy' || pathname === '/terms' ||
    pathname === '/dev' || pathname === '/dev/'
  ) {
    return { tier: 'page', limit: 50 };
  }
  return { tier: 'unknown', limit: 15 };
}

// Inspects incoming HTTP request before any disk I/O, session read, or heavy logic runs.
// Returns { allowed: true, ip, tier, surge } or { allowed: false, status, retryAfterSec, dropSocket, reason }
function inspectRequest(req, pathname, method) {
  stats.totalRequests++;
  const ip = getClientIp(req);
  const rawUrl = String(req?.url || '/');

  // 1. Reject oversized URLs & invalid paths immediately
  if (rawUrl.length > MAX_URL_LENGTH || pathname.includes('\0') || pathname.includes('..')) {
    stats.blockedExploit++;
    recordStrike(ip, 4, 'Malformed or oversized URL');
    return { allowed: false, ip, status: 414, reason: 'Request URI invalid or too long.' };
  }

  // 2. Reject unsupported HTTP methods
  if (!ALLOWED_METHODS.has(method)) {
    stats.blockedExploit++;
    return { allowed: false, ip, status: 405, reason: 'Method not allowed.' };
  }

  // 3. Always keep /health lightweight for Railway uptime monitor
  if (pathname === '/health' && (method === 'GET' || method === 'HEAD')) {
    const hCheck = checkBucket(`health:${ip}`, 180, 60_000);
    if (hCheck.limited) {
      stats.blockedRateLimit++;
      return { allowed: false, ip, status: 429, retryAfterSec: hCheck.retryAfterSec, reason: 'Health check rate limit exceeded.' };
    }
    return { allowed: true, ip, tier: 'health', surge: isSurgeActive() };
  }

  // 4. Fast-drop banned IPs without doing any further work
  const now = Date.now();
  const ban = IP_BANS.get(ip);
  if (ban) {
    if (now < ban.until) {
      ban.hitsWhileBanned++;
      stats.blockedBan++;
      const retryAfterSec = Math.max(1, Math.ceil((ban.until - now) / 1000));
      return {
        allowed: false,
        ip,
        status: 429,
        retryAfterSec,
        dropSocket: ban.hitsWhileBanned > 30,
        reason: 'Too many requests. Access temporarily blocked.'
      };
    }
    IP_BANS.delete(ip);
  }

  // 5. Exploit / scanner flood detection
  if (EXPLOIT_PATH_RE.test(pathname)) {
    stats.blockedExploit++;
    recordStrike(ip, 3, 'Scanner / exploit probe');
    return { allowed: false, ip, status: 404, reason: 'Not found.' };
  }

  // 6. Track global traffic & surge circuit breaker
  trackGlobalSurge(now);
  const surge = isSurgeActive(now);

  // 7. Subnet flood check (/24 IPv4 or /48 IPv6)
  const subnet = getSubnetKey(ip);
  if (subnet) {
    const subLimit = surge ? 300 : 700;
    const subCheck = checkBucket(`sub:${subnet}`, subLimit, 60_000);
    if (subCheck.limited) {
      stats.blockedRateLimit++;
      return {
        allowed: false,
        ip,
        status: 429,
        retryAfterSec: subCheck.retryAfterSec,
        reason: 'Network flood protection triggered. Please try again shortly.'
      };
    }
  }

  // 8. Global per-IP ceiling across all routes
  const globalLimit = surge ? 80 : 180;
  const globalCheck = checkBucket(`global:${ip}`, globalLimit, 60_000);
  if (globalCheck.limited) {
    stats.blockedRateLimit++;
    recordStrike(ip, 2, 'Global per-IP flood');
    return {
      allowed: false,
      ip,
      status: 429,
      retryAfterSec: globalCheck.retryAfterSec,
      reason: 'Rate limit exceeded. Slow down and try again.'
    };
  }

  // 9. Route-tier limit
  const route = classifyRoute(pathname, method);
  const tierLimit = surge ? Math.max(5, Math.floor(route.limit * 0.5)) : route.limit;
  const tierCheck = checkBucket(`tier:${route.tier}:${ip}`, tierLimit, 60_000);
  if (tierCheck.limited) {
    stats.blockedRateLimit++;
    recordStrike(ip, route.tier === 'unknown' ? 2 : 1, `Tier ${route.tier} limit exceeded`);
    return {
      allowed: false,
      ip,
      status: 429,
      retryAfterSec: tierCheck.retryAfterSec,
      reason: 'Too many requests to this endpoint. Please wait a moment.'
    };
  }

  return { allowed: true, ip, tier: route.tier, surge };
}

// Configures HTTP server timeouts & active socket limits to block Slowloris / connection exhaustion.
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

    if ((ban && now < ban.until && ban.hitsWhileBanned > 30) || activeGlobalConns >= MAX_GLOBAL_CONNS) {
      stats.droppedSockets++;
      socket.destroy();
      return;
    }

    const cur = ACTIVE_CONNS_BY_IP.get(ip) || 0;
    if (cur >= MAX_CONNS_PER_IP) {
      stats.droppedSockets++;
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
  return {
    ...stats,
    surgeActive: isSurgeActive(),
    activeGlobalConns,
    activeBannedIps: IP_BANS.size,
    trackedBuckets: RATE_BUCKETS.size
  };
}

module.exports = {
  getClientIp,
  isRateLimited,
  checkBucket,
  inspectRequest,
  attachSocketGuard,
  isSurgeActive,
  recordStrike,
  getShieldStats
};
