// KIKI Bot - Pure Node.js Server-Signed Human Verification Engine
// Renders tamper-resistant PNG puzzle slider & bitmap code challenges without native canvas dependencies.

const crypto = require('crypto');
const zlib = require('zlib');
const DevSecrets = require('./devSecrets.js');

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const PASS_TTL_MS = 10 * 60 * 1000;
const SLIDER_TOLERANCE_PX = 14;
const BG_WIDTH = 280;
const BG_HEIGHT = 104;
const PIECE_SIZE = 36;

// Bounded replay-prevention stores
const USED_CHALLENGES = new Map(); // challengeId -> expiresAt
const HUMAN_PASSES = new Map();    // passId -> { ipHash, expiresAt, uses, maxUses }
const MAX_USED_CHALLENGES = 3000;
const MAX_HUMAN_PASSES = 2000;

function evictMapToCap(map, cap) {
  while (map.size >= cap) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

// Crisp 5x7 pixel font for backup Security Code mode (uppercase + digits, no ambiguous 0/O/1/I/L)
const FONT_5X7 = {
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  'A': ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  'C': ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  'D': ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  'E': ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  'F': ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  'G': ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  'H': ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  'J': ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  'K': ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  'M': ['10001', '11011', '10101', '10001', '10001', '10001', '10001'],
  'N': ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  'P': ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  'Q': ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  'R': ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  'T': ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  'U': ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  'V': ['10001', '10001', '10001', '10001', '01010', '01010', '00100'],
  'W': ['10001', '10001', '10001', '10001', '10101', '11011', '10001'],
  'X': ['10001', '01010', '00100', '00100', '00100', '01010', '10001'],
  'Y': ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  'Z': ['11111', '00001', '00010', '00100', '01000', '10000', '11111']
};
const CODE_ALPHABET = Object.keys(FONT_5X7);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, dataBuf) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(dataBuf.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, dataBuf])), 0);
  return Buffer.concat([len, typeBuf, dataBuf, crc]);
}

function encodeRgbaPng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0))
  ]).toString('base64');
}

function blendPixel(buf, width, height, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= width || y >= height || a <= 0) return;
  const idx = (y * width + x) * 4;
  const alpha = a / 255;
  const inv = 1 - alpha;
  buf[idx] = Math.round(buf[idx] * inv + r * alpha);
  buf[idx + 1] = Math.round(buf[idx + 1] * inv + g * alpha);
  buf[idx + 2] = Math.round(buf[idx + 2] * inv + b * alpha);
  buf[idx + 3] = Math.min(255, Math.round(buf[idx + 3] + a * (1 - buf[idx + 3] / 255)));
}

function setPixel(buf, width, height, x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const idx = (y * width + x) * 4;
  buf[idx] = r;
  buf[idx + 1] = g;
  buf[idx + 2] = b;
  buf[idx + 3] = a;
}

function isInsidePuzzleMask(lx, ly, size = PIECE_SIZE) {
  const pad = 5;
  const x0 = pad;
  const y0 = pad;
  const x1 = size - pad;
  const y1 = size - pad;
  const r = 6;

  // Rounded base square
  let inBase = false;
  if (lx >= x0 && lx < x1 && ly >= y0 && ly < y1) {
    inBase = true;
    const dx = Math.min(lx - x0, x1 - 1 - lx);
    const dy = Math.min(ly - y0, y1 - 1 - ly);
    if (dx < r && dy < r) {
      const rx = r - 1 - dx;
      const ry = r - 1 - dy;
      if (rx * rx + ry * ry > r * r) inBase = false;
    }
  }

  // Top & right jigsaw tabs for unmistakable puzzle silhouette
  const topCx = size / 2;
  const topCy = pad;
  const topDist = (lx - topCx) ** 2 + (ly - topCy) ** 2;
  const inTopTab = topDist <= 28;

  const rightCx = size - pad;
  const rightCy = size / 2;
  const rightDist = (lx - rightCx) ** 2 + (ly - rightCy) ** 2;
  const inRightTab = rightDist <= 28;

  return inBase || inTopTab || inRightTab;
}

function isPuzzleEdge(lx, ly, size = PIECE_SIZE) {
  if (!isInsidePuzzleMask(lx, ly, size)) return false;
  return (
    !isInsidePuzzleMask(lx - 1, ly, size) ||
    !isInsidePuzzleMask(lx + 1, ly, size) ||
    !isInsidePuzzleMask(lx, ly - 1, size) ||
    !isInsidePuzzleMask(lx, ly + 1, size)
  );
}

