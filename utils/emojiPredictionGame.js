// KIKI Bot - Server-Synchronized Emoji Prediction Game
// Synced strictly to the existing 60-second server timer (no duplicate timer duration).
// Settles rounds server-side using crypto.randomInt, notifies ALL matching winners via Dashboard & Discord DM.

const crypto = require('crypto');

const EMOJIS = [
  { id: 'happy', emoji: '😊', label: 'Happy' },
  { id: 'sad', emoji: '😢', label: 'Sad' },
  { id: 'crying', emoji: '😭', label: 'Crying' }
];

const EMOJI_MAP = new Map(EMOJIS.map(e => [e.id, e]));
const ROUND_PREDICTIONS = new Map(); // roundNumber -> Map<userKey, predictionRecord>
const ROUND_RESULTS = new Map();     // roundNumber -> resultRecord
const SETTLED_ROUNDS = new Set();    // roundNumber (prevents duplicate settlement)
const DM_DISPATCHED = new Set();     // `${roundNumber}:${userKey}` (prevents duplicate DMs)

let latestResult = null;
let boundClient = null;
let boundGetTimerState = null;
let boundaryTimeout = null;
let scheduledForRound = null;

const MAX_STORED_ROUNDS = 50;

function evictOldRounds(currentRound) {
  const minKeep = currentRound - MAX_STORED_ROUNDS;
  for (const r of ROUND_PREDICTIONS.keys()) {
    if (r < minKeep) ROUND_PREDICTIONS.delete(r);
  }
  for (const r of ROUND_RESULTS.keys()) {
    if (r < minKeep) ROUND_RESULTS.delete(r);
  }
  for (const r of SETTLED_ROUNDS) {
    if (r < minKeep) SETTLED_ROUNDS.delete(r);
  }
  for (const key of DM_DISPATCHED) {
    const rNum = parseInt(String(key).split(':')[0], 10);
    if (Number.isFinite(rNum) && rNum < minKeep) DM_DISPATCHED.delete(key);
  }
}

async function resolveDiscordUserForGame(client, rawInput) {
  const clean = String(rawInput || '').trim().replace(/^@/, '');
  if (!clean) return null;

  // Direct Discord User ID
  if (/^\d{17,20}$/.test(clean) && client?.users) {
    const u = client.users.cache?.get(clean) || await client.users.fetch?.(clean).catch(() => null);
    if (u) return u;
  }

  const lower = clean.toLowerCase();
  const guilds = client?.guilds?.cache ? [...client.guilds.cache.values()] : [];

  // 1. Fast cache lookup across all shared guilds
  for (const guild of guilds) {
    const cached = guild.members?.cache?.find(m =>
      m.user?.username?.toLowerCase() === lower ||
      m.user?.globalName?.toLowerCase() === lower ||
      m.user?.tag?.toLowerCase() === lower ||
      m.displayName?.toLowerCase() === lower
    );
    if (cached?.user) return cached.user;
  }

  // 2. Live guild member search fallback when cache doesn't have the member loaded
  for (const guild of guilds) {
    if (typeof guild.members?.fetch !== 'function') continue;
    const fetched = await guild.members.fetch({ query: clean.slice(0, 32), limit: 10 }).catch(() => null);
    if (!fetched) continue;
    const exact = fetched.find(m =>
      m.user?.username?.toLowerCase() === lower ||
      m.user?.globalName?.toLowerCase() === lower ||
      m.user?.tag?.toLowerCase() === lower ||
      m.displayName?.toLowerCase() === lower
    );
    if (exact?.user) return exact.user;
  }

  return null;
}

async function sendWinnerDm(client, winnerPred, roundNumber, winning) {
  const dmKey = `${roundNumber}:${winnerPred.userKey}`;
  if (DM_DISPATCHED.has(dmKey)) {
    return 'already_sent';
  }
  DM_DISPATCHED.add(dmKey);

  if (!winnerPred.userId || !client?.users) {
    return 'skipped_no_userid';
  }

  try {
    const user = client.users.cache?.get(winnerPred.userId)
      || await client.users.fetch?.(winnerPred.userId).catch(() => null);
    if (!user || typeof user.send !== 'function') {
      return 'user_unavailable';
    }
    await user.send(
      `🎉 Congratulations! You Won!\n\n` +
      `• **Round:** #${roundNumber}\n` +
      `• **Winning Emoji:** ${winning.emoji} ${winning.label}\n` +
      `• **Your Pick:** ${winnerPred.emoji} ${winnerPred.label}`
    );
    return 'sent';
  } catch {
    return 'dm_closed_or_failed';
  }
}

