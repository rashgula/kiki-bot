// KIKI Bot - SFW Custom Theme Wallpaper Gallery & Safe Image Proxy
// Fetches strictly SFW (purity=100) curated wallpapers across 10 categories (up to 100 per category)
// with in-memory caching and strict SSRF-safe allowlist proxying for adaptive color extraction.

const axios = require('axios');

const GALLERY_CACHE = new Map(); // cacheKey -> { items, totalAvailable, expiresAt }
const GALLERY_TTL_MS = 45 * 60 * 1000;
const MAX_CACHE_ENTRIES = 120;
const MAX_ITEMS_PER_CATEGORY = 100;
const PAGE_SIZE = 24;

// Strictly SFW (purity=100) curated search profiles for 10 visual categories
const CATEGORIES = [
  {
    id: 'anime',
    label: 'Anime',
    emoji: '⛩️',
    query: 'anime scenery illustration',
    categoriesBitmask: '010',
    fallbackColors: ['#f1664e', '#a855f7', '#1f1629']
  },
  {
    id: 'cute',
    label: 'Cute',
    emoji: '🍓',
    query: 'cute pastel kawaii illustration',
    categoriesBitmask: '010',
    fallbackColors: ['#fb7185', '#f472b6', '#fff5f7']
  },
  {
    id: 'love',
    label: 'Love',
    emoji: '💖',
    query: 'romantic sunset sakura couple',
    categoriesBitmask: '110',
    fallbackColors: ['#ec4899', '#fb7185', '#2a1220']
  },
  {
    id: 'dark',
    label: 'Dark',
    emoji: '🖤',
    query: 'dark gothic aesthetic moon',
    categoriesBitmask: '110',
    fallbackColors: ['#e11d48', '#6366f1', '#0c0a12']
  },
  {
    id: 'cyberpunk',
    label: 'Cyberpunk',
    emoji: '🌆',
    query: 'cyberpunk neon night city',
    categoriesBitmask: '110',
    fallbackColors: ['#06b6d4', '#d946ef', '#090d1a']
  },
  {
    id: 'aesthetic',
    label: 'Aesthetic',
    emoji: '✨',
    query: 'vaporwave aesthetic purple clouds',
    categoriesBitmask: '110',
    fallbackColors: ['#a855f7', '#f472b6', '#160f24']
  },
  {
    id: 'lofi',
    label: 'Cozy Lo-Fi',
    emoji: '☕',
    query: 'lofi rain window night desk',
    categoriesBitmask: '110',
    fallbackColors: ['#f59e0b', '#fb7185', '#1b1412']
  },
  {
    id: 'cosmic',
    label: 'Space & Cosmic',
    emoji: '🌌',
    query: 'nebula galaxy aurora stars',
    categoriesBitmask: '100',
    fallbackColors: ['#8b5cf6', '#38bdf8', '#070b18']
  },
  {
    id: 'nature',
    label: 'Nature & Sakura',
    emoji: '🌸',
    query: 'cherry blossom lake mountains sunset',
    categoriesBitmask: '100',
    fallbackColors: ['#fb7185', '#34d399', '#141a1d']
  },
  {
    id: 'minimal',
    label: 'Minimal Dark',
    emoji: '🧊',
    query: 'minimalist abstract geometric dark',
    categoriesBitmask: '100',
    fallbackColors: ['#f97316', '#94a3b8', '#0e1116']
  }
];

const CATEGORY_MAP = new Map(CATEGORIES.map(c => [c.id, c]));
const ALLOWED_IMAGE_HOSTS = new Set(['w.wallhaven.cc', 'th.wallhaven.cc']);

function getCategories() {
  return CATEGORIES.map(c => ({
    id: c.id,
    label: c.label,
    emoji: c.emoji,
    fallbackColors: c.fallbackColors,
    maxItems: MAX_ITEMS_PER_CATEGORY
  }));
}