function renderSliderImages(targetX, targetY) {
  const bg = Buffer.alloc(BG_WIDTH * BG_HEIGHT * 4);
  const hueOffset = crypto.randomInt(0, 24);

  // Espresso-to-coral editorial dark backdrop + subtle noise grid + decoys
  for (let y = 0; y < BG_HEIGHT; y++) {
    for (let x = 0; x < BG_WIDTH; x++) {
      const tx = x / BG_WIDTH;
      const ty = y / BG_HEIGHT;
      let r = Math.round(24 + tx * 34 + ty * 12 + hueOffset * 0.4);
      let g = Math.round(16 + tx * 14 + (1 - ty) * 10);
      let b = Math.round(14 + (1 - tx) * 18 + ty * 8);

      // Subtle diagonal weave lines
      if ((x + y * 2) % 19 === 0) {
        r += 10; g += 6; b += 5;
      }
      // Subtle coral radial glow
      const glow = Math.exp(-(((x - (targetX + 18)) ** 2) / 3800 + ((y - (targetY + 18)) ** 2) / 1800));
      r = Math.min(255, Math.round(r + glow * 42));
      g = Math.min(255, Math.round(g + glow * 16));
      b = Math.min(255, Math.round(b + glow * 12));

      setPixel(bg, BG_WIDTH, BG_HEIGHT, x, y, r, g, b, 255);
    }
  }

  // Random decorative circles/arcs so background isn't flat
  for (let i = 0; i < 6; i++) {
    const cx = crypto.randomInt(20, BG_WIDTH - 20);
    const cy = crypto.randomInt(14, BG_HEIGHT - 14);
    const rad = crypto.randomInt(8, 20);
    for (let y = Math.max(0, cy - rad); y <= Math.min(BG_HEIGHT - 1, cy + rad); y++) {
      for (let x = Math.max(0, cx - rad); x <= Math.min(BG_WIDTH - 1, cx + rad); x++) {
        const d = (x - cx) ** 2 + (y - cy) ** 2;
        if (d <= rad * rad && d >= (rad - 2) * (rad - 2)) {
          blendPixel(bg, BG_WIDTH, BG_HEIGHT, x, y, 244, 232, 219, 45);
        }
      }
    }
  }

  // Cutout slot at (targetX, targetY)
  for (let ly = 0; ly < PIECE_SIZE; ly++) {
    for (let lx = 0; lx < PIECE_SIZE; lx++) {
      if (!isInsidePuzzleMask(lx, ly)) continue;
      const gx = targetX + lx;
      const gy = targetY + ly;
      if (isPuzzleEdge(lx, ly)) {
        blendPixel(bg, BG_WIDTH, BG_HEIGHT, gx, gy, 255, 214, 198, 225);
      } else {
        blendPixel(bg, BG_WIDTH, BG_HEIGHT, gx, gy, 8, 5, 4, 178);
      }
    }
  }

  // Movable Coral-Cream Puzzle Piece PNG
  const piece = Buffer.alloc(PIECE_SIZE * PIECE_SIZE * 4);
  for (let ly = 0; ly < PIECE_SIZE; ly++) {
    for (let lx = 0; lx < PIECE_SIZE; lx++) {
      if (!isInsidePuzzleMask(lx, ly)) continue;
      if (isPuzzleEdge(lx, ly)) {
        setPixel(piece, PIECE_SIZE, PIECE_SIZE, lx, ly, 255, 244, 232, 255);
      } else {
        const t = (lx + ly) / (PIECE_SIZE * 2);
        const r = Math.round(235 - t * 28);
        const g = Math.round(98 - t * 22);
        const b = Math.round(74 - t * 14);
        setPixel(piece, PIECE_SIZE, PIECE_SIZE, lx, ly, r, g, b, 245);
        // Center diamond glyph inside piece
        const dist = Math.abs(lx - PIECE_SIZE / 2) + Math.abs(ly - PIECE_SIZE / 2);
        if (dist <= 6 && dist >= 4) {
          blendPixel(piece, PIECE_SIZE, PIECE_SIZE, lx, ly, 255, 248, 238, 190);
        }
      }
    }
  }

  return {
    bgImage: `data:image/png;base64,${encodeRgbaPng(BG_WIDTH, BG_HEIGHT, bg)}`,
    pieceImage: `data:image/png;base64,${encodeRgbaPng(PIECE_SIZE, PIECE_SIZE, piece)}`
  };
}

