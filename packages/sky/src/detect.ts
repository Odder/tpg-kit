/**
 * Finding stars in a photo: the bright, compact, roughly round spots that
 * stand out from the local sky background.
 *
 *  1. Linear light. Photos are sRGB-encoded; centroids and fluxes are taken
 *     on linear intensity so a star's wings weigh what they physically weigh.
 *  2. Background. The sky glow (light pollution, twilight, airglow) varies
 *     across the frame, so the background and its noise are estimated per
 *     64-px tile from the LOWER part of the pixel distribution (stars only add
 *     to the top), median-filtered across tiles, then interpolated smoothly.
 *  3. Detection with hysteresis: a pixel ≥ 5σ above background starts a star,
 *     which grows over 8-connected pixels ≥ 2.5σ.
 *  4. Measurement: intensity-weighted centroid refined over a round aperture,
 *     second moments for size (FWHM) and shape (elongation), SNR, and a
 *     centroid uncertainty ≈ FWHM / SNR that the solver uses as each star's
 *     weight.
 *
 * Rejected: single hot pixels, blobs too big to be a star (the Moon, lamps),
 * and anything touching the frame border. Then, judged against THIS photo's
 * own stars (starLike):
 *  - too big: several times the typical star's size — sky seen through bare
 *    branches along a treeline, glowing windows, cloud edges. On a real
 *    aurora photo these were 56 of the 80 brightest "stars";
 *  - too long: streaks well beyond the trail every star shares (handheld
 *    phone shots trail ALL stars to elongation 2–3, so a fixed cut would
 *    throw the real stars out) — planes, satellites, edges;
 *  - the same star twice: a trail broken in two re-centres onto one star.
 */

export interface StarDetection {
  /** Centroid in displayed-image pixels (pixel centres at +0.5). */
  x: number;
  y: number;
  /** Background-subtracted linear flux, arbitrary units. */
  flux: number;
  /** Peak linear value above background. */
  peak: number;
  fwhm: number;
  elong: number;
  area: number;
  snr: number;
  saturated: boolean;
  /** 1σ centroid uncertainty, pixels. */
  sigma: number;
}

export interface LumImage {
  data: Float32Array;
  width: number;
  height: number;
  /** Original pixels per luminance pixel (2 when the photo was binned 2×2). */
  bin: number;
}

const SRGB_TO_LINEAR = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    t[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  return t;
})();

/** Bin factor that keeps the working image ≲ 25 MP. */
export function binFor(width: number, height: number): number {
  return Math.max(1, Math.ceil(Math.sqrt((width * height) / 25e6)));
}

/**
 * Accumulate RGBA rows (sRGB) into a linear luminance image. Called per strip so
 * the full RGBA never has to exist at once. `y0` is the strip's first row in
 * original pixels; rows must arrive in order and strips should be a multiple of
 * `bin` tall.
 */
export function accumulateLuminance(img: LumImage, rgba: Uint8ClampedArray, stripWidth: number, y0: number, rows: number): void {
  const { bin, width } = img;
  const norm = 1 / (bin * bin);
  for (let r = 0; r < rows; r++) {
    const ly = Math.floor((y0 + r) / bin);
    if (ly >= img.height) break;
    const rowOff = r * stripWidth * 4;
    const out = ly * width;
    for (let x = 0; x < stripWidth; x++) {
      const lx = Math.floor(x / bin);
      if (lx >= width) break;
      const p = rowOff + x * 4;
      const lum = 0.2126 * SRGB_TO_LINEAR[rgba[p]] + 0.7152 * SRGB_TO_LINEAR[rgba[p + 1]] + 0.0722 * SRGB_TO_LINEAR[rgba[p + 2]];
      img.data[out + lx] += lum * norm;
    }
  }
}

export function createLumImage(origWidth: number, origHeight: number): LumImage {
  const bin = binFor(origWidth, origHeight);
  const width = Math.floor(origWidth / bin),
    height = Math.floor(origHeight / bin);
  return { data: new Float32Array(width * height), width, height, bin };
}

interface Background {
  nx: number;
  ny: number;
  tileBg: Float32Array;
  tileSigma: Float32Array;
}

const TILE = 64;
/** Noise floor in linear units — about a third of one 8-bit step in a dark sky. */
const SIGMA_FLOOR = 1e-4;

function estimateBackground(img: LumImage): Background {
  const { data, width: W, height: H } = img;
  const nx = Math.ceil(W / TILE),
    ny = Math.ceil(H / TILE);
  const tBg = new Float32Array(nx * ny),
    tSig = new Float32Array(nx * ny);
  const sample = new Float32Array(TILE * TILE);
  for (let ty = 0; ty < ny; ty++)
    for (let tx = 0; tx < nx; tx++) {
      let n = 0;
      const x1 = Math.min(W, (tx + 1) * TILE),
        y1 = Math.min(H, (ty + 1) * TILE);
      for (let y = ty * TILE; y < y1; y += 2) for (let x = tx * TILE; x < x1; x += 2) sample[n++] = data[y * W + x];
      const s = sample.subarray(0, n).sort();
      const med = s[Math.floor(n * 0.5)];
      const lo = s[Math.floor(n * 0.1587)];
      tBg[ty * nx + tx] = med;
      tSig[ty * nx + tx] = Math.max(SIGMA_FLOOR, med - lo);
    }
  return { nx, ny, tileBg: median3x3(tBg, nx, ny), tileSigma: median3x3(tSig, nx, ny) };
}

