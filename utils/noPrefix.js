// KIKI Bot - Global & Server No-Prefix Permission & Time-Limit Manager
const ms = require('ms');
const KIKI = require('./kiki.js');

const PERM_TOKENS = new Set(['perm', 'permanent', 'forever', 'unlimited', 'infinite', 'inf', 'never']);
const OFF_TOKENS = new Set(['off', 'disable', 'disabled', '0', 'none', 'remove']);

function parseDurationInput(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { ok: true, durationMs: null, label: 'Permanent (No Time Limit)' };
  }
  const clean = String(raw).trim().toLowerCase();
  if (PERM_TOKENS.has(clean)) {
    return { ok: true, durationMs: null, label: 'Permanent (No Time Limit)' };
  }
  if (OFF_TOKENS.has(clean)) {
    return { ok: true, disable: true, durationMs: 0, label: 'Disabled' };
  }

  let normalized = clean;
  if (/^\d+$/.test(normalized)) {
    normalized = `${normalized}m`; // bare numbers default to minutes
  }
  const parsed = ms(normalized);
  if (!Number.isFinite(parsed) || parsed < 10000 || parsed > 10 * 365 * 24 * 60 * 60 * 1000) {
    return {
      ok: false,
      error: 'Invalid time limit! Examples: `30s`, `10m`, `2h`, `1d`, `7d`, `30d`, ya `permanent`.'
    };
  }
  return {
    ok: true,
    durationMs: parsed,
    label: ms(parsed, { long: true })
  };
}

function formatExpiry(expiresAt) {
  if (!expiresAt) return '♾️ **Permanent**';
  const diff = Number(expiresAt) - Date.now();
  if (diff <= 0) return '⌛ Expired';
  const unix = Math.floor(Number(expiresAt) / 1000);
  return `⏳ **${ms(diff, { long: true })}** (<t:${unix}:R>)`;
}

// Prunes expired no-prefix entries cleanly and saves only if anything changed
function pruneExpired(cfg) {
  const now = Date.now();
  let changed = false;

  if (cfg.no_prefix_global?.enabled && cfg.no_prefix_global.expiresAt && now > cfg.no_prefix_global.expiresAt) {
    cfg.no_prefix_global = { enabled: false, expiresAt: null };
    changed = true;
  }

  if (cfg.no_prefix_users && typeof cfg.no_prefix_users === 'object') {
    for (const [uid, rec] of Object.entries(cfg.no_prefix_users)) {
      if (!rec || (rec.expiresAt && now > rec.expiresAt)) {
        delete cfg.no_prefix_users[uid];
        changed = true;
      }
    }
  }

  if (cfg.guilds && typeof cfg.guilds === 'object') {
    for (const gData of Object.values(cfg.guilds)) {
      if (!gData || typeof gData !== 'object') continue;
      if (gData.no_prefix_server?.enabled && gData.no_prefix_server.expiresAt && now > gData.no_prefix_server.expiresAt) {
        gData.no_prefix_server = { enabled: false, expiresAt: null };
        changed = true;
      }
      if (gData.no_prefix_users && typeof gData.no_prefix_users === 'object') {
        for (const [uid, rec] of Object.entries(gData.no_prefix_users)) {
          if (!rec || (rec.expiresAt && now > rec.expiresAt)) {
            delete gData.no_prefix_users[uid];
            changed = true;
          }
        }
      }
    }
  }

  if (changed) KIKI.saveConfig(cfg);
  return changed;
}

function isRecordActive(rec, now = Date.now()) {
  if (!rec) return false;
  if (rec.expiresAt && now > rec.expiresAt) return false;
  return true;
}

function checkUserAccess(guildId, userId) {
  if (!userId) return { allowed: false, scope: null };
  const uid = String(userId);
  const cfg = KIKI.loadConfig();
  pruneExpired(cfg);
  const now = Date.now();

  if (cfg.no_prefix_global?.enabled && isRecordActive(cfg.no_prefix_global, now)) {
    return { allowed: true, scope: 'global-all', expiresAt: cfg.no_prefix_global.expiresAt || null };
  }

  const globalUser = cfg.no_prefix_users?.[uid];
  if (globalUser && isRecordActive(globalUser, now)) {
    return { allowed: true, scope: 'global-user', expiresAt: globalUser.expiresAt || null };
  }

  if (guildId && cfg.guilds?.[guildId]) {
    const gData = cfg.guilds[guildId];
    if (gData.no_prefix_server?.enabled && isRecordActive(gData.no_prefix_server, now)) {
      return { allowed: true, scope: 'server-all', expiresAt: gData.no_prefix_server.expiresAt || null };
    }
    const guildUser = gData.no_prefix_users?.[uid];
    if (guildUser && isRecordActive(guildUser, now)) {
      return { allowed: true, scope: 'server-user', expiresAt: guildUser.expiresAt || null };
    }
  }

  return { allowed: false, scope: null, expiresAt: null };
}

