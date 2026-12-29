// mydesignnew – full-bleed photo(s) fading to black, date top-left, yellow headline,
// white sub-headline, logo badge, cyan site tab + AD STRIP below the poster
const { createCanvas, GlobalFonts, loadImage } = require("@napi-rs/canvas");
const path  = require("path");
const sharp = require("sharp");
const fs    = require("fs");
const os    = require("os");

let ffmpeg;
try {
  ffmpeg = require("fluent-ffmpeg");
  const ffmpegPath  = require("ffmpeg-static");
  const ffprobePath = require("ffprobe-static").path;
  if (ffmpegPath && fs.existsSync(ffmpegPath)) ffmpeg.setFfmpegPath(ffmpegPath);
  if (ffprobePath && fs.existsSync(ffprobePath)) ffmpeg.setFfprobePath(ffprobePath);
} catch (err) {
  console.error("[Video] fluent-ffmpeg setup failed:", err.message);
  ffmpeg = null;
}

// ── Font ─────────────────────────────────────────────────────
const FONT_FILE = path.join(__dirname, "../fonts/AnekMalayalam_SemiCondensed-Bold.ttf");
if (fs.existsSync(FONT_FILE)) GlobalFonts.registerFromPath(FONT_FILE, "Malayalam");
else console.error("❌ AnekMalayalam_SemiCondensed-Bold.ttf not found in server/fonts");
const FONT = "Malayalam, sans-serif";

const FALLBACK_VIDEO_PATH = process.env.FALLBACK_VIDEO || path.join(__dirname, "../assets/ad_fallback.mp4");
const LOGO_PATH = process.env.LOGO_PATH || path.join(__dirname, "../assets/logo.png");

// ── Layout ───────────────────────────────────────────────────
const W = 1080;
const H = 1350;
const DEFAULT_AD_H = 180;
const MAX_AD_H     = 320;

const YELLOW = "#f4ff1f";
const WHITE  = "#ffffff";
const CYAN   = "#00b8f0";

const TEXT_MAX_W = 1020;
const YELLOW_SIZE = 104;                // base yellow size
const WHITE_SIZE  = 72;
const BAR_W = 750, BAR_H = 78;
const LOGO_SIZE = 100;
const LINE_H = 1.13;
const DEFAULT_FOCUS = { x: 0.5, y: 0.25 };

// ═══════════════ HELPERS ═══════════════
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

function toNodeBuffer(data) {
  if (Buffer.isBuffer(data))       return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data))    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  throw new TypeError("toNodeBuffer: unsupported type");
}

async function fetchBuffer(url) {
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return toNodeBuffer(await res.arrayBuffer());
}

