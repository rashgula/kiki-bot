// KIKI Premium Music Player Interactive Controller
// Drives both /music standalone studio and the Dashboard Music tab without any dummy buttons.

(function (global) {
  function escHtml(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function safeUrl(u, fallback = '/assets/kiki-avatar.png?v=3') {
    const s = String(u || '').trim();
    if (!s) return fallback;
    if (s.startsWith('/') && !s.startsWith('//')) return s;
    if (/^https?:\/\//i.test(s)) return s;
    return fallback;
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function createPlayer(options = {}) {
    let containerEl = null;
    let guildDetails = options.guildDetails || null;
    let guildId = options.guildId || '';
    let onStateUpdate = typeof options.onStateUpdate === 'function' ? options.onStateUpdate : null;
    let onToast = typeof options.onToast === 'function' ? options.onToast : () => {};

    let rightTab = 'queue'; // 'queue' | 'lyrics' | 'settings'
    let lyricsCache = { trackUrl: '', data: null, loading: false };
    let busyAction = false;
    let dragFromIdx = null;
    let isSeeking = false;
    let localPosSec = 0;
    let volTimer = null;
    let tickTimer = null;
    let pollTimer = null;
    let statusBanner = { type: '', text: '' };

    function getState() {
      return guildDetails?.musicState || {};
    }

    function setBanner(type, text) {
      statusBanner = { type, text };
      const el = containerEl?.querySelector('#kmpStatusBanner');
      if (!el) return;
      el.className = `kmp-status-banner ${type === 'err' ? 'is-err' : type === 'ok' ? 'is-ok' : ''}`;
      el.textContent = text || '';
    }

    function syncLocalPos() {
      const ms = getState();
      if (!isSeeking) {
        localPosSec = Number(ms.positionSec || 0);
      }
    }

    async function apiMusic(action, extra = {}, silent = false) {
      if (!guildId) return null;
      if (!silent) busyAction = true;
      try {
        const res = await fetch(`/api/dashboard/guild/${guildId}/music`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, ...extra })
        });
        const data = await res.json();
        if (!res.ok) {
          setBanner('err', data.error || 'Music action failed.');
          onToast('❌ ' + (data.error || 'Music action failed'));
          return null;
        }
        if (data.musicState && guildDetails) {
          guildDetails.musicState = data.musicState;
          syncLocalPos();
          if (onStateUpdate) onStateUpdate(data.musicState);
        }
        if (data.message && !silent) {
          setBanner('ok', data.message);
          onToast('🎵 ' + data.message);
        }
        render();
        return data;
      } catch (e) {
        setBanner('err', 'Network error while contacting KIKI Music Engine.');
        return null;
      } finally {
        busyAction = false;
      }
    }

    async function saveMusicSettings() {
      if (!guildId || !containerEl) return;
      const djSel = containerEl.querySelector('#kmpSetDjRoles');
      const chSel = containerEl.querySelector('#kmpSetAllowedChs');
      const djRoles = djSel ? [...djSel.selectedOptions].map(o => o.value).filter(Boolean) : [];
      const allowedChs = chSel ? [...chSel.selectedOptions].map(o => o.value).filter(Boolean) : [];

      const payload = {
        music_enabled: containerEl.querySelector('#kmpSetEnabled')?.checked ?? true,
        music_247_enabled: containerEl.querySelector('#kmpSet247')?.checked ?? false,
        music_247_channel_id: containerEl.querySelector('#kmpSet247Ch')?.value || '',
        music_autoplay: containerEl.querySelector('#kmpSetAutoplay')?.checked ?? false,
        music_default_volume: Number(containerEl.querySelector('#kmpSetVol')?.value ?? 80),
        music_max_volume: Number(containerEl.querySelector('#kmpSetMaxVol')?.value ?? 200),
        music_default_loop: containerEl.querySelector('#kmpSetDefLoop')?.value || 'off',
        music_dj_mode: containerEl.querySelector('#kmpSetDjMode')?.checked ?? false,
        music_dj_roles: djRoles,
        music_allowed_channels: allowedChs,
        music_request_role_id: containerEl.querySelector('#kmpSetReqRole')?.value || '',
        music_lyrics_enabled: containerEl.querySelector('#kmpSetLyricsEn')?.checked ?? false,
        music_lyrics_channel_id: containerEl.querySelector('#kmpSetLyricsCh')?.value || '',
        music_lyrics_synced: containerEl.querySelector('#kmpSetLyricsSynced')?.checked ?? true
      };
      const res = await fetch(`/api/dashboard/guild/${guildId}/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner('err', data.error || 'Failed to save music settings.');
        return;
      }
      guildDetails = { ...guildDetails, ...data };
      if (onStateUpdate && data.musicState) onStateUpdate(data.musicState);
      setBanner('ok', data.message || 'Server music settings saved!');
      onToast('✅ Music settings saved!');
      render();
    }

    async function fetchLiveLyrics(force = false) {
      const ms = getState();
      const curUrl = ms.current?.url || ms.current?.title || '';
      if (!curUrl) {
        lyricsCache = { trackUrl: '', data: { found: false, error: 'Play a song first to view lyrics.' }, loading: false };
        renderRightPane();
        return;
      }
      if (!force && lyricsCache.trackUrl === curUrl && lyricsCache.data) return;
      lyricsCache = { trackUrl: curUrl, data: null, loading: true };
      renderRightPane();
      try {
        const res = await fetch(`/api/dashboard/guild/${guildId}/music/lyrics`);
        const data = await res.json();
        lyricsCache = { trackUrl: curUrl, data, loading: false };
      } catch {
        lyricsCache = { trackUrl: curUrl, data: { found: false, error: 'Failed to load lyrics.' }, loading: false };
      }
      renderRightPane();
    }

    async function pollLiveState() {
      if (!guildId || !containerEl || !document.body.contains(containerEl)) return;
      try {
        const res = await fetch(`/api/dashboard/guild/${guildId}/music`);
        if (!res.ok) return;
        const data = await res.json();
        if (data?.musicState && guildDetails) {
          const prevUrl = guildDetails.musicState?.current?.url;
          const prevCount = guildDetails.musicState?.queue?.length || 0;
          const prevPaused = guildDetails.musicState?.paused;
          guildDetails.musicState = data.musicState;
          syncLocalPos();
          if (
            prevUrl !== data.musicState.current?.url ||
            prevCount !== (data.musicState.queue?.length || 0) ||
            prevPaused !== data.musicState.paused
          ) {
            render();
          } else {
            updateProgressDom();
          }
        }
      } catch {}
    }

    function updateProgressDom() {
      if (!containerEl) return;
      const ms = getState();
      const total = Number(ms.durationSec || ms.current?.lengthSeconds || 0);
      const seekEl = containerEl.querySelector('#kmpSeekRange');
      const curTimeEl = containerEl.querySelector('#kmpCurTime');
      const totTimeEl = containerEl.querySelector('#kmpTotTime');
      if (seekEl && !isSeeking) {
        seekEl.max = String(total > 0 ? total : 100);
        seekEl.value = String(total > 0 ? Math.min(total, localPosSec) : 0);
      }
      if (curTimeEl) curTimeEl.textContent = fmtTime(localPosSec);
      if (totTimeEl) totTimeEl.textContent = total > 0 ? fmtTime(total) : (ms.current?.durationText || '0:00');
    }

    function optHtml(items, selectedVal, emptyLabel) {
      const out = [`<option value="">${escHtml(emptyLabel)}</option>`];
      for (const it of items || []) {
        out.push(`<option value="${escHtml(it.id)}" ${it.id === selectedVal ? 'selected' : ''}>${escHtml(it.name)}</option>`);
      }
      return out.join('');
    }

    function renderRightPane() {
      const pane = containerEl?.querySelector('#kmpRightPane');
      if (!pane) return;
      const ms = getState();
      const s = guildDetails?.settings || {};
      const ch = guildDetails?.channels || { voice: [] };
      const roles = guildDetails?.roles || [];

      if (rightTab === 'queue') {
        const qList = Array.isArray(ms.queue) ? ms.queue : [];
        pane.innerHTML = `
          <div class="kmp-queue-head">
            <b style="font-size:.92rem;">📜 Up Next (${escHtml(qList.length)})</b>
            ${qList.length ? `<button type="button" class="kmp-btn kmp-btn-sm kmp-btn-danger" id="kmpClearQueueBtn">🗑️ Clear All</button>` : ''}
          </div>
          ${qList.length === 0 ? `
            <div style="padding:1.6rem 1rem;text-align:center;color:var(--kmp-muted);font-size:.86rem;border:1px dashed var(--kmp-border);border-radius:14px;">
              Queue is empty. Paste a YouTube, Spotify, SoundCloud, or audio URL to queue tracks!
            </div>
          ` : `
            <div class="kmp-queue-list" id="kmpQueueList">
              ${qList.map((t, idx) => `
                <div class="kmp-q-item" draggable="true" data-idx="${idx}">
                  <span class="kmp-q-handle" title="Drag to reorder">⋮⋮</span>
                  <img class="kmp-q-thumb" src="${escHtml(safeUrl(t.thumbnail))}" alt="" />
                  <div class="kmp-q-info">
                    <div class="kmp-q-title">${idx + 1}. ${escHtml(t.title)}</div>
                    <div class="kmp-q-sub">${escHtml(t.author || 'Audio')} • ${escHtml(t.durationText || 'Auto')} • Req: ${escHtml(t.requestedByTag || 'Member')}</div>
                  </div>
                  <div class="kmp-q-actions">
                    ${idx > 0 ? `<button type="button" class="kmp-btn kmp-btn-sm kmp-promote-btn" data-idx="${idx}" title="Play Next">⏫</button>` : ''}
                    <button type="button" class="kmp-btn kmp-btn-sm kmp-btn-danger kmp-remove-btn" data-idx="${idx}" title="Remove">✕</button>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        `;

        pane.querySelector('#kmpClearQueueBtn')?.addEventListener('click', () => apiMusic('clear'));
        pane.querySelectorAll('.kmp-remove-btn').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            apiMusic('remove', { index: Number(btn.dataset.idx) });
          });
        });
        pane.querySelectorAll('.kmp-promote-btn').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            apiMusic('promote', { index: Number(btn.dataset.idx) });
          });
        });

        // Drag-and-drop queue reordering
        pane.querySelectorAll('.kmp-q-item').forEach(item => {
          item.addEventListener('dragstart', () => {
            dragFromIdx = Number(item.dataset.idx);
            item.classList.add('is-dragging');
          });
          item.addEventListener('dragend', () => {
            item.classList.remove('is-dragging');
            pane.querySelectorAll('.kmp-q-item').forEach(el => el.classList.remove('is-drag-over'));
          });
          item.addEventListener('dragover', (e) => {
            e.preventDefault();
            item.classList.add('is-drag-over');
          });
          item.addEventListener('dragleave', () => {
            item.classList.remove('is-drag-over');
          });
          item.addEventListener('drop', (e) => {
            e.preventDefault();
            const toIdx = Number(item.dataset.idx);
            item.classList.remove('is-drag-over');
            if (dragFromIdx !== null && dragFromIdx !== toIdx) {
              const from = dragFromIdx;
              dragFromIdx = null;
              apiMusic('move', { fromIndex: from, toIndex: toIdx });
            }
          });
        });
      } else if (rightTab === 'lyrics') {
        const lyr = lyricsCache.data;
        const s = guildDetails?.settings || {};
        const lyrChName = (ch.text || []).find(c => c.id === s.music_lyrics_channel_id)?.name || '';
        pane.innerHTML = `
          <div class="kmp-queue-head">
            <b style="font-size:.92rem;">🎤 Live &amp; Auto Lyrics</b>
            <div style="display:flex;gap:.35rem;">
              <button type="button" class="kmp-btn kmp-btn-sm" id="kmpPostAutoLyricsBtn" title="Send to Discord Lyrics Channel">📤 Send to Discord</button>
              <button type="button" class="kmp-btn kmp-btn-sm" id="kmpRefreshLyricsBtn">↻ Refresh</button>
            </div>
          </div>
          <div style="font-size:.74rem;color:var(--kmp-muted);margin-bottom:.55rem;">
            Auto Lyrics Channel: ${s.music_lyrics_enabled && lyrChName ? `<b style="color:#86efac;">${escHtml(lyrChName)}</b>` : '<span>Disabled (enable in Settings)</span>'}
          </div>
          ${lyricsCache.loading ? `
            <div class="kmp-lyrics-box">Searching lyrics...</div>
          ` : lyr?.found ? `
            <div style="font-size:.78rem;color:var(--kmp-accent-2);margin-bottom:.45rem;">
              <b>${escHtml(lyr.title)}</b> — ${escHtml(lyr.artist)} • Source: ${escHtml(lyr.source)} ${lyr.synced ? '• ⚡ Synced' : ''}
            </div>
            <div class="kmp-lyrics-box">${escHtml(lyr.lyrics)}</div>
          ` : `
            <div class="kmp-lyrics-box" style="color:var(--kmp-muted);">${escHtml(lyr?.error || 'Lyrics not available for this song.')}</div>
          `}
        `;
        pane.querySelector('#kmpRefreshLyricsBtn')?.addEventListener('click', () => fetchLiveLyrics(true));
        pane.querySelector('#kmpPostAutoLyricsBtn')?.addEventListener('click', () => apiMusic('postlyrics'));
      } else if (rightTab === 'settings') {
        const selDj = new Set(Array.isArray(s.music_dj_roles) ? s.music_dj_roles : (s.music_dj_role_id ? [s.music_dj_role_id] : []));
        const selChs = new Set(Array.isArray(s.music_allowed_channels) ? s.music_allowed_channels : []);
        pane.innerHTML = `
          <div style="display:grid;gap:.6rem;max-height:430px;overflow-y:auto;padding-right:.25rem;">
            <label class="kmp-setting-row">
              <div><b>Enable Music Commands</b><small>Allow Discord &amp; Web music playback</small></div>
              <input class="dash-switch" type="checkbox" id="kmpSetEnabled" ${s.music_enabled !== false ? 'checked' : ''} />
            </label>
            <label class="kmp-setting-row">
              <div><b>Automatic Lyrics Channel</b><small>Auto-post &amp; replace lyrics on song change</small></div>
              <input class="dash-switch" type="checkbox" id="kmpSetLyricsEn" ${s.music_lyrics_enabled ? 'checked' : ''} />
            </label>
            <div>
              <label style="font-size:.74rem;color:var(--kmp-muted);display:block;margin-bottom:.25rem;">Default Lyrics Channel</label>
              <select class="kmp-select" id="kmpSetLyricsCh">${optHtml(ch.text, s.music_lyrics_channel_id || '', '— Select Lyrics Text Channel —')}</select>
            </div>
            <label class="kmp-setting-row">
              <div><b>Live Synced Lyrics</b><small>Highlight active timestamp line during playback</small></div>
              <input class="dash-switch" type="checkbox" id="kmpSetLyricsSynced" ${s.music_lyrics_synced !== false ? 'checked' : ''} />
            </label>
            <label class="kmp-setting-row">
              <div><b>24/7 Locked VC Mode</b><small>Stay 24/7 in locked VC &amp; redirect other VCs</small></div>
              <input class="dash-switch" type="checkbox" id="kmpSet247" ${s.music_247_enabled ? 'checked' : ''} />
            </label>
            <div>
              <label style="font-size:.74rem;color:var(--kmp-muted);display:block;margin-bottom:.25rem;">24/7 Locked Voice Channel</label>
              <select class="kmp-select" id="kmpSet247Ch">${optHtml(ch.voice, s.music_247_channel_id || '', '— Select 24/7 Voice Channel —')}</select>
            </div>
            <label class="kmp-setting-row">
              <div><b>Autoplay Related Tracks</b><small>Automatically queue related songs when idle</small></div>
              <input class="dash-switch" type="checkbox" id="kmpSetAutoplay" ${s.music_autoplay ? 'checked' : ''} />
            </label>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:.5rem;">
              <div>
                <label style="font-size:.74rem;color:var(--kmp-muted);display:block;margin-bottom:.25rem;">Default Volume (0–200%)</label>
                <input class="kmp-input" type="number" min="0" max="200" id="kmpSetVol" value="${escHtml(s.music_default_volume ?? 80)}" />
              </div>
              <div>
                <label style="font-size:.74rem;color:var(--kmp-muted);display:block;margin-bottom:.25rem;">Max Volume (50–200%)</label>
                <input class="kmp-input" type="number" min="50" max="200" id="kmpSetMaxVol" value="${escHtml(s.music_max_volume ?? 200)}" />
              </div>
            </div>
            <div>
              <label style="font-size:.74rem;color:var(--kmp-muted);display:block;margin-bottom:.25rem;">Default Loop Mode</label>
              <select class="kmp-select" id="kmpSetDefLoop">
                <option value="off" ${s.music_default_loop === 'off' ? 'selected' : ''}>Off</option>
                <option value="track" ${s.music_default_loop === 'track' ? 'selected' : ''}>Loop Track</option>
                <option value="queue" ${s.music_default_loop === 'queue' ? 'selected' : ''}>Loop Queue</option>
              </select>
            </div>
            <label class="kmp-setting-row">
              <div><b>DJ Mode ON/OFF</b><small>Restrict playback controls to Allowed DJ Roles</small></div>
              <input class="dash-switch" type="checkbox" id="kmpSetDjMode" ${s.music_dj_mode ? 'checked' : ''} />
            </label>
            <div>
              <label style="font-size:.74rem;color:var(--kmp-muted);display:block;margin-bottom:.25rem;">Allowed DJ Roles (Ctrl/Cmd + click for multiple)</label>
              <select class="kmp-select" id="kmpSetDjRoles" multiple style="min-height:74px;">
                ${(roles || []).map(r => `<option value="${escHtml(r.id)}" ${selDj.has(r.id) ? 'selected' : ''}>${escHtml(r.name)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label style="font-size:.74rem;color:var(--kmp-muted);display:block;margin-bottom:.25rem;">Allowed Music Channels (Empty = All channels)</label>
              <select class="kmp-select" id="kmpSetAllowedChs" multiple style="min-height:74px;">
                ${(ch.text || []).map(c => `<option value="${escHtml(c.id)}" ${selChs.has(c.id) ? 'selected' : ''}>${escHtml(c.name)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label style="font-size:.74rem;color:var(--kmp-muted);display:block;margin-bottom:.25rem;">Song Request Role</label>
              <select class="kmp-select" id="kmpSetReqRole">${optHtml(roles, s.music_request_role_id || '', '— Everyone Can Request —')}</select>
            </div>
            <button type="button" class="kmp-btn kmp-btn-primary" id="kmpSaveSettingsBtn">💾 Save Server Music Settings</button>
          </div>
        `;
        pane.querySelector('#kmpSaveSettingsBtn')?.addEventListener('click', saveMusicSettings);
      }
    }

    function render() {
      if (!containerEl || !guildDetails) return;
      const ms = getState();
      const cur = ms.current;
      const ch = guildDetails.channels || { voice: [] };
      const isPlaying = Boolean(cur && !ms.paused);
      const totalSec = Number(ms.durationSec || cur?.lengthSeconds || 0);
      const vol = Number(ms.volume ?? 80);
      const spImport = ms.lastPlaylistImport;

      containerEl.innerHTML = `
        <div class="kmp-shell">
          <div class="kmp-topbar">
            <div class="kmp-title-group">
              <span style="font-size:1.35rem;">🎧</span>
              <div>
                <div style="font-weight:800;font-size:1.05rem;letter-spacing:-0.01em;">KIKI Studio Player</div>
                <div style="font-size:0.76rem;color:var(--kmp-muted);">${escHtml(guildDetails.guild?.name || 'Discord Server')} ${ms.voiceChannelName ? `• 🔊 ${escHtml(ms.voiceChannelName)}` : ''}</div>
              </div>
            </div>
            <div style="display:flex;gap:.45rem;align-items:center;flex-wrap:wrap;">
              ${ms.stay247Enabled ? `<span class="kmp-badge-live is-on">🔒 24/7 VC Locked</span>` : ''}
              <span class="kmp-badge-live ${isPlaying ? 'is-on' : ''}">${isPlaying ? '● Playing' : cur ? '⏸ Paused' : '○ Idle'}</span>
            </div>
          </div>

          <div class="kmp-grid">
            <!-- Left: Artwork, Visualizer, Seek, Controls, Volume, Universal Link Box -->
            <div class="kmp-card">
              <div class="kmp-hero">
                <div class="kmp-art-wrap ${isPlaying ? 'is-playing' : ''}">
                  <img src="${escHtml(safeUrl(cur?.thumbnail))}" alt="Album Art" />
                </div>
                <div class="kmp-track-meta">
                  <div class="kmp-track-source">
                    <span>${cur ? escHtml(cur.activeSource || 'HD AUDIO') : 'READY TO PLAY'}</span>
                  </div>
                  <h3 class="kmp-track-title" title="${escHtml(cur?.title || '')}">${cur ? escHtml(cur.title) : 'No Track Playing'}</h3>
                  <p class="kmp-track-artist">${cur ? escHtml(cur.author || 'Unknown Artist') : 'Paste a YouTube, Spotify, SoundCloud, or Audio link below'}</p>
                  <div class="kmp-track-req">${cur ? `Requested by ${escHtml(cur.requestedByTag || 'Member')}` : 'Supports Spotify Playlists, Albums & Tracks'}</div>
                  <div class="kmp-visualizer ${isPlaying ? 'is-playing' : ''}" aria-hidden="true">
                    ${'<span class="kmp-vis-bar"></span>'.repeat(18)}
                  </div>
                </div>
              </div>

              <div class="kmp-progress-wrap">
                <input type="range" class="kmp-seek-range" id="kmpSeekRange" min="0" max="${totalSec > 0 ? totalSec : 100}" value="${totalSec > 0 ? Math.min(totalSec, localPosSec) : 0}" ${cur ? '' : 'disabled'} aria-label="Seek song position" />
                <div class="kmp-time-row">
                  <span id="kmpCurTime">${fmtTime(localPosSec)}</span>
                  <span id="kmpTotTime">${totalSec > 0 ? fmtTime(totalSec) : (cur?.durationText || '0:00')}</span>
                </div>
              </div>

              <div class="kmp-controls">
                <button type="button" class="kmp-btn kmp-btn-sm ${ms.autoplay ? 'is-active' : ''}" id="kmpAutoplayBtn" title="Toggle Autoplay">✨ Auto</button>
                <button type="button" class="kmp-btn kmp-btn-sm" id="kmpSeekBackBtn" ${cur ? '' : 'disabled'} title="Seek Backward 15s">⏪ 15s</button>
                <button type="button" class="kmp-btn" id="kmpPrevBtn" ${(ms.historyCount || 0) > 0 ? '' : 'disabled'} title="Previous Song">⏮️</button>
                <button type="button" class="kmp-btn kmp-btn-play" id="kmpPlayToggleBtn" ${cur ? '' : 'disabled'} title="${ms.paused ? 'Resume' : 'Pause'}">${ms.paused || !cur ? '▶️' : '⏸️'}</button>
                <button type="button" class="kmp-btn" id="kmpSkipBtn" ${cur || (ms.queue?.length || 0) > 0 ? '' : 'disabled'} title="Skip Song">⏭️</button>
                <button type="button" class="kmp-btn kmp-btn-sm" id="kmpSeekFwdBtn" ${cur ? '' : 'disabled'} title="Seek Forward 15s">15s ⏩</button>
                <button type="button" class="kmp-btn kmp-btn-danger" id="kmpStopBtn" ${cur ? '' : 'disabled'} title="Stop">⏹️</button>
                <button type="button" class="kmp-btn kmp-btn-sm" id="kmpShuffleBtn" ${(ms.queue?.length || 0) > 1 ? '' : 'disabled'} title="Shuffle Queue">🔀</button>
                <button type="button" class="kmp-btn kmp-btn-sm ${ms.loop === 'track' ? 'is-active' : ''}" id="kmpLoopTrackBtn" ${cur ? '' : 'disabled'} title="Repeat Current Track">🔁 Track</button>
                <button type="button" class="kmp-btn kmp-btn-sm ${ms.loop === 'queue' ? 'is-active' : ''}" id="kmpLoopQueueBtn" ${cur ? '' : 'disabled'} title="Repeat Queue">🔂 Queue</button>
                <button type="button" class="kmp-btn kmp-btn-sm kmp-btn-danger" id="kmpDisconnectBtn" ${ms.voiceChannelName ? '' : 'disabled'} title="Disconnect / Leave VC">🔌 Leave</button>
              </div>

              <div class="kmp-volume-row">
                <button type="button" class="kmp-btn kmp-btn-sm" id="kmpVolDownBtn" title="Volume -10%">🔉</button>
                <input type="range" class="kmp-vol-range" id="kmpVolRange" min="0" max="${Number(ms.maxVolume ?? 200)}" value="${vol}" aria-label="Volume slider" />
                <button type="button" class="kmp-btn kmp-btn-sm" id="kmpVolUpBtn" title="Volume +10%">🔊</button>
                <span class="kmp-vol-pct" id="kmpVolPct">${vol}%</span>
              </div>

              <div class="kmp-input-box">
                <input class="kmp-input" id="kmpQueryInput" placeholder="Paste YouTube, Spotify Playlist/Album/Track, SoundCloud, Audio URL, or song name..." />
                <div class="kmp-input-actions">
                  <select class="kmp-select" id="kmpVcSelect" ${ms.stay247Enabled ? 'disabled' : ''}>
                    ${ms.stay247Enabled
                      ? `<option value="${escHtml(ms.lockedChannelId)}">🔒 Locked 24/7 VC</option>`
                      : optHtml(ch.voice, ms.voiceChannelId || '', '— Auto / Joined VC —')}
                  </select>
                  <button type="button" class="kmp-btn" id="kmpPlayNextBtn" title="Insert right after current song">⚡ Play Next</button>
                  <button type="button" class="kmp-btn kmp-btn-primary" id="kmpAddQueueBtn">➕ ADD TO QUEUE</button>
                </div>
              </div>

              <div class="kmp-status-banner ${statusBanner.type === 'err' ? 'is-err' : statusBanner.type === 'ok' ? 'is-ok' : ''}" id="kmpStatusBanner">${escHtml(statusBanner.text)}</div>

              ${spImport ? `
                <div class="kmp-spotify-card">
                  <img src="${escHtml(safeUrl(spImport.coverUrl))}" alt="Spotify Cover" />
                  <div style="min-width:0;flex:1;">
                    <div style="font-size:.7rem;font-weight:800;color:#86efac;text-transform:uppercase;letter-spacing:.06em;">Spotify ${escHtml(spImport.kind || 'Playlist')} Imported</div>
                    <div style="font-weight:700;font-size:.9rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(spImport.name)}</div>
                    <div style="font-size:.75rem;color:var(--kmp-muted);">${escHtml(spImport.owner)} • ${escHtml(spImport.importedCount)} / ${escHtml(spImport.totalTracks)} tracks queued</div>
                  </div>
                </div>
              ` : ''}
            </div>

            <!-- Right: Queue Management (Drag & Drop), Live Lyrics, Per-Server Settings -->
            <div class="kmp-card">
              <div class="kmp-subtabs">
                <button type="button" class="kmp-subtab ${rightTab === 'queue' ? 'is-active' : ''}" data-subtab="queue">📜 Queue (${escHtml(ms.queue?.length || 0)})</button>
                <button type="button" class="kmp-subtab ${rightTab === 'lyrics' ? 'is-active' : ''}" data-subtab="lyrics">🎤 Lyrics</button>
                <button type="button" class="kmp-subtab ${rightTab === 'settings' ? 'is-active' : ''}" data-subtab="settings">⚙️ Settings</button>
              </div>
              <div id="kmpRightPane"></div>
            </div>
          </div>
        </div>
      `;

      // Bind left player controls
      containerEl.querySelector('#kmpPlayToggleBtn')?.addEventListener('click', () => apiMusic('toggle'));
      containerEl.querySelector('#kmpSkipBtn')?.addEventListener('click', () => apiMusic('skip'));
      containerEl.querySelector('#kmpPrevBtn')?.addEventListener('click', () => apiMusic('previous'));
      containerEl.querySelector('#kmpStopBtn')?.addEventListener('click', () => apiMusic('stop'));
      containerEl.querySelector('#kmpDisconnectBtn')?.addEventListener('click', () => apiMusic('disconnect'));
      containerEl.querySelector('#kmpShuffleBtn')?.addEventListener('click', () => apiMusic('shuffle'));
      containerEl.querySelector('#kmpSeekBackBtn')?.addEventListener('click', () => apiMusic('seekbackward', { delta: 15 }));
      containerEl.querySelector('#kmpSeekFwdBtn')?.addEventListener('click', () => apiMusic('seekforward', { delta: 15 }));
      containerEl.querySelector('#kmpLoopTrackBtn')?.addEventListener('click', () => apiMusic('loop', { mode: ms.loop === 'track' ? 'off' : 'track' }));
      containerEl.querySelector('#kmpLoopQueueBtn')?.addEventListener('click', () => apiMusic('loop', { mode: ms.loop === 'queue' ? 'off' : 'queue' }));
      containerEl.querySelector('#kmpAutoplayBtn')?.addEventListener('click', () => apiMusic('autoplay', { enabled: !ms.autoplay }));

      // Volume slider + +/- buttons (0–200% capped by maxVolume)
      const maxVol = Number(ms.maxVolume ?? 200);
      const volSlider = containerEl.querySelector('#kmpVolRange');
      const volPct = containerEl.querySelector('#kmpVolPct');
      volSlider?.addEventListener('input', () => {
        if (volPct) volPct.textContent = `${volSlider.value}%`;
        clearTimeout(volTimer);
        volTimer = setTimeout(() => apiMusic('volume', { volume: Number(volSlider.value) }, true), 180);
      });
      containerEl.querySelector('#kmpVolDownBtn')?.addEventListener('click', () => {
        const next = Math.max(0, Number(volSlider?.value ?? vol) - 10);
        apiMusic('volume', { volume: next });
      });
      containerEl.querySelector('#kmpVolUpBtn')?.addEventListener('click', () => {
        const next = Math.min(maxVol, Number(volSlider?.value ?? vol) + 10);
        apiMusic('volume', { volume: next });
      });

      // Seek bar
      const seekEl = containerEl.querySelector('#kmpSeekRange');
      seekEl?.addEventListener('input', () => {
        isSeeking = true;
        localPosSec = Number(seekEl.value || 0);
        const curTimeEl = containerEl.querySelector('#kmpCurTime');
        if (curTimeEl) curTimeEl.textContent = fmtTime(localPosSec);
      });
      seekEl?.addEventListener('change', async () => {
        const target = Number(seekEl.value || 0);
        await apiMusic('seek', { seconds: target });
        isSeeking = false;
      });

      // Add to queue & Play Next
      const submitTrack = async (playNext) => {
        if (busyAction) return;
        const inputEl = containerEl.querySelector('#kmpQueryInput');
        const query = inputEl?.value.trim();
        if (!query) {
          setBanner('err', 'Paste a YouTube, Spotify, SoundCloud, Audio URL, or song name.');
          return;
        }
        const vcId = containerEl.querySelector('#kmpVcSelect')?.value || '';
        const addBtn = containerEl.querySelector('#kmpAddQueueBtn');
        const nextBtn = containerEl.querySelector('#kmpPlayNextBtn');
        if (addBtn) { addBtn.disabled = true; addBtn.textContent = '⏳ Loading...'; }
        if (nextBtn) nextBtn.disabled = true;

        const ok = await apiMusic(playNext ? 'playnext' : 'play', { query, voiceChannelId: vcId });
        if (ok && inputEl) inputEl.value = '';
        if (addBtn) { addBtn.disabled = false; addBtn.textContent = '➕ ADD TO QUEUE'; }
        if (nextBtn) nextBtn.disabled = false;
      };

      containerEl.querySelector('#kmpAddQueueBtn')?.addEventListener('click', () => submitTrack(false));
      containerEl.querySelector('#kmpPlayNextBtn')?.addEventListener('click', () => submitTrack(true));
      containerEl.querySelector('#kmpQueryInput')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitTrack(false);
        }
      });

      // Subtabs
      containerEl.querySelectorAll('.kmp-subtab').forEach(btn => {
        btn.addEventListener('click', () => {
          rightTab = btn.dataset.subtab;
          containerEl.querySelectorAll('.kmp-subtab').forEach(b => b.classList.toggle('is-active', b === btn));
          renderRightPane();
          if (rightTab === 'lyrics') fetchLiveLyrics(false);
        });
      });

      renderRightPane();
    }

    function startTimers() {
      stopTimers();
      tickTimer = setInterval(() => {
        const ms = getState();
        if (ms.current && !ms.paused && !isSeeking) {
          const total = Number(ms.durationSec || ms.current.lengthSeconds || 0);
          localPosSec = total > 0 ? Math.min(total, localPosSec + 1) : localPosSec + 1;
          updateProgressDom();
        }
      }, 1000);
      pollTimer = setInterval(pollLiveState, 3500);
    }

    function stopTimers() {
      if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    }

    return {
      mount(el, nextGuildId, nextDetails) {
        containerEl = el;
        guildId = nextGuildId;
        guildDetails = nextDetails;
        syncLocalPos();
        render();
        startTimers();
      },
      unmount() {
        stopTimers();
        containerEl = null;
      }
    };
  }

  global.KikiMusicPlayer = { createPlayer };
})(window);
