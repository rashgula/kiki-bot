// KIKI Website - Server-Synchronized 1-Minute Auto-Resetting Corner Timer Widget
(function () {
  if (window.__kikiCornerTimerLoaded || !document.body) return;
  window.__kikiCornerTimerLoaded = true;

  const CYCLE_SECONDS = 60;
  const RING_CIRCUMFERENCE = 2 * Math.PI * 15; // r=15 -> ~94.25

  const style = document.createElement('style');
  style.textContent = `
    .kiki-corner-timer {
      position: fixed;
      left: 16px;
      bottom: 16px;
      z-index: 95;
      display: flex;
      align-items: center;
      gap: 0.65rem;
      padding: 0.52rem 0.85rem 0.52rem 0.62rem;
      border-radius: 999px;
      background: rgba(15, 11, 22, 0.88);
      color: #f8f3ee;
      border: 1px solid rgba(241, 102, 78, 0.36);
      box-shadow: 0 14px 32px -12px rgba(0, 0, 0, 0.65);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
      user-select: none;
      transition: transform 0.22s ease, border-color 0.25s ease, box-shadow 0.25s ease;
    }
    .kiki-corner-timer.is-reset-flash {
      border-color: #a855f7;
      box-shadow: 0 0 0 3px rgba(168, 85, 247, 0.32), 0 14px 32px -10px rgba(0, 0, 0, 0.7);
      transform: scale(1.04);
    }
    .kiki-ct-ring-wrap {
      position: relative;
      width: 36px;
      height: 36px;
      display: grid;
      place-items: center;
      flex: none;
    }
    .kiki-ct-ring {
      width: 36px;
      height: 36px;
      transform: rotate(-90deg);
    }
    .kiki-ct-track {
      fill: none;
      stroke: rgba(255, 255, 255, 0.14);
      stroke-width: 3;
    }
    .kiki-ct-progress {
      fill: none;
      stroke: #f1664e;
      stroke-width: 3;
      stroke-linecap: round;
      transition: stroke-dashoffset 0.35s linear, stroke 0.25s ease;
    }
    .kiki-ct-sec-badge {
      position: absolute;
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 0.68rem;
      font-weight: 700;
      color: #fff;
    }
    .kiki-ct-meta {
      display: flex;
      flex-direction: column;
      line-height: 1.15;
    }
    .kiki-ct-time {
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 0.94rem;
      font-weight: 800;
      letter-spacing: 0.02em;
      color: #ffffff;
    }
    .kiki-ct-label {
      font-size: 0.66rem;
      font-weight: 600;
      color: rgba(248, 243, 238, 0.72);
      letter-spacing: 0.03em;
    }
    .kiki-ct-cycle {
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 0.66rem;
      font-weight: 700;
      padding: 0.16rem 0.44rem;
      border-radius: 999px;
      background: rgba(168, 85, 247, 0.22);
      border: 1px solid rgba(168, 85, 247, 0.4);
      color: #e9d5ff;
    }
    .kiki-ct-min-btn {
      border: 0;
      background: rgba(255, 255, 255, 0.08);
      color: rgba(255, 255, 255, 0.78);
      width: 22px;
      height: 22px;
      border-radius: 50%;
      font-size: 0.72rem;
      cursor: pointer;
      display: grid;
      place-items: center;
      padding: 0;
    }
    .kiki-ct-min-btn:hover { background: rgba(241, 102, 78, 0.35); color: #fff; }
    .kiki-corner-timer.is-compact { padding: 0.42rem 0.52rem; gap: 0.35rem; }
    .kiki-corner-timer.is-compact .kiki-ct-meta,
    .kiki-corner-timer.is-compact .kiki-ct-cycle { display: none; }
    @media (max-width: 560px) {
      .kiki-corner-timer { left: 10px; bottom: 10px; }
    }
  `;
  document.head.appendChild(style);

  const widget = document.createElement('aside');
  widget.className = 'kiki-corner-timer';
  widget.setAttribute('aria-label', 'Server 1 Minute Auto-Reset Timer');
  widget.innerHTML = `
    <div class="kiki-ct-ring-wrap">
      <svg class="kiki-ct-ring" viewBox="0 0 36 36" aria-hidden="true">
        <circle class="kiki-ct-track" cx="18" cy="18" r="15"></circle>
        <circle class="kiki-ct-progress" id="kikiCtRing" cx="18" cy="18" r="15" stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}" stroke-dashoffset="0"></circle>
      </svg>
      <span class="kiki-ct-sec-badge" id="kikiCtSecBadge">--</span>
    </div>
    <div class="kiki-ct-meta">
      <span class="kiki-ct-time" id="kikiCtTime">--:--</span>
      <span class="kiki-ct-label" id="kikiCtSub">Server Timer</span>
    </div>
    <span class="kiki-ct-cycle" id="kikiCtCycle">#-</span>
    <button type="button" class="kiki-ct-min-btn" id="kikiCtToggle" title="Compact view">−</button>
  `;
  document.body.appendChild(widget);

  const timeEl = document.getElementById('kikiCtTime');
  const secBadgeEl = document.getElementById('kikiCtSecBadge');
  const ringEl = document.getElementById('kikiCtRing');
  const cycleEl = document.getElementById('kikiCtCycle');
  const subEl = document.getElementById('kikiCtSub');
  const toggleBtn = document.getElementById('kikiCtToggle');

  let compact = localStorage.getItem('kiki_timer_compact') === '1';
  const syncCompact = () => {
    widget.classList.toggle('is-compact', compact);
    toggleBtn.textContent = compact ? '+' : '−';
  };
  syncCompact();
  toggleBtn.addEventListener('click', () => {
    compact = !compact;
    localStorage.setItem('kiki_timer_compact', compact ? '1' : '0');
    syncCompact();
  });

  // Anchored strictly to server's persistent epoch so page refreshes never reset the clock
  let serverStartedAtMs = null;
  let serverClockOffsetMs = 0;
  let lastCycle = 0;

  async function syncWithServer() {
    try {
      const t0 = Date.now();
      const res = await fetch('/api/public/timer', { cache: 'no-store' });
      const data = await res.json();
      const t1 = Date.now();
      if (res.ok && Number.isFinite(data?.startedAtMs) && Number.isFinite(data?.serverNowMs)) {
        const midpoint = Math.round((t0 + t1) / 2);
        serverStartedAtMs = Number(data.startedAtMs);
        serverClockOffsetMs = Number(data.serverNowMs) - midpoint;
        renderTick();
      }
    } catch {}
  }

  function renderTick() {
    if (serverStartedAtMs === null) return;
    const serverNow = Date.now() + serverClockOffsetMs;
    const elapsedSec = Math.max(0, Math.floor((serverNow - serverStartedAtMs) / 1000));
    const cycleNum = Math.floor(elapsedSec / CYCLE_SECONDS) + 1;
    const secIntoCycle = elapsedSec % CYCLE_SECONDS;
    const remaining = CYCLE_SECONDS - secIntoCycle;

    if (cycleNum !== lastCycle && lastCycle !== 0) {
      widget.classList.add('is-reset-flash');
      subEl.textContent = 'Reset!';
      setTimeout(() => {
        widget.classList.remove('is-reset-flash');
        subEl.textContent = 'Server Timer';
      }, 900);
    }
    lastCycle = cycleNum;

    const mins = Math.floor(remaining / 60);
    const secs = remaining % 60;
    timeEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    secBadgeEl.textContent = String(remaining);
    cycleEl.textContent = `#${cycleNum}`;

    const ratio = remaining / CYCLE_SECONDS;
    ringEl.style.strokeDashoffset = (RING_CIRCUMFERENCE * (1 - ratio)).toFixed(2);
    ringEl.style.stroke = remaining <= 10 ? '#a855f7' : '#f1664e';
  }

  syncWithServer();
  setInterval(renderTick, 250);
  setInterval(syncWithServer, 30000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) syncWithServer();
  });
})();