async function sourceToBuffer(src) {
  if (typeof src !== "string") return toNodeBuffer(src);
  if (src.startsWith("data:")) return Buffer.from(src.slice(src.indexOf(",") + 1), "base64");
  if (/^https?:\/\//i.test(src)) return fetchBuffer(src);
  return fs.readFileSync(src.replace(/^file:\/\//i, ""));
}

async function loadPhoto(src) {
  try {
    const raw = await sourceToBuffer(src);
    const buf = await sharp(raw, { failOn: "none" })
      .rotate()
      .resize({ width: 2200, height: 2200, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 92 })
      .toBuffer();
    return await loadImage(buf);
  } catch (e) {
    console.warn("[Poster] photo failed:", e.message);
    return null;
  }
}

function drawCover(ctx, img, x, y, w, h, focus = DEFAULT_FOCUS) {
  const s  = Math.max(w / img.width, h / img.height);
  const dw = img.width * s, dh = img.height * s;
  const dx = x + clamp(w / 2 - focus.x * dw, w - dw, 0);
  const dy = y + clamp(h / 2 - focus.y * dh, h - dh, 0);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();
}

// ═══════════════ TITLE ═══════════════
const clean = (s) => String(s ?? "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();

// Words are never changed. Returns { yellow, white }.
function splitTitle(newsItem) {
  const d = newsItem.direction;
  if (d?.headLines?.length) {
    return { yellow: clean(d.headLines.join(" ")), white: clean((d.subLines || []).join(" ")) };
  }
  const t = clean(newsItem.title);
  // 1) quoted part → yellow, rest → white
  let m = t.match(/^(['‘"“].+?['’"”])(?=\s|[,;:\-–—]|$)[\s,;:\-–—]*(.*)$/);
  // 2) first sentence / clause
  if (!m) m = t.match(/^(.+?(?:[!?:;]|\.(?=\s)| [-–—|]))\s+(.+)$/);
  if (m && m[1].split(" ").length >= 2) {
    return { yellow: m[1].replace(/\s*[:;|\-–—]$/, ""), white: m[2] };
  }
  // 3) last third of the words → white
  const w = t.split(" ");
  if (w.length < 5) return { yellow: t, white: "" };
  const cut = Math.ceil(w.length * 0.65);
  return { yellow: w.slice(0, cut).join(" "), white: w.slice(cut).join(" ") };
}

// split words into k lines, minimising the widest (width × weight) line
function partition(ctx, words, weights) {
  const k = weights.length, n = words.length, memo = new Map();
  const solve = (i, j) => {
    if (j === k - 1) {
      const line = words.slice(i).join(" ");
      return { cost: ctx.measureText(line).width * weights[j], lines: [line] };
    }
    const key = `${i},${j}`;
    if (memo.has(key)) return memo.get(key);
    let best = null;
    for (let e = i + 1; e <= n - (k - 1 - j); e++) {
      const line = words.slice(i, e).join(" ");
      const rest = solve(e, j + 1);
      const cost = Math.max(ctx.measureText(line).width * weights[j], rest.cost);
      if (!best || cost < best.cost) best = { cost, lines: [line, ...rest.lines] };
    }
    memo.set(key, best);
    return best;
  };
  return solve(0, 0).lines;
}

function buildBlock(ctx, text, base, color, maxLines, hero) {
  if (!text) return [];
  const words = text.split(" ");
  ctx.font = `${base}px ${FONT}`;
  const k = clamp(Math.ceil(ctx.measureText(text).width / (TEXT_MAX_W * 0.8)), 1,
                  Math.min(maxLines, words.length));
  // hero line (3rd of 4, 2nd of 2–3) is bigger
  const heroAt = hero && k > 1 ? (k === 4 ? 2 : 1) : -1;
  const scales = Array.from({ length: k }, (_, i) => (i === heroAt ? 1.45 : 1));

  return partition(ctx, words, scales).map((t, i) => {
    ctx.font = `${base}px ${FONT}`;
    const fit = (TEXT_MAX_W / ctx.measureText(t).width) * base;
    return { t, color, size: Math.floor(Math.min(base * scales[i], fit)) };
  });
}

function layoutTitle(ctx, newsItem, maxH) {
  const { yellow, white } = splitTitle(newsItem);
  const lines = [
    ...buildBlock(ctx, yellow, YELLOW_SIZE, YELLOW, 4, true),
    ...buildBlock(ctx, white, WHITE_SIZE, WHITE, 3, false),
  ];
  const height = () => lines.reduce((s, l) => s + l.size * LINE_H, 0);
  const h = height();
  if (h > maxH) lines.forEach((l) => (l.size = Math.floor(l.size * (maxH / h))));
  return { lines, height: height() };
}

function drawTitle(ctx, layout, top) {
  ctx.save();
  ctx.textAlign     = "center";
  ctx.textBaseline  = "middle";
  ctx.shadowColor   = "rgba(0,0,0,0.85)";
  ctx.shadowBlur    = 10;
  ctx.shadowOffsetY = 3;
  let y = top;
  for (const l of layout.lines) {
    const lh = l.size * LINE_H;
    ctx.font      = `${l.size}px ${FONT}`;
    ctx.fillStyle = l.color;
    ctx.fillText(l.t, W / 2, y + lh / 2);
    y += lh;
  }
  ctx.restore();
}

// ═══════════════ DATE / LOGO / SITE BAR ═══════════════
function dateText(newsItem) {
  if (newsItem.date) return String(newsItem.date);
  const p = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric",
  }).format(new Date());
  return p.replace(/\//g, ".");
}

function drawDate(ctx, newsItem) {
  if (newsItem.showDate === false) return;
  ctx.save();
  ctx.font         = `40px ${FONT}`;
  ctx.fillStyle    = WHITE;
  ctx.shadowColor  = "rgba(0,0,0,0.8)";
  ctx.shadowBlur   = 12;
  ctx.textBaseline = "middle";
  ctx.fillText(dateText(newsItem), 126, 58);
  ctx.restore();
}

async function loadLogo(newsItem) {
  if (newsItem.showLogo === false) return null;
  const p = newsItem.logoPath || LOGO_PATH;
  try {
    return fs.existsSync(p) ? await loadImage(fs.readFileSync(p)) : null;
  } catch (e) {
    console.warn("[Logo] failed:", e.message);
    return null;
  }
}

function drawSiteBar(ctx, newsItem) {
  const x = (W - BAR_W) / 2, y = H - BAR_H, r = 18;
  ctx.save();
  ctx.fillStyle = CYAN;
  ctx.beginPath();
  ctx.moveTo(x, H);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.lineTo(x + BAR_W - r, y);
  ctx.quadraticCurveTo(x + BAR_W, y, x + BAR_W, y + r);
  ctx.lineTo(x + BAR_W, H);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle    = "#06131c";
  ctx.font         = `40px ${FONT}`;
  ctx.textAlign    = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(newsItem.siteText || process.env.SITE_TEXT || "FLASH KERALAM", W / 2, y + BAR_H / 2 + 2, BAR_W - 40);
  ctx.restore();
}

// ═══════════════ VIDEO FRAME + AD STRIP ═══════════════
function extractVideoFrame(videoPath) {
  return new Promise((resolve) => {
    if (!ffmpeg || !fs.existsSync(videoPath) || fs.statSync(videoPath).size === 0) return resolve(null);
    const tmp = path.join(os.tmpdir(), `ad_frame_${Date.now()}.png`);
    const done = (v) => { clearTimeout(timer); fs.unlink(tmp, () => {}); resolve(v); };
    const timer = setTimeout(() => done(null), 15000);
    ffmpeg(videoPath)
      .on("error", (e) => { console.error("[Video]", e.message); done(null); })
      .on("end", () => done(fs.existsSync(tmp) ? fs.readFileSync(tmp) : null))
      .screenshots({ timestamps: [1], filename: path.basename(tmp), folder: os.tmpdir(), size: `${W}x?` });
  });
}

const computeAdHeight = (img) => clamp(Math.round((img.height / img.width) * W), DEFAULT_AD_H, MAX_AD_H);

function drawAdStrip(ctx, adImg, y, adH) {
  if (adImg) {
    drawCover(ctx, adImg, 0, y, W, adH, { x: 0.5, y: 0.5 });
    return;
  }
  ctx.save();
  ctx.fillStyle = "#0d1b4b";
  ctx.fillRect(0, y, W, adH);
  ctx.textAlign    = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle    = WHITE;
  ctx.font         = `42px ${FONT}`;
  ctx.fillText("ADVERTISE WITH US", W / 2, y + adH / 2 - 29);
  ctx.fillStyle = "#ffcc33";
  ctx.font      = `44px ${FONT}`;
  ctx.fillText("Send us a message", W / 2, y + adH / 2 + 29);
  ctx.restore();
}

async function prepareAd(newsItem) {
  const url = newsItem.adBannerUrl;
  if (url && newsItem.adResourceType !== "video") {
    try {
      const jpg = await sharp(await fetchBuffer(url)).jpeg().toBuffer();
      const adImg = await loadImage(jpg);
      return { adImg, adH: computeAdHeight(adImg), video: null };
    } catch (e) {
      console.error("[Ad] image banner failed:", e.message);
    }
  }

  const video = url && newsItem.adResourceType === "video" ? url : FALLBACK_VIDEO_PATH;
  let adH = DEFAULT_AD_H, tmp = null;
  try {
    let file = video;
    if (/^https?:\/\//i.test(video)) {
      tmp = path.join(os.tmpdir(), `ad_video_${Date.now()}.mp4`);
      fs.writeFileSync(tmp, await fetchBuffer(video));
      file = tmp;
    }
    const frame = await extractVideoFrame(file);
    if (frame) adH = computeAdHeight(await loadImage(frame));
  } catch (e) {
    console.error("[Ad] video probe failed:", e.message);
  } finally {
    if (tmp) fs.unlink(tmp, () => {});
  }
  const usable = /^https?:\/\//i.test(video) || fs.existsSync(video);
  return { adImg: null, adH, video: usable ? video : null };
}

// ═══════════════ MAIN ═══════════════
//   title            headline (words are kept exactly; yellow = quote / first sentence)
//   direction        { headLines, subLines } to force the yellow / white split
//   image | images   one photo, or two placed side by side
//   focus            {x,y} 0..1, or focuses: [{x,y},{x,y}]
//   date, showDate, logoPath, showLogo, siteText, adBannerUrl, adResourceType
async function createNewsPoster(newsItem) {
  const ad = await prepareAd(newsItem);
  const canvas = createCanvas(W, ad.video ? H : H + ad.adH);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, W, H);

  // text is measured first, so the photo and fade follow the headline height
  const logo = await loadLogo(newsItem);
  const logoTop = H - BAR_H - LOGO_SIZE - 12;
  const textBottom = logo ? logoTop - 8 : H - BAR_H - 30;
  const layout = layoutTitle(ctx, newsItem, textBottom - 450);
  const textTop = textBottom - layout.height;
  const photoH = Math.round(clamp(textTop + 150, 760, 1040));

  const sources = (newsItem.images?.filter(Boolean).length ? newsItem.images.filter(Boolean) : [newsItem.image])
    .filter(Boolean).slice(0, 2);
  const photos = (await Promise.all(sources.map(loadPhoto))).filter(Boolean);
  photos.forEach((img, i) => {
    const w = W / photos.length;
    const focus = newsItem.focuses?.[i] || newsItem.focus || newsItem.direction?.focus || DEFAULT_FOCUS;
    drawCover(ctx, img, i * w, 0, w, photoH, focus);
  });

  // black fade
  const fadeTop = textTop - 220;
  const g = ctx.createLinearGradient(0, fadeTop, 0, photoH);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(clamp((textTop + 10 - fadeTop) / (photoH - fadeTop), 0.1, 0.9), "rgba(0,0,0,0.85)");
  g.addColorStop(1, "#000000");
  ctx.fillStyle = g;
  ctx.fillRect(0, fadeTop, W, photoH - fadeTop + 1);

  drawDate(ctx, newsItem);
  drawTitle(ctx, layout, textTop);

  if (logo) {
    const s = Math.min(LOGO_SIZE / logo.height, 260 / logo.width);
    ctx.drawImage(logo, (W - logo.width * s) / 2, logoTop + 6, logo.width * s, logo.height * s);
  }
  drawSiteBar(ctx, newsItem);

  if (!ad.video) drawAdStrip(ctx, ad.adImg, H, ad.adH);

  const buffer = toNodeBuffer(canvas.toBuffer("image/png"));
  return { type: "image", buffer, liveAdVideoUrl: ad.video, adH: ad.adH, adPosition: "bottom" };
}

module.exports = { createNewsPoster, toNodeBuffer, loadPhoto };
