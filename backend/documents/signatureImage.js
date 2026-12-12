// Removes the background (white or greyish paper, or a phone photo of it) from a signature, so
// only the ink shows on the ID card. Used when a signature is uploaded (saved as a clean PNG)
// and when a card is drawn (so signatures saved earlier are cleaned too).
//
// How: the paper's brightness is measured area by area (the brightest pixels of each small tile,
// blended smoothly between tiles), so a phone photo with a shadow or uneven light is handled
// too. Pixels close to the paper's brightness around them become transparent, dark (ink) pixels
// stay, and the ones in between fade so edges stay smooth.
// Needs the "sharp" package; without it the image is returned unchanged.

let sharp = null;
try {
  sharp = require("sharp");
} catch {
  sharp = null;
}

const MAX_WIDTH = 1200; // large phone photos are scaled down first
const KEEP_BELOW = 70; // this much darker than the paper or more = ink, fully kept
const CLEAR_ABOVE = 25; // within this much of the paper = background, fully removed
const MIN_PAPER = 150; // a "paper" darker than this means there is no light background
const TILE = 48; // px; the paper's brightness is measured per tile of this size
// A small file can hold a huge image (a "decompression bomb"): one of 16,000 x 16,000 pixels
// takes about 1 GB of memory to open. Anything over 50 million pixels (far above a phone
// photo, about 12-50 million) is refused instead of opened.
const MAX_PIXELS = 50_000_000;
const open = (input) => sharp(input, { limitInputPixels: MAX_PIXELS });

// The 90th-percentile brightness of the visible pixels in a list of histograms, or -1 if none.
function percentile90(histogram, visible) {
  if (!visible) return -1;
  for (let l = 255, count = 0; l >= 0; l--) {
    count += histogram[l];
    if (count >= visible * 0.1) return l;
  }
  return 0;
}

// The paper's brightness at every pixel: per tile, then blended between tile centres.
function localPaper(lum, alpha, width, height, fallback) {
  const cols = Math.ceil(width / TILE);
  const rows = Math.ceil(height / TILE);
  const grid = new Float32Array(cols * rows);
  const histogram = new Uint32Array(256);
  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      histogram.fill(0);
      let visible = 0;
      for (let y = ty * TILE; y < Math.min(height, (ty + 1) * TILE); y++) {
        for (let x = tx * TILE; x < Math.min(width, (tx + 1) * TILE); x++) {
          const i = y * width + x;
          if (alpha[i] > 0) {
            histogram[lum[i]]++;
            visible++;
          }
        }
      }
      const p = percentile90(histogram, visible);
      // A tile with no paper of its own (empty, or almost all ink) takes the whole image's level.
      grid[ty * cols + tx] = p < 0 || fallback - p > 120 ? fallback : p;
    }
  }
  const paper = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const gy = Math.min(rows - 1, Math.max(0, (y + 0.5) / TILE - 0.5));
    const y0 = Math.floor(gy);
    const y1 = Math.min(rows - 1, y0 + 1);
    const fy = gy - y0;
    for (let x = 0; x < width; x++) {
      const gx = Math.min(cols - 1, Math.max(0, (x + 0.5) / TILE - 0.5));
      const x0 = Math.floor(gx);
      const x1 = Math.min(cols - 1, x0 + 1);
      const fx = gx - x0;
      const top = grid[y0 * cols + x0] * (1 - fx) + grid[y0 * cols + x1] * fx;
      const bottom = grid[y1 * cols + x0] * (1 - fx) + grid[y1 * cols + x1] * fx;
      paper[y * width + x] = top * (1 - fy) + bottom * fy;
    }
  }
  return paper;
}

// input: a file path or Buffer. Returns a PNG Buffer with a transparent background,
// or null when it cannot be done (no sharp, unreadable image).
async function removeSignatureBackground(input) {
  if (!sharp) return null;
  try {
    const { data, info } = await open(input)
      .rotate()
      .resize({ width: MAX_WIDTH, withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Brightness of each pixel; the whole image's paper level is the 90th percentile of the visible ones.
    const n = info.width * info.height;
    const lum = new Uint8Array(n);
    const alpha = new Uint8Array(n);
    const histogram = new Uint32Array(256);
    let visible = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const l = Math.round(0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]);
      lum[i] = l;
      alpha[i] = data[o + 3];
      if (data[o + 3] > 0) {
        histogram[l]++;
        visible++;
      }
    }
    if (!visible) return null;
    const overall = percentile90(histogram, visible);
    // No light background (e.g. a PNG that is already transparent, with only ink visible):
    // nothing to remove.
    if (overall < MIN_PAPER) return await open(input).rotate().png().toBuffer();
    const paper = localPaper(lum, alpha, info.width, info.height, overall);

    for (let i = 0; i < n; i++) {
      const clear = paper[i] - CLEAR_ABOVE;
      const keep = Math.min(paper[i] - KEEP_BELOW, clear - 1);
      const l = lum[i];
      let a;
      if (l >= clear) a = 0;
      else if (l <= keep) a = 255;
      else a = Math.round((255 * (clear - l)) / (clear - keep));
      data[i * 4 + 3] = Math.min(data[i * 4 + 3], a);
    }

    return await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
  } catch (err) {
    console.error("[SIGNATURE] Could not remove the background:", err.message);
    return null;
  }
}

// True when an uploaded image has more pixels than MAX_PIXELS (only its header is read, so this
// is quick and safe). Such an image would use too much memory when drawn on the ID card.
async function tooManyPixels(buffer) {
  if (!sharp) return false;
  try {
    const { width = 0, height = 0 } = await sharp(buffer, { limitInputPixels: false }).metadata();
    return width * height > MAX_PIXELS;
  } catch {
    return false; // unreadable: the other checks decide
  }
}

module.exports = { removeSignatureBackground, tooManyPixels, hasSharp: () => !!sharp };