function renderCodeImage(codeText) {
  const width = 220;
  const height = 68;
  const img = Buffer.alloc(width * height * 4);

  // Cream-to-warm-blush background matching KIKI palette
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = x / width;
      const r = Math.round(252 - t * 8);
      const g = Math.round(244 - t * 14);
      const b = Math.round(234 - t * 16);
      setPixel(img, width, height, x, y, r, g, b, 255);
    }
  }

  // Subtle noise dots
  for (let i = 0; i < 95; i++) {
    const nx = crypto.randomInt(2, width - 2);
    const ny = crypto.randomInt(2, height - 2);
    blendPixel(img, width, height, nx, ny, 194, 79, 69, 95);
    blendPixel(img, width, height, nx + 1, ny, 194, 79, 69, 60);
  }

  // Draw crisp 5-char code with slight vertical offset & wave skew
  const scale = 5;
  const startX = 22;
  for (let i = 0; i < codeText.length; i++) {
    const ch = codeText[i];
    const glyph = FONT_5X7[ch];
    if (!glyph) continue;
    const baseX = startX + i * 37 + crypto.randomInt(-2, 3);
    const baseY = 14 + crypto.randomInt(-4, 5);
    const shear = (i % 2 === 0 ? 1 : -1) * 0.14;
    const isCoral = i % 2 === 1;
    const cr = isCoral ? 194 : 36;
    const cg = isCoral ? 61 : 27;
    const cb = isCoral ? 39 : 22;

    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (glyph[row][col] !== '1') continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const px = Math.round(baseX + col * scale + sx + (row - 3.5) * scale * shear);
            const py = baseY + row * scale + sy;
            setPixel(img, width, height, px, py, cr, cg, cb, 255);
          }
        }
      }
    }
  }

  // Two subtle interference arcs over characters
  for (let k = 0; k < 2; k++) {
    const yBase = 24 + k * 20;
    const amp = 6 + k * 3;
    const freq = 0.045 + k * 0.02;
    for (let x = 8; x < width - 8; x++) {
      const y = Math.round(yBase + Math.sin(x * freq + k) * amp);
      blendPixel(img, width, height, x, y, 162, 58, 44, 155);
      blendPixel(img, width, height, x, y + 1, 162, 58, 44, 110);
    }
  }

  return `data:image/png;base64,${encodeRgbaPng(width, height, img)}`;
}

function pruneExpiredMaps() {
  const now = Date.now();
  if (USED_CHALLENGES.size > 1500) {
    for (const [k, exp] of USED_CHALLENGES.entries()) {
      if (exp < now) USED_CHALLENGES.delete(k);
    }
  }
  if (HUMAN_PASSES.size > 1500) {
    for (const [k, rec] of HUMAN_PASSES.entries()) {
      if (!rec || rec.expiresAt < now || rec.uses >= rec.maxUses) HUMAN_PASSES.delete(k);
    }
  }
}

function hashIp(ip) {
  return DevSecrets.hashToken(String(ip || 'unknown'));
}

function createChallenge(requestedMode = 'slider', ip = 'unknown') {
  pruneExpiredMaps();
  const mode = String(requestedMode || 'slider').toLowerCase() === 'code' ? 'code' : 'slider';
  const id = crypto.randomBytes(10).toString('hex');
  const now = Date.now();
  const ipHash = hashIp(ip);

  if (mode === 'code') {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    }
    const secretBlob = DevSecrets.encryptSecret(JSON.stringify({
      id,
      mode: 'code',
      answer: code,
      ipHash,
      iat: now,
      exp: now + CHALLENGE_TTL_MS
    }));
    return {
      mode: 'code',
      challengeToken: secretBlob,
      codeImage: renderCodeImage(code),
      expiresInSec: Math.floor(CHALLENGE_TTL_MS / 1000)
    };
  }

  const targetX = crypto.randomInt(112, BG_WIDTH - PIECE_SIZE - 14);
  const targetY = crypto.randomInt(20, BG_HEIGHT - PIECE_SIZE - 14);
  const imgs = renderSliderImages(targetX, targetY);
  const secretBlob = DevSecrets.encryptSecret(JSON.stringify({
    id,
    mode: 'slider',
    targetX,
    ipHash,
    iat: now,
    exp: now + CHALLENGE_TTL_MS
  }));

  return {
    mode: 'slider',
    challengeToken: secretBlob,
    bgImage: imgs.bgImage,
    pieceImage: imgs.pieceImage,
    bgWidth: BG_WIDTH,
    bgHeight: BG_HEIGHT,
    pieceSize: PIECE_SIZE,
    pieceY: targetY,
    maxSliderX: BG_WIDTH - PIECE_SIZE,
    expiresInSec: Math.floor(CHALLENGE_TTL_MS / 1000)
  };
}