function evictExpiredGalleryCache() {
  const now = Date.now();
  for (const [k, v] of GALLERY_CACHE.entries()) {
    if (now > v.expiresAt) GALLERY_CACHE.delete(k);
  }
  while (GALLERY_CACHE.size >= MAX_CACHE_ENTRIES) {
    const first = GALLERY_CACHE.keys().next().value;
    if (!first) break;
    GALLERY_CACHE.delete(first);
  }
}

async function fetchGalleryPage(categoryId = 'anime', pageNum = 1) {
  const cat = CATEGORY_MAP.get(String(categoryId || '').toLowerCase()) || CATEGORIES[0];
  const page = Math.max(1, Math.min(5, parseInt(pageNum, 10) || 1));
  const cacheKey = `${cat.id}:p${page}`;

  const cached = GALLERY_CACHE.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return {
      category: cat.id,
      label: cat.label,
      page,
      pageSize: PAGE_SIZE,
      maxItems: MAX_ITEMS_PER_CATEGORY,
      totalAvailable: cached.totalAvailable,
      items: cached.items,
      cached: true
    };
  }

  const params = new URLSearchParams({
    q: cat.query,
    categories: cat.categoriesBitmask,
    purity: '100', // Strict SFW only
    sorting: 'favorites',
    order: 'desc',
    atleast: '1280x720',
    page: String(page)
  });

  const resp = await axios.get(`https://wallhaven.cc/api/v1/search?${params.toString()}`, {
    headers: { 'User-Agent': 'KIKI-Bot/2.2 (SFW Theme Studio)' },
    timeout: 9000
  });

  const rawRows = Array.isArray(resp?.data?.data) ? resp.data.data : [];
  const remainingQuota = Math.max(0, MAX_ITEMS_PER_CATEGORY - (page - 1) * PAGE_SIZE);
  const sliced = rawRows.slice(0, remainingQuota);

  const items = sliced
    .filter(row => row?.path && row?.thumbs?.small)
    .map(row => ({
      id: String(row.id || ''),
      thumbUrl: String(row.thumbs.large || row.thumbs.small),
      fullUrl: String(row.path),
      colors: Array.isArray(row.colors) && row.colors.length ? row.colors.slice(0, 5) : cat.fallbackColors,
      width: Number(row.dimension_x) || 1920,
      height: Number(row.dimension_y) || 1080,
      category: cat.id
    }));

  const metaTotal = Math.min(MAX_ITEMS_PER_CATEGORY, Number(resp?.data?.meta?.total || items.length) || MAX_ITEMS_PER_CATEGORY);

  evictExpiredGalleryCache();
  GALLERY_CACHE.set(cacheKey, {
    items,
    totalAvailable: metaTotal,
    expiresAt: Date.now() + GALLERY_TTL_MS
  });

  return {
    category: cat.id,
    label: cat.label,
    page,
    pageSize: PAGE_SIZE,
    maxItems: MAX_ITEMS_PER_CATEGORY,
    totalAvailable: metaTotal,
    items,
    cached: false
  };
}

function isAllowedThemeImageUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:') return false;
    if (!ALLOWED_IMAGE_HOSTS.has(u.hostname.toLowerCase())) return false;
    return true;
  } catch {
    return false;
  }
}

async function fetchAllowedThemeImage(rawUrl) {
  if (!isAllowedThemeImageUrl(rawUrl)) {
    throw new Error('Only verified theme gallery image URLs can be sampled through proxy.');
  }
  const resp = await axios.get(String(rawUrl).trim(), {
    responseType: 'arraybuffer',
    timeout: 9000,
    maxContentLength: 8 * 1024 * 1024,
    maxRedirects: 2,
    headers: { 'User-Agent': 'KIKI-Bot/2.2 (SFW Theme Studio)' }
  });
  const contentType = String(resp.headers['content-type'] || '').toLowerCase().split(';')[0].trim();
  if (!contentType.startsWith('image/')) {
    throw new Error('Remote response is not a valid image.');
  }
  return {
    buffer: Buffer.from(resp.data),
    contentType
  };
}

module.exports = {
  MAX_ITEMS_PER_CATEGORY,
  PAGE_SIZE,
  getCategories,
  fetchGalleryPage,
  isAllowedThemeImageUrl,
  fetchAllowedThemeImage
};
