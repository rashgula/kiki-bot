// KIKI Bot - Cloudflare Turnstile & Website Entry Verification Gate
// Supports official Cloudflare Turnstile (challenges.cloudflare.com) with automatic fallback
// to signed server-side verification when Turnstile keys are not yet configured.

const axios = require('axios');
const DevSecrets = require('./devSecrets.js');

const GATE_COOKIE_NAME = 'kiki_cf_pass';
const GATE_TTL_SEC = 24 * 60 * 60; // 24 hours so verified users aren't repeatedly prompted

function isGateEnabled() {
  return String(process.env.CLOUDFLARE_GATE_ENABLED || 'true').toLowerCase() !== 'false';
}

function stripQuotes(val) {
  return String(val || '').trim().replace(/^['"]+|['"]+$/g, '').trim();
}

function getTurnstileKeys() {
  return {
    siteKey: stripQuotes(process.env.CLOUDFLARE_TURNSTILE_SITE_KEY),
    secretKey: stripQuotes(process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY)
  };
}

function isTurnstileConfigured() {
  const { siteKey, secretKey } = getTurnstileKeys();
  return Boolean(siteKey && secretKey);
}

function normalizeUaHash(userAgent) {
  const ua = String(userAgent || '').trim().slice(0, 512);
  if (!ua) return '';
  return DevSecrets.hashToken(`kiki-ua:${ua}`).slice(0, 24);
}

async function verifyTurnstileToken(token, ip = '') {
  const { secretKey } = getTurnstileKeys();
  if (!secretKey) return { valid: false, error: 'Cloudflare Turnstile secret is not configured.' };
  const cleanToken = String(token || '').trim();
  if (!cleanToken || cleanToken.length > 2048) {
    return { valid: false, error: 'Missing or invalid Cloudflare verification token.' };
  }

  try {
    const params = new URLSearchParams({
      secret: secretKey,
      response: cleanToken
    });
    if (ip && ip !== 'unknown' && ip !== '127.0.0.1') {
      params.set('remoteip', ip);
    }

    const res = await axios.post(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      params.toString(),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 8000
      }
    );

    if (res?.data?.success === true) {
      const allowedHosts = String(process.env.CLOUDFLARE_TURNSTILE_HOSTNAMES || '')
        .split(',')
        .map(h => h.trim().toLowerCase())
        .filter(Boolean);
      const resHost = String(res.data.hostname || '').toLowerCase();
      if (allowedHosts.length > 0 && (!resHost || !allowedHosts.includes(resHost))) {
        console.warn(`[TURNSTILE] Hostname mismatch: received="${resHost}" allowed="${allowedHosts.join(',')}"`);
        return { valid: false, error: `Verification domain mismatch (${resHost || 'unknown'}).` };
      }
      return { valid: true, hostname: res.data.hostname || '' };
    }
    const codes = Array.isArray(res?.data?.['error-codes']) ? res.data['error-codes'].join(', ') : '';
    console.warn(`[TURNSTILE] siteverify failed: codes="${codes || 'none'}"`);
    return { valid: false, error: `Verification failed${codes ? ` (${codes})` : ''}. Please try again.` };
  } catch (err) {
    console.warn(`[TURNSTILE] siteverify request error: ${err.message}`);
    return { valid: false, error: 'Could not reach verification server. Try again.' };
  }
}

// Bind gate cookie to HMAC signature + expiry + browser User-Agent hash (NOT brittle exact IP,
// because mobile/dual-stack IPv4↔IPv6 and Railway edge hops frequently rotate IPs mid-session).
function createGateCookieValue(ip = 'unknown', userAgent = '') {
  const uah = normalizeUaHash(userAgent);
  const payloadObj = {
    exp: Date.now() + GATE_TTL_SEC * 1000,
    v: 2
  };
  if (uah) payloadObj.uah = uah;
  const payload = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  return DevSecrets.signPayload(payload);
}

function verifyGateCookie(rawCookie, ip = 'unknown', userAgent = '') {
  if (!rawCookie) return false;
  const payload = DevSecrets.verifySignedPayload(rawCookie);
  if (!payload) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed?.exp || Date.now() > Number(parsed.exp)) return false;
    const expectedUah = normalizeUaHash(userAgent);
    if (parsed.uah && expectedUah && parsed.uah !== expectedUah) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function buildGateSetCookie(req, value) {
  const isHttps = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase().includes('https') || Boolean(process.env.RAILWAY_PUBLIC_DOMAIN);
  const parts = [
    `${GATE_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${GATE_TTL_SEC}`
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function sanitizeNextPath(raw) {
  const s = String(raw || '/').trim();
  if (!s.startsWith('/') || s.startsWith('//') || s.includes('\\') || /[\r\n]/.test(s)) {
    return '/';
  }
  if (s.startsWith('/verify')) return '/';
  return s;
}

module.exports = {
  GATE_COOKIE_NAME,
  GATE_TTL_SEC,
  isGateEnabled,
  getTurnstileKeys,
  isTurnstileConfigured,
  verifyTurnstileToken,
  createGateCookieValue,
  verifyGateCookie,
  buildGateSetCookie,
  sanitizeNextPath
};
