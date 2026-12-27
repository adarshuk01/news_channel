//mydesignnew  –  Kannur-Vision style: dark-red background image, BIG tilted rectangle photo with white frame,
//                date box (top-left), optional logo (top-right), tiered yellow/white title
//                + AD STRIP at the BOTTOM of the poster (image / video banner / local fallback video)

const { createCanvas, GlobalFonts, loadImage } = require("@napi-rs/canvas");
const path  = require("path");
const sharp = require("sharp");
const fs    = require("fs");
const os    = require("os");

// ── fluent-ffmpeg + ffmpeg-static for frame extraction (ad video) ──
let ffmpeg;
try {
  ffmpeg = require("fluent-ffmpeg");
  const ffmpegPath  = require("ffmpeg-static");
  const ffprobePath = require("ffprobe-static").path;

  if (ffmpegPath && fs.existsSync(ffmpegPath)) {
    ffmpeg.setFfmpegPath(ffmpegPath);
  } else {
    console.error("❌ ffmpeg binary missing:", ffmpegPath);
  }

  if (ffprobePath && fs.existsSync(ffprobePath)) {
    ffmpeg.setFfprobePath(ffprobePath);
  } else {
    console.error("❌ ffprobe binary missing:", ffprobePath);
  }
} catch (err) {
  console.error("[Video] fluent-ffmpeg setup failed:", err.message);
  ffmpeg = null;
}

// ── Font: ONLY AnekMalayalam_SemiCondensed-Bold.ttf ───────────
const FONT_FILE = path.join(__dirname, "../fonts/AnekMalayalam_SemiCondensed-Bold.ttf");
if (fs.existsSync(FONT_FILE)) {
  GlobalFonts.registerFromPath(FONT_FILE, "Malayalam");
  GlobalFonts.registerFromPath(FONT_FILE, "English");
  console.log("[Fonts] using", path.basename(FONT_FILE));
} else {
  console.error("❌ AnekMalayalam_SemiCondensed-Bold.ttf not found in server/fonts");
}
const FONT = "Malayalam, sans-serif";

// ── Asset paths ──────────────────────────────────────────────
const FALLBACK_VIDEO_PATH =
  process.env.FALLBACK_VIDEO ||
  path.join(__dirname, "../assets/ad_fallback.mp4");

// server/assets/red-bg.png   (C:\Users\adars\Downloads\server-updated\server\assets\red-bg.png)
const RED_BG_PATH =
  process.env.RED_BG ||
  path.join(__dirname, "../assets/red-bg.png");

// optional logo (top-right) – PNG with transparent background
const LOGO_PATH = process.env.LOGO_PATH || path.join(__dirname, "../assets/logo.png");

// ═══════════════════════════════════════════════════════════════
// POSTER SIZE
// ═══════════════════════════════════════════════════════════════
const W = 1080;
const H = 1412;

// Ad strip (sits BELOW the poster)
const DEFAULT_AD_H = 180;
const MAX_AD_H     = 320;

// ═══════════════════════════════════════════════════════════════
// DESIGN
//
//   ┌──────────────────────────────┐
//   │ ▌15 DEC        (logo) ▸ vert │  date box / logo / handle
//   │   ┌──────────────────────┐   │
//   │   │                      │   │  BIG rectangle photo,
//   │   │        PHOTO         │   │  white frame, slightly tilted
//   │   └──────────────────────┘   │
//   │  small yellow line           │
//   │  BIG YELLOW LINE             │
//   │  BIG WHITE LINE              │
//   │  medium white lines          │
//   │  small yellow / white lines  │
//   ├──────────────────────────────┤
//   │        AD STRIP              │  ← BOTTOM
//   └──────────────────────────────┘
// ═══════════════════════════════════════════════════════════════

const WHITE  = "#ffffff";
const YELLOW = "#ffd400";
const RED    = "#e4000f";
const BLACK  = "#111111";

// Photo rectangle: height = half of the poster, width = full poster width (edge to edge, tilt included)
const PHOTO_H       = Math.round(H * 0.5);     // default inner photo height (used when there is no photo)
const PHOTO_MAX_H   = Math.round(H * 0.55);    // tallest the photo may get (tall photos get a narrower frame)
const FRAME_W       = 14;                      // white frame thickness
const TILT_DEG      = -3;                      // slope: negative = right side up, positive = right side down
const DEFAULT_FOCUS = { x: 0.5, y: 0.35 };

// Title area
const TITLE_GAP_TOP    = 40;                   // gap between the photo frame and the first title line
const TITLE_BOTTOM_GAP = 40;                   // gap between last line and poster bottom
const TEXT_MAX_W  = Math.round(W * 0.95);
const SIZE_MAX    = 150;                       // size of a "scale 1.0" line
const TEXT_MIN    = 30;
const LINE_H      = 1.14;
const MAX_LINES   = 8;
const BOLD_STROKE = 0.020;                     // extra weight = size × this