/** Background and noise at a pixel: bilinear between tile centres. Writes into out[0], out[1]. */
function sampleBackground(b: Background, x: number, y: number, out: Float64Array): void {
  const fy = Math.min(b.ny - 1, Math.max(0, (y + 0.5) / TILE - 0.5));
  const fx = Math.min(b.nx - 1, Math.max(0, (x + 0.5) / TILE - 0.5));
  const y0 = Math.floor(fy),
    x0 = Math.floor(fx);
  const y1 = Math.min(b.ny - 1, y0 + 1),
    x1 = Math.min(b.nx - 1, x0 + 1);
  const wy = fy - y0,
    wx = fx - x0;
  const i00 = y0 * b.nx + x0,
    i01 = y0 * b.nx + x1,
    i10 = y1 * b.nx + x0,
    i11 = y1 * b.nx + x1;
  out[0] = (b.tileBg[i00] * (1 - wx) + b.tileBg[i01] * wx) * (1 - wy) + (b.tileBg[i10] * (1 - wx) + b.tileBg[i11] * wx) * wy;
  out[1] = (b.tileSigma[i00] * (1 - wx) + b.tileSigma[i01] * wx) * (1 - wy) + (b.tileSigma[i10] * (1 - wx) + b.tileSigma[i11] * wx) * wy;
}

function median3x3(a: Float32Array, nx: number, ny: number): Float32Array {
  const out = new Float32Array(a.length);
  const w: number[] = [];
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      w.length = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx,
            yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < nx && yy < ny) w.push(a[yy * nx + xx]);
        }
      w.sort((p, q) => p - q);
      out[y * nx + x] = w[w.length >> 1];
    }
  return out;
}

export interface DetectOptions {
  /** Start threshold, σ above background. */
  high?: number;
  /** Growth threshold, σ. */
  low?: number;
  /** At most this many detections, brightest first. */
  max?: number;
}