async function settleRound(client, roundNumber) {
  if (!Number.isInteger(roundNumber) || roundNumber < 1) return null;
  if (ROUND_RESULTS.has(roundNumber)) return ROUND_RESULTS.get(roundNumber);
  if (SETTLED_ROUNDS.has(roundNumber)) return ROUND_RESULTS.get(roundNumber) || null;

  // Claim round settlement atomically before async DM calls
  SETTLED_ROUNDS.add(roundNumber);

  const winningIdx = crypto.randomInt(0, EMOJIS.length);
  const winning = EMOJIS[winningIdx];
  const roundMap = ROUND_PREDICTIONS.get(roundNumber) || new Map();

  const allPredictions = [...roundMap.values()];
  const matching = allPredictions.filter(p => p.emojiId === winning.id);

  const winners = matching.map(p => ({
    userKey: p.userKey,
    userId: p.userId || null,
    username: p.username,
    emojiId: p.emojiId,
    emoji: p.emoji,
    label: p.label,
    dmStatus: 'pending'
  }));

  const resultRecord = {
    roundNumber,
    winningEmoji: { ...winning },
    totalPredictions: allPredictions.length,
    winners,
    settledAtMs: Date.now()
  };

  ROUND_RESULTS.set(roundNumber, resultRecord);
  if (!latestResult || roundNumber >= latestResult.roundNumber) {
    latestResult = resultRecord;
  }

  // Notify ALL matching users in parallel via private Discord DM
  if (winners.length > 0) {
    await Promise.all(winners.map(async (w) => {
      w.dmStatus = await sendWinnerDm(client, w, roundNumber, winning);
    }));
  }

  evictOldRounds(roundNumber + 1);
  return resultRecord;
}

async function settleCompletedRounds(client) {
  if (!boundGetTimerState) return null;
  const timer = boundGetTimerState();
  const currentRound = timer.cycleNumber;

  // Settle any pending past rounds that collected predictions or immediately preceding round
  const roundsToSettle = new Set();
  if (currentRound > 1) {
    roundsToSettle.add(currentRound - 1);
  }
  for (const r of ROUND_PREDICTIONS.keys()) {
    if (r < currentRound && !ROUND_RESULTS.has(r)) {
      roundsToSettle.add(r);
    }
  }

  const ordered = [...roundsToSettle].sort((a, b) => a - b);
  for (const r of ordered) {
    await settleRound(client, r);
  }
  return timer;
}

function scheduleNextRoundExpiration() {
  if (!boundGetTimerState) return;
  const timer = boundGetTimerState();
  const targetRound = timer.cycleNumber;
  if (scheduledForRound === targetRound && boundaryTimeout) return;

  if (boundaryTimeout) {
    clearTimeout(boundaryTimeout);
    boundaryTimeout = null;
  }

  scheduledForRound = targetRound;
  const nextExpiryMs = timer.startedAtMs + targetRound * timer.cycleSeconds * 1000;
  const delayMs = Math.max(40, (nextExpiryMs - Date.now()) + 30);

  boundaryTimeout = setTimeout(async () => {
    boundaryTimeout = null;
    scheduledForRound = null;
    try {
      await settleRound(boundClient, targetRound);
    } finally {
      scheduleNextRoundExpiration();
    }
  }, delayMs);

  if (typeof boundaryTimeout.unref === 'function') {
    boundaryTimeout.unref();
  }
}

function configure({ client, getTimerState }) {
  if (client) boundClient = client;
  if (typeof getTimerState === 'function') boundGetTimerState = getTimerState;
  scheduleNextRoundExpiration();
}

