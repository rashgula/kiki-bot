// KIKI Dashboard - Compact Sidebar Emoji Prediction Game Widget
(function () {
  const POLL_MS = 4000;

  let rootEl = null;
  let selectedEmojiId = '';
  let lastSavedUsername = localStorage.getItem('kiki_ep_username') || '';
  let gameState = null;
  let serverClockOffsetMs = 0;
  let serverStartedAtMs = null;
  let cycleSeconds = 60;
  let lastTriggeredRolloverRound = 0;
  let tickTimer = null;
  let pollTimer = null;
  let submitting = false;

  const EMOJIS = [
    { id: 'happy', emoji: '😊', label: 'Happy' },
    { id: 'sad', emoji: '😢', label: 'Sad' },
    { id: 'crying', emoji: '😭', label: 'Crying' }
  ];

  function escHtml(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function injectStyles() {
    if (document.getElementById('kikiEmojiGameStyles')) return;
    const style = document.createElement('style');
    style.id = 'kikiEmojiGameStyles';
    style.textContent = `
      .ep-widget {
        margin-top: .75rem;
        padding: .82rem .85rem;
        border-radius: 16px;
        border: 1px solid var(--line, rgba(36, 27, 22, 0.14));
        background: linear-gradient(155deg, rgba(241, 102, 78, 0.08), rgba(168, 85, 247, 0.08)), #fff;
        box-shadow: 0 10px 24px -16px rgba(36, 27, 22, 0.25);
        display: flex;
        flex-direction: column;
        gap: .58rem;
        font-size: .8rem;
      }
      html.kiki-theme-active .ep-widget {
        background: var(--ct-subpanel-bg, rgba(255, 255, 255, 0.08)) !important;
        border-color: var(--ct-border, rgba(255, 255, 255, 0.18)) !important;
        color: var(--ct-text, #f7f2ed) !important;
      }
      .ep-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: .4rem;
      }
      .ep-title {
        font-size: .8rem;
        font-weight: 800;
        display: flex;
        align-items: center;
        gap: .3rem;
      }
      .ep-timer-pill {
        font-family: var(--mono, monospace);
        font-size: .68rem;
        font-weight: 700;
        padding: .16rem .48rem;
        border-radius: 99px;
        background: rgba(241, 102, 78, 0.14);
        color: var(--coral-ink, #c23d27);
        border: 1px solid rgba(241, 102, 78, 0.28);
      }
      html.kiki-theme-active .ep-timer-pill {
        color: var(--ct-accent, #f1664e);
        border-color: var(--ct-accent, #f1664e);
      }
      .ep-emoji-row {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: .38rem;
      }
      .ep-emoji-btn {
        border: 1px solid var(--line-2, rgba(36, 27, 22, 0.16));
        background: var(--p1, #fbf6ee);
        color: var(--ink, #241b16);
        border-radius: 11px;
        padding: .42rem .22rem;
        cursor: pointer;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: .1rem;
        transition: all .15s ease;
        font-family: inherit;
      }
      .ep-emoji-btn .em { font-size: 1.15rem; line-height: 1.1; }
      .ep-emoji-btn .lbl { font-size: .66rem; font-weight: 700; }
      .ep-emoji-btn:hover:not(:disabled) {
        border-color: var(--coral, #f1664e);
        transform: translateY(-1px);
      }
      .ep-emoji-btn.is-picked {
        border-color: var(--coral, #f1664e);
        background: rgba(241, 102, 78, 0.15);
        box-shadow: 0 0 0 2px rgba(241, 102, 78, 0.22);
      }
      .ep-emoji-btn:disabled { opacity: .68; cursor: not-allowed; }
      html.kiki-theme-active .ep-emoji-btn {
        background: rgba(0, 0, 0, 0.25);
        color: var(--ct-text, #f7f2ed);
        border-color: var(--ct-border, rgba(255, 255, 255, 0.18));
      }
      .ep-form-row {
        display: flex;
        gap: .36rem;
        align-items: center;
      }
      .ep-input {
        flex: 1;
        min-width: 0;
        padding: .4rem .55rem;
        border-radius: 9px;
        border: 1px solid var(--line-2, rgba(36, 27, 22, 0.2));
        background: #fff;
        color: var(--ink, #241b16);
        font-size: .75rem;
        outline: none;
      }
      html.kiki-theme-active .ep-input {
        background: rgba(0, 0, 0, 0.35);
        color: var(--ct-text, #f7f2ed);
        border-color: var(--ct-border, rgba(255, 255, 255, 0.2));
      }
      .ep-select-btn {
        border: 0;
        border-radius: 9px;
        padding: .42rem .68rem;
        background: linear-gradient(135deg, #f1664e, #a855f7);
        color: #fff;
        font-size: .74rem;
        font-weight: 700;
        cursor: pointer;
        flex: none;
      }
      .ep-select-btn:disabled { opacity: .6; cursor: not-allowed; }
      .ep-status {
        font-size: .72rem;
        line-height: 1.35;
        color: var(--ink-2, #5b4d44);
      }
      html.kiki-theme-active .ep-status {
        color: var(--ct-text-muted, #e5ddd5);
      }
      .ep-status.is-locked {
        padding: .38rem .52rem;
        border-radius: 9px;
        background: rgba(111, 138, 95, 0.14);
        color: #2f5b28;
        font-weight: 700;
      }
      html.kiki-theme-active .ep-status.is-locked { color: #86efac; }
      .ep-status.is-err { color: #d8442b; font-weight: 600; }
      .ep-result-box {
        padding: .48rem .58rem;
        border-radius: 10px;
        border: 1px solid rgba(168, 85, 247, 0.26);
        background: rgba(168, 85, 247, 0.08);
        font-size: .72rem;
        line-height: 1.4;
      }
      .ep-won-banner {
        margin-top: .25rem;
        padding: .35rem .48rem;
        border-radius: 8px;
        background: linear-gradient(135deg, rgba(74, 222, 128, 0.22), rgba(168, 85, 247, 0.18));
        border: 1px solid rgba(74, 222, 128, 0.45);
        font-weight: 700;
      }
    `;
    document.head.appendChild(style);
  }

  function updateClockFromServer(timer) {
    if (!timer || !Number.isFinite(timer.startedAtMs) || !Number.isFinite(timer.serverNowMs)) return;
    serverStartedAtMs = Number(timer.startedAtMs);
    serverClockOffsetMs = Number(timer.serverNowMs) - Date.now();
    cycleSeconds = Number(timer.cycleSeconds || 60);
  }

  function computeLiveTimer() {
    if (serverStartedAtMs === null) {
      return {
        cycleNumber: gameState?.currentRound || 1,
        remainingSec: gameState?.timer?.remainingSec || 60
      };
    }
    const serverNow = Date.now() + serverClockOffsetMs;
    const elapsedSec = Math.max(0, Math.floor((serverNow - serverStartedAtMs) / 1000));
    const cycleNumber = Math.floor(elapsedSec / cycleSeconds) + 1;
    const remainingSec = cycleSeconds - (elapsedSec % cycleSeconds);
    return { cycleNumber, remainingSec };
  }

  function renderCountdownTick() {
    if (!rootEl) return;
    const pill = rootEl.querySelector('#epTimerPill');
    const live = computeLiveTimer();
    if (pill) {
      pill.textContent = `R#${live.cycleNumber} · ${live.remainingSec}s`;
    }
    // Automatically fetch new round result right when existing 60s server timer rolls over
    if (gameState && live.cycleNumber > gameState.currentRound && lastTriggeredRolloverRound !== live.cycleNumber) {
      lastTriggeredRolloverRound = live.cycleNumber;
      fetchState();
    }
  }

  function renderWidget(errMessage = '') {
    if (!rootEl) return;
    const myPred = gameState?.myPrediction || null;
    const latest = gameState?.latestResult || null;
    const live = computeLiveTimer();
    const isLocked = Boolean(myPred && myPred.roundNumber === (gameState?.currentRound || live.cycleNumber));
    const activePick = isLocked ? myPred.emojiId : selectedEmojiId;
    const usernameVal = (rootEl.querySelector('#epUsernameInput')?.value ?? lastSavedUsername) || '';

    let statusHtml = '';
    if (errMessage) {
      statusHtml = `<div class="ep-status is-err">${escHtml(errMessage)}</div>`;
    } else if (isLocked) {
      statusHtml = `<div class="ep-status is-locked">✓ Confirmed: ${escHtml(myPred.emoji)} ${escHtml(myPred.label)} (${escHtml(myPred.username)})</div>`;
    } else {
      statusHtml = `<div class="ep-status">Pick 1 emoji &amp; enter Discord username before reset.</div>`;
    }

    let resultHtml = '';
    if (latest) {
      const winners = Array.isArray(latest.winners) ? latest.winners : [];
      const winEmoji = latest.winningEmoji || {};
      const winnersLine = winners.length > 0
        ? winners.map(w => `
            <div class="ep-won-banner">
              🎉 You Won! — <b>${escHtml(w.username)}</b> (${escHtml(winEmoji.emoji || '')} ${escHtml(winEmoji.label || '')})
            </div>
          `).join('')
        : `<div style="opacity:.75;margin-top:.15rem;">No matching predictions in Round #${Number(latest.roundNumber)}.</div>`;

      resultHtml = `
        <div class="ep-result-box">
          <div><b>Round #${Number(latest.roundNumber)} Result:</b> ${escHtml(winEmoji.emoji || '')} ${escHtml(winEmoji.label || '')}</div>
          ${winnersLine}
        </div>
      `;
    }

    rootEl.innerHTML = `
      <div class="ep-head">
        <span class="ep-title">🎯 Emoji Predict</span>
        <span class="ep-timer-pill" id="epTimerPill">R#${live.cycleNumber} · ${live.remainingSec}s</span>
      </div>

      <div class="ep-emoji-row">
        ${EMOJIS.map(e => `
          <button type="button" class="ep-emoji-btn ${activePick === e.id ? 'is-picked' : ''}" data-emoji-id="${escHtml(e.id)}" ${isLocked ? 'disabled' : ''}>
            <span class="em">${e.emoji}</span>
            <span class="lbl">${e.label}</span>
          </button>
        `).join('')}
      </div>

      <div class="ep-form-row">
        <input class="ep-input" id="epUsernameInput" placeholder="Discord username" value="${escHtml(usernameVal)}" ${isLocked ? 'disabled' : ''} maxlength="64" />
        <button type="button" class="ep-select-btn" id="epSelectBtn" ${isLocked || submitting ? 'disabled' : ''}>${isLocked ? 'Saved' : 'Select'}</button>
      </div>

      ${statusHtml}
      ${resultHtml}
    `;

    rootEl.querySelectorAll('.ep-emoji-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (isLocked) return;
        selectedEmojiId = btn.dataset.emojiId;
        renderWidget();
      });
    });

    const inputEl = rootEl.querySelector('#epUsernameInput');
    if (inputEl) {
      inputEl.addEventListener('input', () => {
        lastSavedUsername = inputEl.value;
      });
      inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !isLocked) {
          e.preventDefault();
          submitPrediction();
        }
      });
    }

    const selectBtn = rootEl.querySelector('#epSelectBtn');
    if (selectBtn) {
      selectBtn.addEventListener('click', submitPrediction);
    }
  }

  async function fetchState() {
    if (!rootEl) return;
    try {
      const qs = lastSavedUsername ? `?username=${encodeURIComponent(lastSavedUsername.trim())}` : '';
      const res = await fetch(`/api/dashboard/emoji-game/state${qs}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const prevRound = gameState?.currentRound;
      gameState = data;
      updateClockFromServer(data.timer);
      if (prevRound && data.currentRound !== prevRound) {
        selectedEmojiId = '';
      }
      renderWidget();
    } catch {}
  }

  async function submitPrediction() {
    if (submitting || !rootEl) return;
    const inputEl = rootEl.querySelector('#epUsernameInput');
    const username = (inputEl?.value || lastSavedUsername || '').trim();
    if (!selectedEmojiId) {
      renderWidget('Select 😊 Happy, 😢 Sad, or 😭 Crying first.');
      return;
    }
    if (!username) {
      renderWidget('Enter your Discord username first.');
      return;
    }

    lastSavedUsername = username;
    localStorage.setItem('kiki_ep_username', username);
    submitting = true;
    renderWidget();

    try {
      const res = await fetch('/api/dashboard/emoji-game/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          emojiId: selectedEmojiId,
          username,
          roundNumber: gameState?.currentRound || null
        })
      });
      const data = await res.json();
      if (data.timer) updateClockFromServer(data.timer);
      if (!res.ok) {
        submitting = false;
        if (data.prediction && gameState) {
          gameState.myPrediction = data.prediction;
        }
        renderWidget(data.error || 'Could not save prediction.');
        return;
      }
      submitting = false;
      if (!gameState) gameState = {};
      gameState.currentRound = data.currentRound;
      gameState.myPrediction = data.prediction;
      renderWidget();
    } catch {
      submitting = false;
      renderWidget('Network error. Try again.');
    }
  }

  function mount(containerEl, opts = {}) {
    if (!containerEl) return;
    injectStyles();
    rootEl = containerEl;
    if (!lastSavedUsername && opts.defaultUsername) {
      lastSavedUsername = String(opts.defaultUsername);
    }
    renderWidget();
    fetchState();

    if (tickTimer) clearInterval(tickTimer);
    tickTimer = setInterval(renderCountdownTick, 500);

    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(fetchState, POLL_MS);
  }

  window.KikiEmojiGame = { mount };
})();
