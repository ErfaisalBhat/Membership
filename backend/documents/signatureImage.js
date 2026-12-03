// Removes the background (white or greyish paper, or a phone photo of it) from a signature, so
// only the ink shows on the ID card. Used when a signature is uploaded (saved as a clean PNG)
// and when a card is drawn (so signatures saved earlier are cleaned too).
//
// How: the paper's brightness is taken from the brightest pixels; pixels close to it become
// transparent, dark (ink) pixels stay, and the ones in between fade so edges stay smooth.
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

// input: a file path or Buffer. Returns a PNG Buffer with a transparent background,
// or null when it cannot be done (no sharp, unreadable image).
async function removeSignatureBackground(input) {
  if (!sharp) return null;
  try {
    const { data, info } = await sharp(input)
      .rotate()
      .resize({ width: MAX_WIDTH, withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Brightness of each pixel; the paper level is the 90th percentile of the visible ones.
    const n = info.width * info.height;
    const lum = new Uint8Array(n);
    const histogram = new Uint32Array(256);
    let visible = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const l = Math.round(0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]);
      lum[i] = l;
      if (data[o + 3] > 0) {
        histogram[l]++;
        visible++;
      }
    }
    if (!visible) return null;
    let paper = 255;
    for (let l = 255, count = 0; l >= 0; l--) {
      count += histogram[l];
      if (count >= visible * 0.1) {
        paper = l;
        break;
      }
    }
    // No light background (e.g. a PNG that is already transparent, with only ink visible):
    // nothing to remove.
    if (paper < MIN_PAPER) return await sharp(input).rotate().png().toBuffer();
    const clear = paper - CLEAR_ABOVE;
    const keep = Math.min(paper - KEEP_BELOW, clear - 1);

    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const l = lum[i];
      let a;
      if (l >= clear) a = 0;
      else if (l <= keep) a = 255;
      else a = Math.round((255 * (clear - l)) / (clear - keep));
      data[o + 3] = Math.min(data[o + 3], a);
    }

    return await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
  } catch (err) {
    console.error("[SIGNATURE] Could not remove the background:", err.message);
    return null;
  }
}

module.exports = { removeSignatureBackground, hasSharp: () => !!sharp };