function verifyChallenge({ challengeToken, answer, elapsedMs = 500, movesCount = 3 }, ip = 'unknown') {
  pruneExpiredMaps();
  if (!challengeToken || typeof challengeToken !== 'string') {
    return { valid: false, error: 'Missing human verification challenge. Refresh and try again.' };
  }

  const raw = DevSecrets.decryptSecret(challengeToken);
  if (!raw) {
    return { valid: false, error: 'Invalid or tampered challenge token.' };
  }

  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { valid: false, error: 'Corrupt human verification challenge.' };
  }

  const now = Date.now();
  if (!parsed?.id || !parsed.exp || now > parsed.exp) {
    return { valid: false, error: 'Human verification challenge expired. Please try the new challenge.' };
  }
  if (parsed.ipHash && ip && parsed.ipHash !== hashIp(ip)) {
    return { valid: false, error: 'Verification session mismatch. Please refresh challenge.' };
  }
  if (USED_CHALLENGES.has(parsed.id)) {
    return { valid: false, error: 'Challenge already used. Please complete a fresh check.' };
  }

  // Enforce minimal human interaction timing against instantaneous bot posts
  if (Number(elapsedMs) < 120 || now - Number(parsed.iat || now) < 120) {
    return { valid: false, error: 'Verification was submitted too quickly. Please try again naturally.' };
  }

  if (parsed.mode === 'code') {
    const clean = String(answer || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!clean || !DevSecrets.safeEqual(clean, String(parsed.answer || ''))) {
      return { valid: false, error: 'Security code did not match. Try the refreshed image.' };
    }
  } else {
    const numX = Number(answer);
    if (!Number.isFinite(numX)) {
      return { valid: false, error: 'Invalid slider position.' };
    }
    if (Number(movesCount) < 1) {
      return { valid: false, error: 'Please drag the slider into the puzzle slot.' };
    }
    const diff = Math.abs(numX - Number(parsed.targetX));
    if (diff > SLIDER_TOLERANCE_PX) {
      return {
        valid: false,
        error: `Puzzle piece wasn't aligned (${Math.round(diff)}px off). Try aligning cleanly into the slot.`
      };
    }
  }

  // Burn single-use challenge ID and mint server-tracked human pass token
  evictMapToCap(USED_CHALLENGES, MAX_USED_CHALLENGES);
  USED_CHALLENGES.set(parsed.id, parsed.exp);

  const passId = crypto.randomBytes(12).toString('hex');
  const passExp = now + PASS_TTL_MS;
  evictMapToCap(HUMAN_PASSES, MAX_HUMAN_PASSES);
  HUMAN_PASSES.set(passId, {
    ipHash: hashIp(ip),
    expiresAt: passExp,
    uses: 0,
    maxUses: 2 // allows retry if user made a typo in User ID, then requires fresh check
  });

  const humanToken = DevSecrets.encryptSecret(JSON.stringify({
    pid: passId,
    ipHash: hashIp(ip),
    exp: passExp
  }));

  return {
    valid: true,
    humanToken,
    expiresInSec: Math.floor(PASS_TTL_MS / 1000)
  };
}

function verifyAndUseHumanToken(humanToken, ip = 'unknown', { consume = true, exhaust = false } = {}) {
  pruneExpiredMaps();
  if (!humanToken || typeof humanToken !== 'string') {
    return { valid: false, error: 'Pehle Human Verification complete karein.' };
  }

  const raw = DevSecrets.decryptSecret(humanToken);
  if (!raw) {
    return { valid: false, error: 'Invalid human verification token. Please verify again.' };
  }

  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { valid: false, error: 'Corrupt human verification token.' };
  }

  const now = Date.now();
  if (!parsed?.pid || !parsed.exp || now > parsed.exp) {
    return { valid: false, error: 'Human verification expired. Please solve the check again.' };
  }

  const rec = HUMAN_PASSES.get(parsed.pid);
  if (!rec || now > rec.expiresAt) {
    HUMAN_PASSES.delete(parsed.pid);
    return { valid: false, error: 'Human verification already used or expired. Please verify again.' };
  }

  if (ip && rec.ipHash && rec.ipHash !== hashIp(ip)) {
    return { valid: false, error: 'Network changed — please complete Human Verification again.' };
  }

  if (rec.uses >= rec.maxUses) {
    HUMAN_PASSES.delete(parsed.pid);
    return { valid: false, error: 'Human verification limit reached. Please solve a fresh check.' };
  }

  if (exhaust) {
    HUMAN_PASSES.delete(parsed.pid);
  } else if (consume) {
    rec.uses += 1;
    if (rec.uses >= rec.maxUses) {
      HUMAN_PASSES.delete(parsed.pid);
    }
  }

  return { valid: true, passId: parsed.pid, remainingUses: exhaust ? 0 : Math.max(0, rec.maxUses - rec.uses) };
}

module.exports = {
  createChallenge,
  verifyChallenge,
  verifyAndUseHumanToken
};
