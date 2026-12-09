// KIKI Custom Theme Engine & 10-Animation Module Studio
(function () {
  const STORAGE_KEY = 'kiki_custom_theme_v1';
  const IDB_NAME = 'kikiCustomThemeDB';
  const IDB_STORE = 'assets';
  const IDB_BG_KEY = 'customBgDataUrl';

  const ANIMATIONS = [
    { id: 'ripple', label: 'Ripple Wave', desc: 'Expanding radial ring' },
    { id: 'neon_pulse', label: 'Neon Pulse', desc: 'Glowing accent shockwave' },
    { id: 'sparkle_burst', label: 'Sparkle Burst', desc: 'Particles burst outward' },
    { id: 'elastic_bounce', label: 'Elastic Bounce', desc: 'Springy pop overshoot' },
    { id: 'cyber_glitch', label: 'Cyber Glitch', desc: 'RGB chromatic jitter' },
    { id: 'jelly_wobble', label: 'Magnetic Jelly', desc: 'Playful rubber skew' },
    { id: 'sweep_flash', label: 'Laser Sweep', desc: 'Glossy beam slash' },
    { id: 'shock_ring', label: 'Shock Ring', desc: 'Dual halo press ring' },
    { id: 'star_pop', label: 'Starlight Pop', desc: 'Bright flare lift' },
    { id: 'tilt_3d', label: '3D Tilt Flip', desc: 'Perspective depth press' }
  ];

  const DEFAULT_CONFIG = {
    enabled: false,
    bgUrl: '',
    bgIsLocal: false,
    bgCategory: 'anime',
    blurPx: 8,
    dimOpacity: 0.48,
    cardOpacity: 0.82,
    autoPalette: true,
    glassTone: 'auto', // auto | dark | light
    accent: '#f1664e',
    accent2: '#a855f7',
    animation: 'ripple'
  };

  let config = loadStoredConfig();
  let galleryState = {
    categories: [],
    activeCat: 'anime',
    page: 1,
    totalAvailable: 100,
    items: [],
    loading: false
  };
  let studioContainer = null;
  let toastFn = () => {};

  function loadStoredConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_CONFIG };
      return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  }

  function saveStoredConfig() {
    try {
      const toSave = { ...config };
      if (toSave.bgIsLocal && String(toSave.bgUrl || '').startsWith('data:')) {
        saveLocalBgToIdb(toSave.bgUrl);
        toSave.bgUrl = '__idb__';
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
    } catch {}
  }

  function openIdb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('IndexedDB unavailable'));
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveLocalBgToIdb(dataUrl) {
    try {
      const db = await openIdb();
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(dataUrl, IDB_BG_KEY);
    } catch {}
  }

  async function loadLocalBgFromIdb() {
    try {
      const db = await openIdb();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(IDB_BG_KEY);
        req.onsuccess = () => resolve(req.result || '');
        req.onerror = () => resolve('');
      });
    } catch {
      return '';
    }
  }

  function escHtml(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function hexToRgb(hex) {
    const clean = String(hex || '').replace('#', '').trim();
    if (!/^[0-9a-f]{6}$/i.test(clean)) return { r: 241, g: 102, b: 78 };
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16)
    };
  }

  function rgbToHex(r, g, b) {
    return '#' + [r, g, b].map(x => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
  }

  function boostSaturation(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max - min < 12) return { r: Math.min(255, r + 40), g: Math.max(40, g - 10), b: Math.min(255, b + 60) };
    const mid = (max + min) / 2;
    return {
      r: Math.max(0, Math.min(255, mid + (r - mid) * 1.28)),
      g: Math.max(0, Math.min(255, mid + (g - mid) * 1.28)),
      b: Math.max(0, Math.min(255, mid + (b - mid) * 1.28))
    };
  }

  function extractColorsFromImageElement(img) {
    const canvas = document.createElement('canvas');
    const size = 48;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;

    let bestScore1 = -1;
    let best1 = { r: 241, g: 102, b: 78 };
    let bestScore2 = -1;
    let best2 = { r: 168, g: 85, b: 247 };
    let lumSum = 0;
    let count = 0;

    for (let i = 0; i < data.length; i += 16) {
      const a = data[i + 3];
      if (a < 128) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      lumSum += lum;
      count += 1;

      const vib = sat * 2.2 + (1 - Math.abs(lum - 0.55));
      if (vib > bestScore1 && lum > 0.14 && lum < 0.9) {
        bestScore1 = vib;
        best1 = { r, g, b };
      }
      const dist = Math.abs(r - best1.r) + Math.abs(g - best1.g) + Math.abs(b - best1.b);
      if (dist > 110 && vib > bestScore2 && lum > 0.15 && lum < 0.9) {
        bestScore2 = vib;
        best2 = { r, g, b };
      }
    }

    const p1 = boostSaturation(best1.r, best1.g, best1.b);
    const p2 = boostSaturation(best2.r, best2.g, best2.b);
    const avgLum = count ? lumSum / count : 0.35;
    return {
      accent: rgbToHex(p1.r, p1.g, p1.b),
      accent2: rgbToHex(p2.r, p2.g, p2.b),
      isDarkBg: avgLum < 0.56
    };
  }

  async function extractAdaptivePalette(imageUrl, fallbackColors = null) {
    if (!imageUrl) return null;
    const isData = String(imageUrl).startsWith('data:');
    const sampleUrl = isData
      ? imageUrl
      : (/^https:\/\/(w|th)\.wallhaven\.cc\//i.test(imageUrl)
          ? `/api/dashboard/theme-image?url=${encodeURIComponent(imageUrl)}`
          : imageUrl);

    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image sample failed'));
        el.src = sampleUrl;
      });
      return extractColorsFromImageElement(img);
    } catch {
      if (Array.isArray(fallbackColors) && fallbackColors.length > 0) {
        const vibrant = fallbackColors.find(h => {
          const { r, g, b } = hexToRgb(h);
          return (Math.max(r, g, b) - Math.min(r, g, b)) > 35;
        }) || fallbackColors[0];
        const secondary = fallbackColors.find(h => h !== vibrant) || '#a855f7';
        return {
          accent: vibrant,
          accent2: secondary,
          isDarkBg: true
        };
      }
      return null;
    }
  }

  function ensureBackgroundNodes() {
    if (!document.getElementById('kikiCustomBgLayer')) {
      const bg = document.createElement('div');
      bg.id = 'kikiCustomBgLayer';
      document.body.prepend(bg);
    }
    if (!document.getElementById('kikiCustomBgScrim')) {
      const scrim = document.createElement('div');
      scrim.id = 'kikiCustomBgScrim';
      document.body.prepend(scrim);
    }
  }

  function applyThemeToDom() {
    ensureBackgroundNodes();
    const root = document.documentElement;
    const bgLayer = document.getElementById('kikiCustomBgLayer');

    if (!config.enabled) {
      root.classList.remove('kiki-theme-active');
      bgLayer.style.backgroundImage = '';
      return;
    }

    root.classList.add('kiki-theme-active');
    const urlStr = config.bgUrl && config.bgUrl !== '__idb__' ? config.bgUrl : '';
    if (urlStr) {
      bgLayer.style.backgroundImage = `url("${urlStr.replace(/"/g, '\\"')}")`;
    } else {
      bgLayer.style.backgroundImage = 'linear-gradient(135deg, #120d1d, #1e1326, #0b0912)';
    }

    const c1 = hexToRgb(config.accent);
    const c2 = hexToRgb(config.accent2);
    const useLightGlass = config.glassTone === 'light';
    const cardAlpha = Math.max(0.4, Math.min(0.96, Number(config.cardOpacity || 0.82)));

    root.style.setProperty('--ct-blur', `${Math.max(0, Math.min(24, Number(config.blurPx ?? 8)))}px`);
    root.style.setProperty('--ct-dim', String(Math.max(0.1, Math.min(0.85, Number(config.dimOpacity ?? 0.48)))));
    root.style.setProperty('--ct-accent', config.accent);
    root.style.setProperty('--ct-accent-2', config.accent2);
    root.style.setProperty('--ct-tint-1', `rgba(${c1.r}, ${c1.g}, ${c1.b}, 0.24)`);
    root.style.setProperty('--ct-tint-2', `rgba(${c2.r}, ${c2.g}, ${c2.b}, 0.2)`);

    if (useLightGlass) {
      root.style.setProperty('--ct-panel-bg', `rgba(255, 250, 246, ${cardAlpha})`);
      root.style.setProperty('--ct-subpanel-bg', 'rgba(36, 27, 22, 0.05)');
      root.style.setProperty('--ct-nav-bg', 'rgba(255, 250, 246, 0.82)');
      root.style.setProperty('--ct-input-bg', 'rgba(255, 255, 255, 0.82)');
      root.style.setProperty('--ct-border', `rgba(${c1.r}, ${c1.g}, ${c1.b}, 0.26)`);
      root.style.setProperty('--ct-text', '#241b16');
      root.style.setProperty('--ct-text-muted', '#5b4d44');
    } else {
      root.style.setProperty('--ct-panel-bg', `rgba(14, 11, 20, ${cardAlpha})`);
      root.style.setProperty('--ct-subpanel-bg', 'rgba(255, 255, 255, 0.06)');
      root.style.setProperty('--ct-nav-bg', 'rgba(12, 9, 18, 0.78)');
      root.style.setProperty('--ct-input-bg', 'rgba(8, 6, 12, 0.65)');
      root.style.setProperty('--ct-border', `rgba(${c1.r}, ${c1.g}, ${c1.b}, 0.3)`);
      root.style.setProperty('--ct-text', '#f7f2ed');
      root.style.setProperty('--ct-text-muted', 'rgba(242, 232, 224, 0.78)');
    }
  }

  // Trigger any of the 10 animations on target element
  function triggerButtonAnimation(targetEl, animId, clientX, clientY) {
    if (!targetEl) return;
    const fx = animId || config.animation || 'ripple';

    if (fx === 'ripple') {
      targetEl.classList.add('ct-anim-host');
      const rect = targetEl.getBoundingClientRect();
      const span = document.createElement('span');
      span.className = 'ct-fx-ripple-el';
      const size = Math.max(rect.width, rect.height, 40);
      span.style.width = size + 'px';
      span.style.height = size + 'px';
      span.style.left = (clientX ? clientX - rect.left : rect.width / 2) + 'px';
      span.style.top = (clientY ? clientY - rect.top : rect.height / 2) + 'px';
      targetEl.appendChild(span);
      setTimeout(() => span.remove(), 600);
      return;
    }

    if (fx === 'sweep_flash') {
      targetEl.classList.add('ct-anim-host');
      const beam = document.createElement('span');
      beam.className = 'ct-fx-sweep-el';
      targetEl.appendChild(beam);
      setTimeout(() => beam.remove(), 500);
      return;
    }

    if (fx === 'sparkle_burst') {
      const rect = targetEl.getBoundingClientRect();
      const cx = clientX || (rect.left + rect.width / 2);
      const cy = clientY || (rect.top + rect.height / 2);
      for (let i = 0; i < 8; i++) {
        const spark = document.createElement('span');
        spark.className = 'ct-fx-spark';
        const angle = (Math.PI * 2 * i) / 8;
        const dist = 24 + (i % 2) * 14;
        spark.style.left = cx + 'px';
        spark.style.top = cy + 'px';
        spark.style.background = i % 2 === 0 ? (config.accent || '#f1664e') : (config.accent2 || '#a855f7');
        spark.style.setProperty('--dx', `${Math.round(Math.cos(angle) * dist)}px`);
        spark.style.setProperty('--dy', `${Math.round(Math.sin(angle) * dist)}px`);
        document.body.appendChild(spark);
        setTimeout(() => spark.remove(), 620);
      }
      return;
    }

    const cls = `ct-anim-${fx}`;
    targetEl.classList.remove(cls);
    void targetEl.offsetWidth;
    targetEl.classList.add(cls);
    setTimeout(() => targetEl.classList.remove(cls), 560);
  }

  // Global module button click listener when custom theme is enabled
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.dash-nav-btn, .guild-pill, .wg-btn, .mp-btn, .ct-anim-card');
    if (!btn) return;
    if (btn.classList.contains('ct-anim-card')) {
      triggerButtonAnimation(btn, btn.dataset.animId, e.clientX, e.clientY);
      return;
    }
    if (config.enabled) {
      triggerButtonAnimation(btn, config.animation, e.clientX, e.clientY);
    }
  });

  async function loadGallery(catId, page = 1, append = false) {
    if (!studioContainer) return;
    galleryState.loading = true;
    galleryState.activeCat = catId || galleryState.activeCat;
    galleryState.page = page;
    renderGallerySection();

    try {
      const res = await fetch(`/api/dashboard/theme-gallery?category=${encodeURIComponent(galleryState.activeCat)}&page=${page}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load theme gallery.');
      if (Array.isArray(data.categories)) galleryState.categories = data.categories;
      galleryState.totalAvailable = data.totalAvailable || 100;
      galleryState.items = append ? [...galleryState.items, ...(data.items || [])] : (data.items || []);
    } catch (err) {
      toastFn('❌ ' + (err.message || 'Gallery fetch error'));
    } finally {
      galleryState.loading = false;
      renderGallerySection();
    }
  }

  async function applyWallpaper(url, fallbackColors = null, isLocal = false) {
    config.enabled = true;
    config.bgUrl = url;
    config.bgIsLocal = Boolean(isLocal);

    if (config.autoPalette) {
      toastFn('🎨 Matching dashboard colors to background...');
      const extracted = await extractAdaptivePalette(url, fallbackColors);
      if (extracted) {
        config.accent = extracted.accent;
        config.accent2 = extracted.accent2;
      }
    }

    saveStoredConfig();
    applyThemeToDom();
    if (studioContainer) mountStudio(studioContainer, { onToast: toastFn });
    toastFn('✨ Custom Theme updated!');
  }

  function renderGallerySection() {
    const catBox = document.getElementById('ctCatPills');
    const gridBox = document.getElementById('ctGalleryGrid');
    const footerBox = document.getElementById('ctGalleryFooter');
    if (!catBox || !gridBox) return;

    catBox.innerHTML = (galleryState.categories || []).map(c => `
      <button type="button" class="ct-cat-pill ${c.id === galleryState.activeCat ? 'is-active' : ''}" data-ct-cat="${escHtml(c.id)}">
        ${escHtml(c.emoji)} ${escHtml(c.label)}
      </button>
    `).join('');

    if (galleryState.loading && galleryState.items.length === 0) {
      gridBox.innerHTML = '<div style="grid-column:1/-1;padding:1.4rem;text-align:center;opacity:.8;">⏳ Loading curated wallpapers...</div>';
      if (footerBox) footerBox.innerHTML = '';
      return;
    }

    if (galleryState.items.length === 0) {
      gridBox.innerHTML = '<div style="grid-column:1/-1;padding:1.2rem;text-align:center;opacity:.8;">No wallpapers loaded right now. Try uploading your own image/GIF or pasting a URL above.</div>';
      if (footerBox) footerBox.innerHTML = '';
      return;
    }

    gridBox.innerHTML = galleryState.items.map((item, idx) => {
      const isSelected = config.enabled && config.bgUrl === item.fullUrl;
      const dots = (item.colors || []).slice(0, 3).map(clr => `<span style="background:${escHtml(clr)}"></span>`).join('');
      return `
        <button type="button" class="ct-thumb-card ${isSelected ? 'is-active' : ''}" data-idx="${idx}" title="Apply wallpaper & auto-match colors">
          <img src="${escHtml(item.thumbUrl)}" alt="${escHtml(item.category)} wallpaper" loading="lazy" />
          <div class="ct-thumb-dots">${dots}</div>
        </button>`;
    }).join('');

    if (footerBox) {
      const canLoadMore = galleryState.items.length < galleryState.totalAvailable && galleryState.page < 5;
      footerBox.innerHTML = `
        <small>Showing ${galleryState.items.length} of ${galleryState.totalAvailable} curated SFW wallpapers in this category</small>
        ${canLoadMore
          ? `<button type="button" class="wg-btn wg-btn-ghost wg-btn-sm" id="ctLoadMoreBtn" ${galleryState.loading ? 'disabled' : ''}>${galleryState.loading ? 'Loading...' : 'Load More (+24)'}</button>`
          : ''}
      `;
      const lm = document.getElementById('ctLoadMoreBtn');
      if (lm) {
        lm.addEventListener('click', () => loadGallery(galleryState.activeCat, galleryState.page + 1, true));
      }
    }
  }

  function mountStudio(containerEl, opts = {}) {
    studioContainer = containerEl;
    if (opts.onToast) toastFn = opts.onToast;

    containerEl.innerHTML = `
      <div class="ct-studio-wrap">
        <div class="ct-top-bar">
          <div>
            <h2 style="margin:0 0 .25rem;font-size:1.35rem;">🎨 Custom Theme Studio</h2>
            <p style="margin:0;font-size:.86rem;opacity:.82;">Decorate your dashboard with custom images/GIFs, blur, adaptive colors, and 10 module button animations.</p>
          </div>
          <div style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;">
            <label class="ct-swatch-pill" style="cursor:pointer;">
              <input type="checkbox" class="dash-switch" id="ctEnableToggle" ${config.enabled ? 'checked' : ''} />
              <span>${config.enabled ? 'Custom Theme ON' : 'Custom Theme OFF'}</span>
            </label>
            <button type="button" class="wg-btn wg-btn-ghost wg-btn-sm" id="ctResetBtn">Reset Default</button>
          </div>
        </div>

        <!-- 1. Custom Background Image / Animated GIF + Blur & Glass Sliders -->
        <div class="ct-section-card">
          <h3 class="ct-section-title">🖼️ Custom Background Image or GIF</h3>
          <p class="ct-section-sub">Upload any PNG/JPG/WEBP/Animated GIF or paste an HTTPS link. Colors automatically adapt to your background.</p>

          <div style="display:flex;flex-wrap:wrap;gap:.65rem;margin-bottom:.9rem;align-items:center;">
            <label class="wg-btn wg-btn-primary wg-btn-sm" style="cursor:pointer;">
              📁 Upload Image / GIF
              <input type="file" id="ctBgFileInput" accept="image/*" style="display:none;" />
            </label>
            <input class="dash-input" id="ctBgUrlInput" placeholder="Paste HTTPS image or GIF URL..." value="${config.bgIsLocal ? '' : escHtml(config.bgUrl)}" style="flex:1;min-width:210px;" />
            <button type="button" class="wg-btn wg-btn-ghost wg-btn-sm" id="ctApplyUrlBtn">Apply URL</button>
          </div>

          <div class="ct-controls-grid">
            <div class="ct-slider-box">
              <div class="ct-slider-head"><span>Background Blur</span><b id="ctBlurVal">${Number(config.blurPx)}px</b></div>
              <input type="range" class="ct-range" id="ctBlurSlider" min="0" max="24" step="1" value="${Number(config.blurPx)}" />
            </div>
            <div class="ct-slider-box">
              <div class="ct-slider-head"><span>Backdrop Darkness</span><b id="ctDimVal">${Math.round(Number(config.dimOpacity) * 100)}%</b></div>
              <input type="range" class="ct-range" id="ctDimSlider" min="10" max="85" step="1" value="${Math.round(Number(config.dimOpacity) * 100)}" />
            </div>
            <div class="ct-slider-box">
              <div class="ct-slider-head"><span>Panel Glass Opacity</span><b id="ctCardAlphaVal">${Math.round(Number(config.cardOpacity) * 100)}%</b></div>
              <input type="range" class="ct-range" id="ctCardAlphaSlider" min="40" max="96" step="1" value="${Math.round(Number(config.cardOpacity) * 100)}" />
            </div>
          </div>
        </div>

        <!-- 2. Adaptive Dashboard Colors -->
        <div class="ct-section-card">
          <h3 class="ct-section-title">🌈 Adaptive Dashboard Colors</h3>
          <p class="ct-section-sub">Colors sync from your selected image/GIF, or fine-tune accent tones manually below.</p>
          <div class="ct-swatch-row">
            <label class="ct-swatch-pill" style="cursor:pointer;">
              <input type="checkbox" id="ctAutoPaletteToggle" ${config.autoPalette ? 'checked' : ''} />
              <span>Auto-Match from Background</span>
            </label>
            <label class="ct-swatch-pill" style="cursor:pointer;">
              <input type="color" id="ctAccentPicker" value="${escHtml(config.accent)}" style="width:22px;height:22px;border:none;background:none;padding:0;cursor:pointer;" />
              <span>Primary Accent</span>
            </label>
            <label class="ct-swatch-pill" style="cursor:pointer;">
              <input type="color" id="ctAccent2Picker" value="${escHtml(config.accent2)}" style="width:22px;height:22px;border:none;background:none;padding:0;cursor:pointer;" />
              <span>Secondary Glow</span>
            </label>
            <select class="dash-select" id="ctGlassToneSelect" style="width:auto;min-width:140px;padding:.38rem .75rem;font-size:.78rem;">
              <option value="auto" ${config.glassTone === 'auto' ? 'selected' : ''}>Glass: Auto (Dark)</option>
              <option value="dark" ${config.glassTone === 'dark' ? 'selected' : ''}>Glass: Dark Obsidian</option>
              <option value="light" ${config.glassTone === 'light' ? 'selected' : ''}>Glass: Light Frosted</option>
            </select>
          </div>
        </div>

        <!-- 3. 10 Module Button Click Animations -->
        <div class="ct-section-card">
          <h3 class="ct-section-title">✨ 10 Module Button Click Animations</h3>
          <p class="ct-section-sub">Click any animation card to preview it live — your selection automatically fires on every module &amp; dashboard button click.</p>
          <div class="ct-anim-grid" id="ctAnimGrid">
            ${ANIMATIONS.map((a, idx) => `
              <button type="button" class="ct-anim-card ${config.animation === a.id ? 'is-selected' : ''}" data-anim-id="${escHtml(a.id)}">
                <b>${idx + 1}. ${escHtml(a.label)}</b>
                <small>${escHtml(a.desc)}</small>
              </button>
            `).join('')}
          </div>
        </div>

        <!-- 4. 10 Curated Background Categories (Up to 100 SFW Wallpapers per Category) -->
        <div class="ct-section-card">
          <h3 class="ct-section-title">🗂️ Recommended Wallpaper Categories (10 Categories × up to 100 Images)</h3>
          <p class="ct-section-sub">Don't have an image handy? Pick any category below and click a wallpaper to apply + auto-style your dashboard.</p>
          <div class="ct-cat-pills" id="ctCatPills"></div>
          <div class="ct-gallery-grid" id="ctGalleryGrid"></div>
          <div id="ctGalleryFooter" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.5rem;margin-top:.85rem;"></div>
        </div>
      </div>
    `;

    // Wire Studio Events
    document.getElementById('ctEnableToggle').addEventListener('change', (e) => {
      config.enabled = e.target.checked;
      saveStoredConfig();
      applyThemeToDom();
      toastFn(config.enabled ? '🎨 Custom Theme enabled!' : 'Custom Theme turned off');
    });

    document.getElementById('ctResetBtn').addEventListener('click', () => {
      config = { ...DEFAULT_CONFIG };
      saveStoredConfig();
      applyThemeToDom();
      mountStudio(containerEl, { onToast: toastFn });
      toastFn('↩️ Reset to KIKI default theme');
    });

    document.getElementById('ctBgFileInput').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > 8 * 1024 * 1024) {
        toastFn('❌ File too large! Keep images/GIFs under 8MB.');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          applyWallpaper(reader.result, null, true);
        }
      };
      reader.readAsDataURL(file);
    });

    document.getElementById('ctApplyUrlBtn').addEventListener('click', () => {
      const url = document.getElementById('ctBgUrlInput').value.trim();
      if (!/^https:\/\//i.test(url)) {
        toastFn('❌ Please enter a valid https:// image or GIF URL.');
        return;
      }
      applyWallpaper(url, null, false);
    });

    document.getElementById('ctBlurSlider').addEventListener('input', (e) => {
      config.blurPx = Number(e.target.value);
      config.enabled = true;
      document.getElementById('ctBlurVal').textContent = `${config.blurPx}px`;
      applyThemeToDom();
      saveStoredConfig();
    });

    document.getElementById('ctDimSlider').addEventListener('input', (e) => {
      config.dimOpacity = Number(e.target.value) / 100;
      config.enabled = true;
      document.getElementById('ctDimVal').textContent = `${e.target.value}%`;
      applyThemeToDom();
      saveStoredConfig();
    });

    document.getElementById('ctCardAlphaSlider').addEventListener('input', (e) => {
      config.cardOpacity = Number(e.target.value) / 100;
      config.enabled = true;
      document.getElementById('ctCardAlphaVal').textContent = `${e.target.value}%`;
      applyThemeToDom();
      saveStoredConfig();
    });

    document.getElementById('ctAutoPaletteToggle').addEventListener('change', (e) => {
      config.autoPalette = e.target.checked;
      saveStoredConfig();
    });

    document.getElementById('ctAccentPicker').addEventListener('input', (e) => {
      config.accent = e.target.value;
      config.enabled = true;
      applyThemeToDom();
      saveStoredConfig();
    });

    document.getElementById('ctAccent2Picker').addEventListener('input', (e) => {
      config.accent2 = e.target.value;
      config.enabled = true;
      applyThemeToDom();
      saveStoredConfig();
    });

    document.getElementById('ctGlassToneSelect').addEventListener('change', (e) => {
      config.glassTone = e.target.value;
      config.enabled = true;
      applyThemeToDom();
      saveStoredConfig();
    });

    document.getElementById('ctAnimGrid').addEventListener('click', (e) => {
      const card = e.target.closest('.ct-anim-card');
      if (!card) return;
      config.animation = card.dataset.animId;
      config.enabled = true;
      document.querySelectorAll('.ct-anim-card').forEach(el => el.classList.toggle('is-selected', el === card));
      saveStoredConfig();
      applyThemeToDom();
      toastFn(`✨ Module animation: ${card.querySelector('b')?.textContent || config.animation}`);
    });

    document.getElementById('ctCatPills').addEventListener('click', (e) => {
      const pill = e.target.closest('[data-ct-cat]');
      if (!pill) return;
      loadGallery(pill.dataset.ctCat, 1, false);
    });

    document.getElementById('ctGalleryGrid').addEventListener('click', (e) => {
      const card = e.target.closest('.ct-thumb-card');
      if (!card) return;
      const item = galleryState.items[Number(card.dataset.idx)];
      if (!item) return;
      applyWallpaper(item.fullUrl, item.colors, false);
    });

    if (galleryState.items.length === 0) {
      loadGallery(galleryState.activeCat || 'anime', 1, false);
    } else {
      renderGallerySection();
    }
  }

  // Hydrate persisted background (including IndexedDB large GIFs) on load
  (async function bootstrap() {
    if (config.bgUrl === '__idb__') {
      const restored = await loadLocalBgFromIdb();
      if (restored) config.bgUrl = restored;
      else config.bgUrl = '';
    }
    applyThemeToDom();
  })();

  window.KikiCustomTheme = {
    ANIMATIONS,
    mountStudio,
    applyThemeToDom,
    triggerButtonAnimation
  };
})();