// ═══════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════

function toNodeBuffer(data) {
  if (Buffer.isBuffer(data))       return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data))    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  throw new TypeError(`toNodeBuffer: unsupported type ${Object.prototype.toString.call(data)}`);
}

async function fetchBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return toNodeBuffer(await res.arrayBuffer());
}

async function fetchAsJpegBuffer(url) {
  const raw = await fetchBuffer(url);
  return toNodeBuffer(await sharp(raw).jpeg().toBuffer());
}

async function canvasToBuffer(canvas, mime = "image/png") {
  const result = canvas.toBuffer(mime);
  return Buffer.isBuffer(result) ? result : toNodeBuffer(await result);
}

const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

function cleanText(s, upper) {
  const t = String(s ?? "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  return upper ? t.toUpperCase() : t;
}

const wordsOf = (s) => String(s).split(" ").filter(Boolean);

const textW = (ctx, t, size) => {
  ctx.font = `${size}px ${FONT}`;
  return ctx.measureText(t).width;
};

const MONTHS = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];

// → { day: "15", month: "DEC", year: "2026" }
function dateParts(newsItem) {
  const raw = String(newsItem.date || "");
  const m = raw.match(/(\d{1,2})\D+(\d{1,2})\D+(\d{4})/);   // DD.MM.YYYY / DD-MM-YYYY / DD/MM/YYYY
  if (m) {
    const mo = clamp(parseInt(m[2], 10) - 1, 0, 11);
    return { day: String(parseInt(m[1], 10)), month: MONTHS[mo], year: m[3] };
  }
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata", day: "numeric", month: "numeric", year: "numeric",
    }).formatToParts(new Date());
    const g = (t) => parts.find((p) => p.type === t).value;
    return { day: String(parseInt(g("day"), 10)), month: MONTHS[parseInt(g("month"), 10) - 1], year: g("year") };
  } catch {
    const d = new Date();
    return { day: String(d.getDate()), month: MONTHS[d.getMonth()], year: String(d.getFullYear()) };
  }
}

// ═══════════════════════════════════════════════════════════════
// IMAGE LOADING  (robust: any format, redirects, bad headers)
// ═══════════════════════════════════════════════════════════════