async function submitPrediction(client, { username, emojiId, roundNumber = null, sessionUser = null }) {
  const activeClient = client || boundClient;
  const timer = await settleCompletedRounds(activeClient) || boundGetTimerState();
  scheduleNextRoundExpiration();

  const currentRound = timer.cycleNumber;

  if (roundNumber !== null && Number(roundNumber) !== currentRound) {
    return {
      ok: false,
      status: 409,
      error: `Round #${roundNumber} has already closed. Please submit for Round #${currentRound}.`,
      currentRound,
      timer
    };
  }

  if (timer.remainingSec <= 0) {
    return {
      ok: false,
      status: 409,
      error: 'Round is closing right now. Wait a moment for the next round.',
      currentRound,
      timer
    };
  }

  const choice = EMOJI_MAP.get(String(emojiId || '').trim().toLowerCase());
  if (!choice) {
    return { ok: false, status: 400, error: 'Please select 😊 Happy, 😢 Sad, or 😭 Crying.', currentRound, timer };
  }

  const rawUsername = String(username || '').trim().replace(/^@/, '').slice(0, 64);
  if (!rawUsername) {
    return { ok: false, status: 400, error: 'Please enter your Discord username.', currentRound, timer };
  }

  const resolvedUser = await resolveDiscordUserForGame(activeClient, rawUsername);
  const botReady = Boolean(activeClient?.isReady?.() && activeClient?.guilds?.cache?.size > 0);
  if (botReady && !resolvedUser) {
    return {
      ok: false,
      status: 404,
      error: `Discord user "${rawUsername}" not found in KIKI's servers. Check spelling or use your Discord ID so KIKI can DM you.`,
      currentRound,
      timer
    };
  }

  const resolvedId = resolvedUser?.id ? String(resolvedUser.id) : (sessionUser?.discordId && sessionUser.discordTag?.toLowerCase() === rawUsername.toLowerCase() ? String(sessionUser.discordId) : null);
  const displayName = resolvedUser?.username || rawUsername;
  const userKey = resolvedId ? `id:${resolvedId}` : `name:${rawUsername.toLowerCase()}`;
  const lowerInputKey = `name:${rawUsername.toLowerCase()}`;

  let roundMap = ROUND_PREDICTIONS.get(currentRound);
  if (!roundMap) {
    roundMap = new Map();
    ROUND_PREDICTIONS.set(currentRound, roundMap);
  }

  // Prevent duplicate predictions or modifications in the same round
  for (const existing of roundMap.values()) {
    if (existing.userKey === userKey || existing.lowerName === rawUsername.toLowerCase() || (resolvedId && existing.userId === resolvedId)) {
      return {
        ok: false,
        status: 409,
        error: `Locked! ${existing.username} already chose ${existing.emoji} ${existing.label} for Round #${currentRound}.`,
        currentRound,
        prediction: existing,
        timer
      };
    }
  }

  const prediction = {
    userKey,
    userId: resolvedId,
    username: displayName,
    lowerName: rawUsername.toLowerCase(),
    altNameKey: lowerInputKey,
    emojiId: choice.id,
    emoji: choice.emoji,
    label: choice.label,
    roundNumber: currentRound,
    submittedAtMs: Date.now()
  };

  roundMap.set(userKey, prediction);

  return {
    ok: true,
    status: 200,
    currentRound,
    prediction,
    participantCount: roundMap.size,
    timer
  };
}

async function getGameState(client, { username = '', sessionUser = null } = {}) {
  const activeClient = client || boundClient;
  const timer = await settleCompletedRounds(activeClient) || boundGetTimerState();
  scheduleNextRoundExpiration();

  const currentRound = timer.cycleNumber;
  const roundMap = ROUND_PREDICTIONS.get(currentRound);

  const cleanLookup = String(username || '').trim().replace(/^@/, '').toLowerCase();
  let myPrediction = null;
  if (roundMap) {
    for (const p of roundMap.values()) {
      if (
        (cleanLookup && (p.lowerName === cleanLookup || p.username.toLowerCase() === cleanLookup)) ||
        (sessionUser?.discordId && p.userId === String(sessionUser.discordId))
      ) {
        myPrediction = {
          roundNumber: p.roundNumber,
          username: p.username,
          emojiId: p.emojiId,
          emoji: p.emoji,
          label: p.label
        };
        break;
      }
    }
  }

  // Sanitize winners payload (only public safe display fields)
  const formatResult = (r) => r ? ({
    roundNumber: r.roundNumber,
    winningEmoji: r.winningEmoji,
    totalPredictions: r.totalPredictions,
    settledAtMs: r.settledAtMs,
    winners: (r.winners || []).map(w => ({
      username: w.username,
      userId: w.userId,
      emoji: w.emoji,
      label: w.label,
      dmStatus: w.dmStatus
    }))
  }) : null;

  return {
    timer,
    currentRound,
    emojis: EMOJIS,
    participantCount: roundMap ? roundMap.size : 0,
    myPrediction,
    latestResult: formatResult(latestResult)
  };
}

module.exports = {
  EMOJIS,
  configure,
  submitPrediction,
  getGameState,
  settleRound,
  resolveDiscordUserForGame
};
