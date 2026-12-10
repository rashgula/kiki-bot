// KIKI Bot - Cloudflare Turnstile & Website Entry Verification Gate
// Supports official Cloudflare Turnstile (challenges.cloudflare.com) with automatic fallback
// to signed server-side verification when Turnstile keys are not yet configured.

const axios = require('axios');
const DevSecrets = require('./devSecrets.js');

const GATE_COOKIE_NAME = 'kiki_cf_pass';
const GATE_TTL_SEC = 6 * 60 * 60; // 6 hours

function isGateEnabled() {
  return String(process.env.CLOUDFLARE_GATE_ENABLED || 'true').toLowerCase() !== 'false';
}

function getTurnstileKeys() {
  return {
    siteKey: String(process.env.CLOUDFLARE_TURNSTILE_SITE_KEY || '').trim(),
    secretKey: String(process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY || '').trim()
  };
}

function isTurnstileConfigured() {
  const { siteKey, secretKey } = getTurnstileKeys();
  return Boolean(siteKey && secretKey);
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
        return { valid: false, error: 'Cloudflare hostname mismatch.' };
      }
      return { valid: true, hostname: res.data.hostname || '' };
    }
    const codes = Array.isArray(res?.data?.['error-codes']) ? res.data['error-codes'].join(', ') : '';
    return { valid: false, error: `Cloudflare verification failed${codes ? ` (${codes})` : ''}. Please try again.` };
  } catch (err) {
    return { valid: false, error: 'Could not reach Cloudflare verification server. Try again.' };
  }
}

function createGateCookieValue(ip = 'unknown') {
  const payload = Buffer.from(
    JSON.stringify({
      iph: DevSecrets.hashToken(String(ip || 'unknown')),
      exp: Date.now() + GATE_TTL_SEC * 1000,
      v: 1
    }),
    'utf8'
  ).toString('base64url');
  return DevSecrets.signPayload(payload);
}

function verifyGateCookie(rawCookie, ip = 'unknown') {
  if (!rawCookie) return false;
  const payload = DevSecrets.verifySignedPayload(rawCookie);
  if (!payload) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed?.exp || Date.now() > Number(parsed.exp)) return false;
    if (parsed.iph && ip && parsed.iph !== DevSecrets.hashToken(String(ip || 'unknown'))) {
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