async function sourceToBuffer(src) {
  if (Buffer.isBuffer(src)) return src;
  if (src instanceof ArrayBuffer || ArrayBuffer.isView(src)) return toNodeBuffer(src);
  if (typeof src !== "string") throw new Error("unsupported image input");

  if (src.startsWith("data:")) {
    return Buffer.from(src.slice(src.indexOf(",") + 1), "base64");
  }
  if (/^https?:\/\//i.test(src)) {
    const res = await fetch(src, {
      redirect: "follow",
      signal:   AbortSignal.timeout(15000),
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; NewsPoster/1.0)",
        "Accept":     "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const type = String(res.headers.get("content-type") || "");
    if (/text\/html/i.test(type)) throw new Error("URL returned a web page, not an image");
    return Buffer.from(await res.arrayBuffer());
  }
  return fs.readFileSync(src.replace(/^file:\/\//i, ""));
}

async function loadPhoto(src) {
  try {
    const raw = await sourceToBuffer(src);
    let buf = raw;
    try {
      buf = await sharp(raw, { failOn: "none" })
        .rotate()
        .resize({ width: 2200, height: 2200, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 92 })
        .toBuffer();
    } catch (e) {
      console.warn("[Poster] sharp normalise skipped:", e.message);
    }
    return await loadImage(buf);
  } catch (e1) {
    try {
      return await loadImage(src);
    } catch (e2) {
      console.warn("[Poster] photo failed:", e1.message, "|", e2.message);
      return null;
    }
  }
}

// red background image (cached)
let _bgImg;     // undefined = not tried yet, null = failed
async function loadRedBg() {
  if (_bgImg !== undefined) return _bgImg;
  try {
    if (!fs.existsSync(RED_BG_PATH)) throw new Error("file not found: " + RED_BG_PATH);
    _bgImg = await loadImage(fs.readFileSync(RED_BG_PATH));
    console.log("[BG] loaded", RED_BG_PATH, `${_bgImg.width}x${_bgImg.height}`);
  } catch (e) {
    console.warn("[BG] red-bg.png not loaded, using gradient fallback:", e.message);
    _bgImg = null;
  }
  return _bgImg;
}

// logo (cached per path)
const _logoCache = new Map();
async function loadLogo(p) {
  if (!p) return null;
  if (_logoCache.has(p)) return _logoCache.get(p);
  let img = null;
  try {
    if (fs.existsSync(p)) img = await loadImage(fs.readFileSync(p));
  } catch (e) {
    console.warn("[Logo] failed:", e.message);
  }
  _logoCache.set(p, img);
  return img;
}

// ═══════════════════════════════════════════════════════════════
// AD STRIP  –  height + text helpers
// ═══════════════════════════════════════════════════════════════

function computeAdHeight(adImg) {
  if (!adImg) return DEFAULT_AD_H;
  const naturalH = Math.round((adImg.height / adImg.width) * W);
  return Math.min(MAX_AD_H, Math.max(DEFAULT_AD_H, naturalH));
}

const MALAYALAM_BOLD_W = 0.012;

function fillTextBold(ctx, text, x, y, fontSize, extraWidth = 0) {
  const lineWidth = Math.max(0, fontSize * MALAYALAM_BOLD_W + extraWidth);
  ctx.save();
  if (lineWidth > 0.01) {
    ctx.lineJoin    = "round";
    ctx.miterLimit  = 2;
    ctx.lineWidth   = lineWidth;
    ctx.strokeStyle = ctx.fillStyle;
    ctx.strokeText(text, x, y);
  }
  ctx.fillText(text, x, y);
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// VIDEO FRAME EXTRACTION
// ═══════════════════════════════════════════════════════════════

function extractVideoFrame(videoPath, atSecond = 1) {
  return new Promise((resolve) => {
    if (!ffmpeg) {
      console.warn("[Video] fluent-ffmpeg not available — skipping frame extract");
      return resolve(null);
    }

    if (!fs.existsSync(videoPath)) {
      console.warn("[Video] File not found:", videoPath);
      return resolve(null);
    }

    try {
      const stat = fs.statSync(videoPath);
      if (stat.size === 0) {
        console.warn("[Video] File is zero bytes:", videoPath);
        return resolve(null);
      }
    } catch (e) {
      console.warn("[Video] Could not stat file:", videoPath, e.message);
      return resolve(null);
    }

    const tmpFile = path.join(os.tmpdir(), `ad_frame_${Date.now()}.png`);
    let settled = false;

    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const timer = setTimeout(() => {
      console.error("[Video] Frame extraction timed out:", videoPath);
      fs.unlink(tmpFile, () => {});
      finish(null);
    }, 15000);

    ffmpeg(videoPath)
      .on("error", (err) => {
        clearTimeout(timer);
        console.error("[Video] Frame extraction failed:", err.message);
        fs.unlink(tmpFile, () => {});
        finish(null);
      })
      .on("end", async () => {
        clearTimeout(timer);
        try {
          if (!fs.existsSync(tmpFile)) {
            console.error("[Video] Expected frame file was never written:", tmpFile);
            return finish(null);
          }
          const raw     = fs.readFileSync(tmpFile);
          const jpegBuf = toNodeBuffer(await sharp(raw).jpeg().toBuffer());
          fs.unlink(tmpFile, () => {});
          finish(jpegBuf);
        } catch (e) {
          console.error("[Video] Sharp conversion failed:", e.message);
          fs.unlink(tmpFile, () => {});
          finish(null);
        }
      })
      .screenshots({
        timestamps: [atSecond],
        filename:   path.basename(tmpFile),
        folder:     path.dirname(tmpFile),
        size:       `${W}x?`,
      });
  });
}

// ═══════════════════════════════════════════════════════════════
// AD STRIP  (drawn at yOffset = H → bottom)
// ═══════════════════════════════════════════════════════════════

function drawAdStrip(ctx, adImg, yOffset, adH) {

  ctx.fillStyle = "#000000";
  ctx.fillRect(0, yOffset, W, adH);

  if (adImg) {
    const scale = Math.max(W / adImg.width, adH / adImg.height);
    const drawW = adImg.width  * scale;
    const drawH = adImg.height * scale;
    const drawX = (W - drawW) / 2;
    const drawY = yOffset + (adH - drawH) / 2;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yOffset, W, adH);
    ctx.clip();
    ctx.drawImage(adImg, drawX, drawY, drawW, drawH);
    ctx.restore();

    const lineGrad = ctx.createLinearGradient(0, 0, W, 0);
    lineGrad.addColorStop(0,   "rgba(255,180,0,0)");
    lineGrad.addColorStop(0.2, "rgba(255,180,0,0.8)");
    lineGrad.addColorStop(0.8, "rgba(255,180,0,0.8)");
    lineGrad.addColorStop(1,   "rgba(255,180,0,0)");
    ctx.fillStyle = lineGrad;
    ctx.fillRect(0, yOffset, W, 3);

    return;
  }

  const bg = ctx.createLinearGradient(0, yOffset, 0, yOffset + adH);
  bg.addColorStop(0, "#0d1b4b");
  bg.addColorStop(1, "#091230");
  ctx.fillStyle = bg;
  ctx.fillRect(0, yOffset, W, adH);

  const lineGrad = ctx.createLinearGradient(0, 0, W, 0);
  lineGrad.addColorStop(0,   "rgba(255,180,0,0)");
  lineGrad.addColorStop(0.2, "rgba(255,180,0,1)");
  lineGrad.addColorStop(0.8, "rgba(255,180,0,1)");
  lineGrad.addColorStop(1,   "rgba(255,180,0,0)");

  ctx.fillStyle = lineGrad;
  ctx.fillRect(0, yOffset, W, 3);

  ctx.save();
  ctx.globalAlpha = 0.06;
  ctx.fillStyle   = "#ffffff";
  for (let x = 40; x < W; x += 60) {
    for (let y = yOffset + 20; y < yOffset + adH - 20; y += 40) {
      ctx.beginPath();
      ctx.arc(x, y, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  ctx.save();
  ctx.font         = "bold 52px English";
  ctx.fillStyle    = "rgba(255,200,60,0.22)";
  ctx.textAlign    = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("📢", W / 2, yOffset + adH / 2 - 8);
  ctx.restore();

  const line1    = "ADVERTISE WITH US";
  const line2    = "Send us a message";
  const LINE_GAP = 58;
  const midY     = yOffset + adH / 2;

  ctx.save();
  ctx.textAlign    = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor  = "rgba(0,0,0,0.8)";
  ctx.shadowBlur   = 14;

  ctx.font      = "42px Malayalam, English";
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  fillTextBold(ctx, line1, W / 2, midY - LINE_GAP / 2, 42);

  const goldGrad = ctx.createLinearGradient(0, midY, 0, midY + 50);
  goldGrad.addColorStop(0, "#ffe566");
  goldGrad.addColorStop(1, "#ffaa00");

  ctx.font      = "44px Malayalam, English";
  ctx.fillStyle = goldGrad;
  fillTextBold(ctx, line2, W / 2, midY + LINE_GAP / 2, 44);

  ctx.restore();

  ctx.fillStyle = lineGrad;
  ctx.fillRect(0, yOffset + adH - 3, W, 3);
}

// ═══════════════════════════════════════════════════════════════
// BACKGROUND  –  red-bg.png (cover-fit) or dark-red gradient fallback
// ═══════════════════════════════════════════════════════════════

function drawCover(ctx, img, x, y, w, h, focus = DEFAULT_FOCUS) {
  const scale = Math.max(w / img.width, h / img.height);
  const dw = img.width  * scale;
  const dh = img.height * scale;
  const dx = x + clamp(w / 2 - focus.x * dw, w - dw, 0);
  const dy = y + clamp(h / 2 - focus.y * dh, h - dh, 0);

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();
}

function drawBackground(ctx, bg) {
  if (bg) {
    drawCover(ctx, bg, 0, 0, W, H, { x: 0.5, y: 0.5 });
    return;
  }
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#2a0306");
  g.addColorStop(0.5, "#7a0a10");
  g.addColorStop(1, "#3a0508");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  const r = ctx.createRadialGradient(W * 0.2, H * 0.75, 20, W * 0.2, H * 0.75, W * 0.9);
  r.addColorStop(0, "rgba(255,40,30,0.35)");
  r.addColorStop(1, "rgba(255,40,30,0)");
  ctx.fillStyle = r;
  ctx.fillRect(0, 0, W, H);
}

// faint, blurred copy of the photo behind the top of the poster
function drawGhostPhoto(ctx, img, focus) {
  try {
    const gh = Math.round(H * 0.5);
    const t  = createCanvas(W, gh);
    const tc = t.getContext("2d");
    try { tc.filter = "blur(8px)"; } catch { /* filter not supported → no blur */ }
    drawCover(tc, img, -20, -20, W + 40, gh + 40, focus);
    try { tc.filter = "none"; } catch { /* ignore */ }

    tc.globalCompositeOperation = "destination-in";
    const m = tc.createLinearGradient(0, 0, 0, gh);
    m.addColorStop(0, "rgba(0,0,0,1)");
    m.addColorStop(1, "rgba(0,0,0,0)");
    tc.fillStyle = m;
    tc.fillRect(0, 0, W, gh);

    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.drawImage(t, 0, 0);
    ctx.restore();
  } catch (e) {
    console.warn("[Poster] ghost photo skipped:", e.message);
  }
}

// ═══════════════════════════════════════════════════════════════
// BIG RECTANGLE PHOTO  –  white frame, slightly tilted, soft shadow
//   newsItem.tilt   degrees (default TILT_DEG, 0 = straight)
// ═══════════════════════════════════════════════════════════════

// Size of the framed photo. The frame follows the photo's own shape (aspect = width / height)
// so the WHOLE image is always visible (no cropping). Wide photos: tilted frame is as wide as the
// poster. Very tall photos: height is capped and the frame gets narrower instead.
function photoGeom(tiltDeg, aspect) {
  const a   = Math.abs(tiltDeg) * Math.PI / 180;
  const sin = Math.sin(a), cos = Math.cos(a);
  const F2  = FRAME_W * 2;

  let iw, ih, ow, oh;
  if (!aspect) {
    ih = PHOTO_H;
    oh = ih + F2;
    ow = (W - oh * sin) / cos;
    iw = ow - F2;
  } else {
    ih = PHOTO_H;
    for (let i = 0; i < 8; i++) {                 // converge: width fills the poster, height follows aspect
      oh = ih + F2;
      ow = (W - oh * sin) / cos;
      iw = ow - F2;
      ih = iw / aspect;
    }
    if (ih > PHOTO_MAX_H) {                       // too tall → cap height, narrower frame
      ih = PHOTO_MAX_H;
      iw = ih * aspect;
    }
    oh = ih + F2;
    ow = iw + F2;
  }
  const half = (ow / 2) * sin + (oh / 2) * cos;   // reach above / below the centre
  return { ow, oh, iw, ih, half };
}

function drawRectPhoto(ctx, img, tiltDeg) {
  const g  = photoGeom(tiltDeg, img.width / img.height);
  const cx = W / 2, cy = g.half;                  // top edge of the tilted frame touches y = 0

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tiltDeg * Math.PI / 180);

  // white frame (with soft shadow)
  ctx.save();
  ctx.shadowColor   = "rgba(0,0,0,0.6)";
  ctx.shadowBlur    = 30;
  ctx.shadowOffsetX = 6;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle     = WHITE;
  ctx.fillRect(-g.ow / 2, -g.oh / 2, g.ow, g.oh);
  ctx.restore();

  // the full photo inside the frame (frame has the photo's own aspect → nothing is cut off)
  ctx.drawImage(img, -g.iw / 2, -g.ih / 2, g.iw, g.ih);

  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// DATE BOX (top-left)   newsItem.showDate false → hidden
//   newsItem.date  "DD.MM.YYYY" (default: today, IST)
// ═══════════════════════════════════════════════════════════════

function drawDate(ctx, newsItem) {
  if (newsItem.showDate === false) return;
  const { day, month, year } = dateParts(newsItem);

  const dayFont = 78;
  const smFont  = 34;

  ctx.save();
  ctx.textBaseline = "alphabetic";
  ctx.textAlign    = "left";

  ctx.font = `${dayFont}px ${FONT}`;
  const dayW = ctx.measureText(day).width + dayFont * 0.04 * 2;
  ctx.font = `${smFont}px ${FONT}`;
  const smW  = Math.max(ctx.measureText(month).width, ctx.measureText(year).width);

  const padX = 22, gap = 12;
  const boxW = Math.round(padX + dayW + gap + smW + padX);
  const boxH = 104;

  ctx.fillStyle = "rgba(0,0,0,0.78)";
  ctx.fillRect(0, 0, boxW, boxH);

  ctx.fillStyle   = WHITE;
  ctx.strokeStyle = WHITE;
  ctx.lineJoin    = "round";

  // day number
  ctx.font = `${dayFont}px ${FONT}`;
  ctx.lineWidth = dayFont * 0.04;
  ctx.strokeText(day, padX, 82);
  ctx.fillText(day, padX, 82);

  // month + year stacked
  const sx = padX + dayW + gap;
  ctx.font = `${smFont}px ${FONT}`;
  ctx.lineWidth = smFont * 0.04;
  ctx.strokeText(month, sx, 50);
  ctx.fillText(month, sx, 50);
  ctx.strokeText(year, sx, 88);
  ctx.fillText(year, sx, 88);

  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// LOGO (top-right) + vertical handle text (right edge)
//   newsItem.logoPath   png path (default server/assets/logo.png, optional)
//   newsItem.showLogo   false → hidden
//   newsItem.handle     small vertical text on the right edge (default env HANDLE)
// ═══════════════════════════════════════════════════════════════

async function drawLogo(ctx, newsItem) {
  if (newsItem.showLogo === false) return;
  const logo = await loadLogo(newsItem.logoPath || LOGO_PATH);
  if (!logo) return;

  const maxH = 80, maxW = 280;
  const s  = Math.min(maxH / logo.height, maxW / logo.width);
  const lw = logo.width * s, lh = logo.height * s;
  ctx.drawImage(logo, W - lw - 28, 14, lw, lh);
}

function drawHandle(ctx, newsItem) {
  const text = String(newsItem.handle || process.env.HANDLE || "").trim();
  if (!text) return;
  ctx.save();
  ctx.translate(W - 22, H * 0.17);
  ctx.rotate(Math.PI / 2);
  ctx.textAlign    = "left";
  ctx.textBaseline = "middle";
  ctx.font         = `22px ${FONT}`;
  ctx.fillStyle    = "rgba(255,255,255,0.85)";
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// TITLE  –  tiered lines
//
//   newsItem.title         headline text (auto wrapped into balanced lines)
//   newsItem.titleLines    force the lines. Each entry: string or {text, color, scale}
//                          color: "yellow" | "white" | "red" | "black" | any css colour
//                          scale: size relative to the biggest line (1 = biggest)
//   newsItem.direction     { headLines, subLines } → joined into lines
//   newsItem.uppercase     upper-case everything (English posts)
//
//   Default look: first half of the lines YELLOW, second half WHITE,
//   all with a black drop shadow. Sizes are tiered:
//     small, BIG, BIG, medium ..., (last two a bit smaller when 7+ lines)
//     e.g. 8 lines → 4 yellow + 4 white (like the sample poster)
//   Any line can still force its own colour / scale through titleLines.
// ═══════════════════════════════════════════════════════════════

function defaultStyle(n) {
  // sizes: small, big, big, then medium lines, last two a little smaller (7+ lines)
  let scales;
  if (n <= 2) {
    scales = Array(n).fill(1);
  } else {
    scales = [0.78, 1, 1];
    const rest = n - 3;
    for (let i = 0; i < rest; i++) scales.push(0.80);
    if (n >= 7) { scales[n - 2] = 0.68; scales[n - 1] = 0.68; }
  }
  // colours: first half yellow, second half white
  const yellowCount = Math.ceil(n / 2);
  return scales.map((scale, i) => ({ color: i < yellowCount ? "yellow" : "white", scale }));
}

function buildSpec(newsItem) {
  const up = newsItem.uppercase === true;
  const c  = (s) => cleanText(s, up);

  let fixed = null;

  // 1) lines chosen by the art director
  const d = newsItem.direction;
  if (d && Array.isArray(d.headLines) && d.headLines.length) {
    fixed = [
      ...d.headLines.map((t) => ({ t: c(t) })),
      ...(Array.isArray(d.subLines) ? d.subLines : []).map((t) => ({ t: c(t) })),
    ].filter((l) => l.t);
  }

  // 2) lines forced by the caller
  if (!fixed && Array.isArray(newsItem.titleLines) && newsItem.titleLines.length) {
    fixed = newsItem.titleLines
      .map((x) => {
        if (typeof x === "string") return { t: c(x) };
        if (x && typeof x === "object") return { t: c(x.text), color: x.color, scale: Number(x.scale) || undefined };
        return { t: "" };
      })
      .filter((l) => l.t);
  }

  if (fixed && fixed.length) return { fixed: fixed.slice(0, MAX_LINES) };

  // 3) plain title: wrapped automatically
  const text = c(newsItem.title);
  if (!text) return null;
  return { words: wordsOf(text) };
}

// greedy wrap, then narrow the width as long as the line count stays the same
function wrapBalanced(ctx, words, size, maxW) {
  if (!words.length) return [];
  ctx.font = `${size}px ${FONT}`;
  const space = ctx.measureText(" ").width;
  const wlen  = words.map((w) => ctx.measureText(w).width);

  const greedy = (limit) => {
    const lines = [];
    let cur = [words[0]], w = wlen[0];
    for (let i = 1; i < words.length; i++) {
      if (w + space + wlen[i] > limit) {
        lines.push(cur.join(" "));
        cur = [words[i]];
        w = wlen[i];
      } else {
        cur.push(words[i]);
        w += space + wlen[i];
      }
    }
    lines.push(cur.join(" "));
    return lines;
  };

  let best = greedy(maxW);
  const n = best.length;
  if (n < 2) return best;

  let lo = maxW * 0.45, hi = maxW;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const l = greedy(mid);
    if (l.length <= n) { best = l; hi = mid; } else { lo = mid; }
  }
  return best;
}

function applyStyles(lines) {
  const def = defaultStyle(lines.length);
  lines.forEach((l, i) => {
    if (!l.color) l.color = def[i].color;
    if (!l.scale) l.scale = def[i].scale;
  });
}

function layoutTitle(ctx, spec, availH) {
  let fallback = null;

  for (let S = SIZE_MAX; S >= TEXT_MIN; S -= 2) {
    const lines = spec.fixed
      ? spec.fixed.map((l) => ({ ...l }))
      : wrapBalanced(ctx, spec.words, Math.round(S * 0.9), TEXT_MAX_W).map((t) => ({ t }));

    applyStyles(lines);

    let ok = lines.length <= MAX_LINES;
    let total = 0;
    for (const l of lines) {
      l.size = Math.max(20, Math.round(S * l.scale));
      l.lh   = Math.round(l.size * LINE_H);
      if (textW(ctx, l.t, l.size) + l.size * BOLD_STROKE > TEXT_MAX_W + 1) ok = false;
      total += l.lh;
    }

    const layout = { lines, total, S };
    fallback = layout;
    if (ok && total <= availH) return layout;
  }
  return fallback || { lines: [], total: 0, S: TEXT_MIN };
}

function fillFor(color) {
  const c = String(color || "").toLowerCase();
  if (c === "yellow") return YELLOW;
  if (c === "white")  return WHITE;
  if (c === "red")    return RED;
  if (c === "black")  return BLACK;
  return color;
}

function drawLine(ctx, ln, base) {
  ctx.font = `${ln.size}px ${FONT}`;
  const fill = fillFor(ln.color);
  const w    = ln.size * BOLD_STROKE;

  const dx = Math.max(3, ln.size * 0.035);     // shadow offset (right)
  const dy = Math.max(4, ln.size * 0.050);     // shadow offset (down)

  // 1) black drop shadow: solid offset copy of the line
  ctx.save();
  ctx.fillStyle   = "#000000";
  ctx.strokeStyle = "#000000";
  ctx.lineWidth   = Math.max(w, 0.5);
  ctx.shadowColor = "rgba(0,0,0,0.65)";
  ctx.shadowBlur  = Math.max(8, ln.size * 0.10);
  ctx.strokeText(ln.t, W / 2 + dx, base + dy);
  ctx.fillText(ln.t,   W / 2 + dx, base + dy);
  ctx.restore();

  // 2) coloured line on top (extra weight stroke + fill)
  ctx.save();
  if (w > 0.5) {
    ctx.lineWidth   = w;
    ctx.strokeStyle = fill;
    ctx.strokeText(ln.t, W / 2, base);
  }
  ctx.fillStyle = fill;
  ctx.fillText(ln.t, W / 2, base);
  ctx.restore();
}

function drawTitle(ctx, layout, top) {
  ctx.save();
  ctx.textAlign    = "center";
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin     = "round";
  ctx.miterLimit   = 2;

  let y = top;
  for (const ln of layout.lines) {
    drawLine(ctx, ln, y + ln.lh / 2 + ln.size * 0.33);
    y += ln.lh;
  }
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
// MAIN
//
//   newsItem options:
//     title / titleLines / direction / uppercase                (see TITLE)
//     image            news photo (url / path / data-URI / Buffer); images[0] also works
//     focus {x,y}      point of the photo that must stay visible (0..1)
//     tilt             slope of the photo in degrees (default -3, 0 = straight)
//     showPhoto false  no photo (title only)
//     showGhost false  no faint blurred photo behind the top
//     showDate / date                                           (see DATE)
//     showLogo / logoPath / handle                              (see LOGO)
//     adBannerUrl, adResourceType ("image" | "video")           (AD STRIP, BELOW the poster)
// ═══════════════════════════════════════════════════════════════

async function createNewsPoster(newsItem) {

  // ── Ad pipeline ─────────────────────────────────────────────
  const hasAdUrl  = Boolean(newsItem.adBannerUrl);
  const isVideoAd = newsItem.adResourceType === "video";
  let   adImg     = null;
  let   actualAdH = DEFAULT_AD_H;
  let   liveAdVideoUrl = null;

  if (hasAdUrl && !isVideoAd) {
    try {
      console.log("[Ad] Loading image banner:", newsItem.adBannerUrl);
      const jpegBuf = await fetchAsJpegBuffer(newsItem.adBannerUrl);
      adImg         = await loadImage(jpegBuf);
      actualAdH     = computeAdHeight(adImg);
      console.log(`[Ad] Image banner loaded: ${adImg.width}x${adImg.height}px, strip: ${actualAdH}px`);
    } catch (err) {
      console.error("[Ad] Image banner load failed:", err.message);
    }
  }

  if (!adImg && hasAdUrl && isVideoAd) {
    let tmpVidPath = null;
    try {
      console.log("[Ad] Probing video banner dimensions:", newsItem.adBannerUrl);
      tmpVidPath     = path.join(os.tmpdir(), `ad_video_${Date.now()}.mp4`);
      const vidBuf   = await fetchBuffer(newsItem.adBannerUrl);
      fs.writeFileSync(tmpVidPath, vidBuf);

      const frameBuf = await extractVideoFrame(tmpVidPath, 1);
      if (frameBuf) {
        const probeImg = await loadImage(frameBuf);
        actualAdH      = computeAdHeight(probeImg);
        console.log(`[Ad] Video banner probed: ${probeImg.width}x${probeImg.height}px, strip: ${actualAdH}px`);
      } else {
        console.warn("[Ad] Video banner probe returned null — using default height");
      }
      liveAdVideoUrl = newsItem.adBannerUrl;
    } catch (err) {
      console.error("[Ad] Video banner probe failed:", err.message);
      liveAdVideoUrl = newsItem.adBannerUrl;
    } finally {
      if (tmpVidPath) {
        try { fs.unlinkSync(tmpVidPath); } catch { /* ignore */ }
      }
    }
  }

  if (!adImg && !liveAdVideoUrl) {
    console.log("[Ad] Using local video fallback (live composite):", FALLBACK_VIDEO_PATH);
    try {
      const frameBuf = await extractVideoFrame(FALLBACK_VIDEO_PATH, 1);
      if (frameBuf) {
        const probeImg = await loadImage(frameBuf);
        actualAdH      = computeAdHeight(probeImg);
        console.log(`[Ad] Local fallback probed: ${probeImg.width}x${probeImg.height}px, strip: ${actualAdH}px`);
      } else {
        console.warn("[Ad] Local fallback probe returned null — using default height");
        actualAdH = DEFAULT_AD_H;
      }
      liveAdVideoUrl = FALLBACK_VIDEO_PATH;
    } catch (err) {
      console.error("[Ad] Local fallback error:", err.message);
      actualAdH = DEFAULT_AD_H;
    }
  }

  const canvasH = liveAdVideoUrl ? H : H + actualAdH;
  console.log(`[Canvas] poster=${H}px  adStrip=${actualAdH}px (bottom)  liveVideoAd=${!!liveAdVideoUrl}  canvasH=${canvasH}px`);

  const canvas = createCanvas(W, canvasH);
  const ctx    = canvas.getContext("2d");

  // ── Poster ──────────────────────────────────────────────────

  // photo
  const src = (Array.isArray(newsItem.images) && newsItem.images.find(Boolean)) || newsItem.image || null;
  let photo = null;
  if (newsItem.showPhoto !== false && src) photo = await loadPhoto(src);
  const hasPhoto = !!photo;

  const f = newsItem.focus || (newsItem.direction && newsItem.direction.focus) || DEFAULT_FOCUS;
  const focus = {
    x: clamp(Number(f.x) || DEFAULT_FOCUS.x, 0, 1),
    y: clamp(Number(f.y) || DEFAULT_FOCUS.y, 0, 1),
  };

  const tilt = Number.isFinite(Number(newsItem.tilt)) && newsItem.tilt !== undefined && newsItem.tilt !== null
    ? Number(newsItem.tilt)
    : TILT_DEG;

  // 1. red background image
  const bg = await loadRedBg();
  drawBackground(ctx, bg);

  // 2. faint ghost of the photo + big tilted framed rectangle photo
  if (hasPhoto) {
    if (newsItem.showGhost !== false) drawGhostPhoto(ctx, photo, focus);
    drawRectPhoto(ctx, photo, tilt);
  }

  // 3. date box, logo, handle
  drawDate(ctx, newsItem);
  await drawLogo(ctx, newsItem);
  drawHandle(ctx, newsItem);

  // 4. title (tiered yellow / white lines)
  const spec = buildSpec(newsItem);
  if (spec) {
    const photoBottom = photoGeom(tilt, photo ? photo.width / photo.height : 0).half * 2;
    const areaTop     = hasPhoto ? Math.round(photoBottom + TITLE_GAP_TOP) : 150;
    const areaBottom  = H - TITLE_BOTTOM_GAP;
    const availH      = Math.max(200, areaBottom - areaTop);
    const layout      = layoutTitle(ctx, spec, availH);
    const top         = areaTop + Math.max(0, Math.round((availH - layout.total) / 2));
    drawTitle(ctx, layout, top);
  }

  // ── Reset ───────────────────────────────────────────────────
  ctx.textAlign    = "left";
  ctx.textBaseline = "alphabetic";

  // ── Ad strip (static, BELOW the poster) ─────────────────────
  if (!liveAdVideoUrl) {
    drawAdStrip(ctx, adImg, H, actualAdH);
  }

  const buffer = await canvasToBuffer(canvas, "image/png");
  return { type: "image", buffer, liveAdVideoUrl, adH: actualAdH, adPosition: "bottom" };
}

module.exports = { createNewsPoster, toNodeBuffer, loadPhoto };