export function detectStars(img: LumImage, opts: DetectOptions = {}): StarDetection[] {
  const high = opts.high ?? 5,
    low = opts.low ?? 2.5,
    max = opts.max ?? 500;
  const { data, width: W, height: H, bin } = img;
  const back = estimateBackground(img);
  const maxArea = Math.max(400, Math.round((W * H) / 4000));
  const seen = new Uint8Array(W * H);
  const stack = new Int32Array(Math.min(W * H, 4_000_000));
  const found: StarDetection[] = [];
  const bs = new Float64Array(2);
  // Residual above background in σ units, at pixel k = y·W + x.
  const excess = (k: number, x: number, y: number) => {
    sampleBackground(back, x, y, bs);
    return (data[k] - bs[0]) / bs[1];
  };

  for (let y0 = 0; y0 < H; y0++) {
    for (let x0 = 0; x0 < W; x0++) {
      const start = y0 * W + x0;
      if (seen[start] || excess(start, x0, y0) <= high) continue;

      // Flood fill (8-connected) over pixels ≥ low·σ.
      let sp = 0,
        area = 0,
        sw = 0,
        sx = 0,
        sy = 0,
        peak = -Infinity,
        peakAt = start;
      let minX = W,
        maxX = 0,
        minY = H,
        maxY = 0,
        overflow = false;
      stack[sp++] = start;
      seen[start] = 1;
      while (sp > 0) {
        const k = stack[--sp];
        const x = k % W,
          y = (k - x) / W;
        sampleBackground(back, x, y, bs);
        const r = data[k] - bs[0];
        area++;
        sw += r;
        sx += r * x;
        sy += r * y;
        if (data[k] > peak) {
          peak = data[k];
          peakAt = k;
        }
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (area > maxArea) overflow = true;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= H) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if ((dx === 0 && dy === 0) || xx < 0 || xx >= W) continue;
            const j = yy * W + xx;
            if (seen[j] || excess(j, xx, yy) <= low) continue;
            seen[j] = 1;
            if (sp < stack.length) stack[sp++] = j;
            else overflow = true;
          }
        }
      }
      if (overflow || area < 2 || sw <= 0) continue;
      if (minX === 0 || minY === 0 || maxX === W - 1 || maxY === H - 1) continue;

      // Refine over a round aperture around the first centroid (takes in the faint wings).
      let cx = sx / sw,
        cy = sy / sw;
      const radius = Math.max(2, 0.75 * Math.max(maxX - minX + 1, maxY - minY + 1));
      let flux = 0,
        mxx = 0,
        myy = 0,
        mxy = 0,
        noise2 = 0;
      for (let pass = 0; pass < 2; pass++) {
        let mx = 0,
          my = 0;
        flux = 0;
        mxx = 0;
        myy = 0;
        mxy = 0;
        noise2 = 0;
        const xa = Math.max(0, Math.floor(cx - radius)),
          xb = Math.min(W - 1, Math.ceil(cx + radius));
        const ya = Math.max(0, Math.floor(cy - radius)),
          yb = Math.min(H - 1, Math.ceil(cy + radius));
        for (let y = ya; y <= yb; y++)
          for (let x = xa; x <= xb; x++) {
            const ddx = x - cx,
              ddy = y - cy;
            if (ddx * ddx + ddy * ddy > radius * radius) continue;
            sampleBackground(back, x, y, bs);
            const r = Math.max(0, data[y * W + x] - bs[0]);
            flux += r;
            mx += r * x;
            my += r * y;
            mxx += r * ddx * ddx;
            myy += r * ddy * ddy;
            mxy += r * ddx * ddy;
            noise2 += bs[1] * bs[1];
          }
        if (!(flux > 0)) break;
        cx = mx / flux;
        cy = my / flux;
      }
      if (!(flux > 0)) continue;
      const a = mxx / flux,
        b = myy / flux,
        c = mxy / flux;
      const tr = (a + b) / 2,
        det = Math.sqrt(Math.max(0, ((a - b) / 2) ** 2 + c * c));
      const elong = Math.sqrt((tr + det) / Math.max(1e-6, tr - det));
      // Plainly a line (an edge, a long streak) whatever the photo's trail — the rest is judged in starLike.
      if (elong > 8) continue;
      const fwhm = 2.3548 * Math.sqrt(Math.max(0.05, tr));
      const snr = flux / Math.sqrt(Math.max(1e-12, noise2));
      if (snr < high) continue;
      const saturated = data[peakAt] > 0.95;
      sampleBackground(back, peakAt % W, Math.floor(peakAt / W), bs);
      found.push({
        x: (cx + 0.5) * bin,
        y: (cy + 0.5) * bin,
        flux,
        peak: data[peakAt] - bs[0],
        fwhm: fwhm * bin,
        elong,
        area: area * bin * bin,
        snr,
        saturated,
        sigma: Math.max(0.12, Math.min(3, fwhm / snr)) * bin * (saturated ? 1.5 : 1),
      });
    }
  }
  return starLike(found).slice(0, max);
}

/**
 * The mode of sorted values: the median of the fullest window `width` wide.
 * Unlike a fixed share of the values, it can't be pulled into a long tail
 * however much of the sample the tail is.
 */
function densestMid(sorted: number[], width: number): number {
  let best = 0,
    count = 0;
  for (let i = 0, j = 0; i < sorted.length; i++) {
    while (j < sorted.length && sorted[j] - sorted[i] <= width) j++;
    if (j - i > count) (count = j - i), (best = i);
  }
  return sorted[best + (count >> 1)];
}

/** Times the typical star's size beyond which a detection isn't a star (saturated stars swell more). */
const MAX_SIZE = 2.5,
  MAX_SIZE_SATURATED = 4;

/**
 * Keep what looks like a star IN THIS PHOTO, brightest first. The typical
 * star size is the mode of the sharp, unsaturated detections (the size range
 * a factor 2 wide that holds the most of them — stars all come out about the
 * same size, tree gaps and lamps spread over every size, however many).
 * The trail is the median elongation of the brightest
 * star-sized ones: a hand-held shot trails every star alike.
 */
export function starLike(dets: StarDetection[]): StarDetection[] {
  const sorted = dets.slice().sort((p, q) => q.flux - p.flux);
  const pool = sorted.filter((d) => d.snr >= 10 && !d.saturated);
  let kept = sorted;
  if (pool.length >= 8) {
    const psf = Math.exp(
      densestMid(
        pool.map((d) => Math.log(d.fwhm)).sort((a, b) => a - b),
        Math.LN2,
      ),
    );
    kept = sorted.filter((d) => d.fwhm <= (d.saturated ? MAX_SIZE_SATURATED : MAX_SIZE) * psf);
  }
  const bright = kept
    .slice(0, 40)
    .map((d) => d.elong)
    .sort((a, b) => a - b);
  const trail = bright.length ? bright[bright.length >> 1] : 1;
  const maxElong = Math.max(3, 1.5 * trail);
  const out: StarDetection[] = [];
  for (const d of kept) {
    if (d.elong > maxElong) continue;
    // A brighter detection already sits on this star (a broken trail re-centred onto it).
    if (out.some((o) => Math.hypot(o.x - d.x, o.y - d.y) < Math.max(2, 0.75 * Math.max(o.fwhm, d.fwhm)))) continue;
    out.push(d);
  }
  return out;
}