function grantUserAccess({ guildId = null, targetUserId, grantedBy, scope = 'server', durationMs = null }) {
  const cfg = KIKI.loadConfig();
  pruneExpired(cfg);
  const now = Date.now();
  const expiresAt = durationMs ? now + durationMs : null;
  const record = {
    expiresAt,
    grantedBy: String(grantedBy),
    grantedAt: now
  };

  if (scope === 'global') {
    if (!cfg.no_prefix_users) cfg.no_prefix_users = {};
    cfg.no_prefix_users[String(targetUserId)] = record;
  } else {
    if (!guildId) throw new Error('Guild ID is required for server-scoped No-Prefix.');
    if (!cfg.guilds) cfg.guilds = {};
    if (!cfg.guilds[guildId]) cfg.guilds[guildId] = {};
    if (!cfg.guilds[guildId].no_prefix_users) cfg.guilds[guildId].no_prefix_users = {};
    cfg.guilds[guildId].no_prefix_users[String(targetUserId)] = record;
  }

  KIKI.saveConfig(cfg);
  return { scope, targetUserId: String(targetUserId), expiresAt };
}

function revokeUserAccess({ guildId = null, targetUserId, scope = 'server' }) {
  const cfg = KIKI.loadConfig();
  pruneExpired(cfg);
  const uid = String(targetUserId);
  let removed = false;

  if (scope === 'global' || scope === 'both') {
    if (cfg.no_prefix_users?.[uid]) {
      delete cfg.no_prefix_users[uid];
      removed = true;
    }
  }
  if ((scope === 'server' || scope === 'both') && guildId && cfg.guilds?.[guildId]?.no_prefix_users?.[uid]) {
    delete cfg.guilds[guildId].no_prefix_users[uid];
    removed = true;
  }

  if (removed) KIKI.saveConfig(cfg);
  return removed;
}

function setUserTimeLimit({ guildId = null, targetUserId, grantedBy, scope = 'auto', durationMs }) {
  const cfg = KIKI.loadConfig();
  pruneExpired(cfg);
  const uid = String(targetUserId);

  let targetScope = scope;
  if (targetScope === 'auto') {
    if (cfg.no_prefix_users?.[uid]) targetScope = 'global';
    else targetScope = 'server';
  }

  if (durationMs === 0) {
    const removed = revokeUserAccess({ guildId, targetUserId: uid, scope: targetScope });
    return { updated: removed, removed: true, scope: targetScope, expiresAt: null };
  }

  const out = grantUserAccess({ guildId, targetUserId: uid, grantedBy, scope: targetScope, durationMs });
  return { updated: true, removed: false, scope: targetScope, expiresAt: out.expiresAt };
}

function setWideNoPrefix({ guildId = null, scope = 'server', enabled = true, grantedBy, durationMs = null }) {
  const cfg = KIKI.loadConfig();
  pruneExpired(cfg);
  const now = Date.now();
  const expiresAt = enabled && durationMs ? now + durationMs : null;
  const payload = enabled
    ? { enabled: true, expiresAt, grantedBy: String(grantedBy), grantedAt: now }
    : { enabled: false, expiresAt: null };

  if (scope === 'global') {
    cfg.no_prefix_global = payload;
  } else {
    if (!guildId) throw new Error('Guild ID required for server-wide No-Prefix.');
    if (!cfg.guilds) cfg.guilds = {};
    if (!cfg.guilds[guildId]) cfg.guilds[guildId] = {};
    cfg.guilds[guildId].no_prefix_server = payload;
  }

  KIKI.saveConfig(cfg);
  return { scope, enabled, expiresAt };
}

function getSummary(guildId = null) {
  const cfg = KIKI.loadConfig();
  pruneExpired(cfg);
  const gData = (guildId && cfg.guilds?.[guildId]) || {};
  return {
    globalAll: cfg.no_prefix_global?.enabled ? cfg.no_prefix_global : null,
    globalUsers: Object.entries(cfg.no_prefix_users || {}).map(([userId, rec]) => ({ userId, ...rec })),
    serverAll: gData.no_prefix_server?.enabled ? gData.no_prefix_server : null,
    serverUsers: Object.entries(gData.no_prefix_users || {}).map(([userId, rec]) => ({ userId, ...rec }))
  };
}

module.exports = {
  parseDurationInput,
  formatExpiry,
  checkUserAccess,
  grantUserAccess,
  revokeUserAccess,
  setUserTimeLimit,
  setWideNoPrefix,
  getSummary
};
