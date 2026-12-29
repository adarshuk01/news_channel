// mydesignnew – colour poster: logo top-left, date top-right, photo fading into the background,
// stacked white + lime headline, footer + AD STRIP below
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

const WHITE = "#ffffff";
const LIME  = "#e4ff7a";

// background colours [top, bottom], all dark enough for white + lime text
const THEMES = [
  ["#0e0b52", "#1a10a8"],   // blue
  ["#3d0508", "#8f0d16"],   // red
  ["#032b1d", "#08603f"],   // green
  ["#240742", "#541091"],   // purple
  ["#032a35", "#06606e"],   // teal
  ["#3a1602", "#843604"],   // burnt orange
  ["#3b0428", "#8a0c5c"],   // magenta
  ["#10161f", "#2b3a52"],   // slate
];

// "random" per headline: different news → different colour, same news → same colour
function pickTheme(newsItem) {
  if (newsItem.bgColor) return [newsItem.bgColor, newsItem.bgColor];
  const key = String(newsItem.title || newsItem.titleLines?.join(" ") || Math.random());
  let h = 2166136261;
  for (const ch of key) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return THEMES[h % THEMES.length];
}

// per headline line: colour, biggest font size, widest it may be
const TIERS = [
  { color: WHITE, max: 180, width: 760 },
  { color: WHITE, max: 84,  width: 920 },
  { color: LIME,  max: 124, width: 900 },
  { color: LIME,  max: 98,  width: 920 },
  { color: LIME,  max: 124, width: 860 },
];
const PHOTO_H     = 820;
const TEXT_BOTTOM = 1195;
const LINE_H      = 1.08;
const DEFAULT_FOCUS = { x: 0.5, y: 0.3 };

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
// line 1 = first word, line 2 = next few words (white), rest = 3 lime lines.
// To choose the breaks yourself pass titleLines: ["…", "…", "…", "…", "…"]
const clean = (s) => String(s ?? "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();

// split words into k lines so that the longest line is as short as possible
function partition(ctx, words, k, tier = 2) {
  if (k <= 1) return [words.join(" ")];
  let best = null;
  for (let e = 1; e <= words.length - (k - 1); e++) {
    const lines = [words.slice(0, e).join(" "), ...partition(ctx, words.slice(e), k - 1, tier + 1)];
    // bigger tiers should get the shorter text
    const cost = Math.max(...lines.map((l, i) => ctx.measureText(l).width * TIERS[tier + i].max / TIERS[tier + i].width));
    if (!best || cost < best.cost) best = { cost, lines };
  }
  return best.lines;
}

function titleLines(ctx, newsItem) {
  if (newsItem.titleLines?.length) return newsItem.titleLines.map(clean).filter(Boolean).slice(0, 5);
  const words = clean(newsItem.title).split(" ").filter(Boolean);
  if (words.length <= 5) return words;
  const second = clamp(Math.round((words.length - 1) * 0.35), 1, 4);
  const rest = words.slice(1 + second);
  ctx.font = `100px ${FONT}`;
  return [words[0], words.slice(1, 1 + second).join(" "), ...partition(ctx, rest, Math.min(3, rest.length))];
}

function drawTitle(ctx, newsItem) {
  const lines = titleLines(ctx, newsItem).map((t, i) => {
    ctx.font = `100px ${FONT}`;
    const tier = TIERS[i];
    return { t, color: tier.color, size: Math.floor(Math.min(tier.max, (tier.width / ctx.measureText(t).width) * 100)) };
  });
  let y = TEXT_BOTTOM - lines.reduce((s, l) => s + l.size * LINE_H, 0);

  ctx.save();
  ctx.textAlign     = "center";
  ctx.textBaseline  = "middle";
  ctx.lineJoin      = "round";
  ctx.shadowColor   = "rgba(0,0,40,0.75)";
  ctx.shadowBlur    = 14;
  ctx.shadowOffsetY = 4;
  for (const l of lines) {
    ctx.font = `${l.size}px ${FONT}`;
    ctx.fillStyle = ctx.strokeStyle = l.color;
    ctx.lineWidth = l.size * 0.012;           // light extra weight
    ctx.strokeText(l.t, W / 2, y + (l.size * LINE_H) / 2);
    ctx.fillText(l.t, W / 2, y + (l.size * LINE_H) / 2);
    y += l.size * LINE_H;
  }
  ctx.restore();
}

// ═══════════════ BACKGROUND + PHOTO ═══════════════
function drawBackground(ctx, photo, focus, [top, bottom]) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  if (!photo) return;

  // photo keeps its own colours; only its lower edge fades into the background
  const layer = createCanvas(W, PHOTO_H);
  const c = layer.getContext("2d");
  drawCover(c, photo, 0, 0, W, PHOTO_H, focus);
  c.globalCompositeOperation = "destination-in";
  const m = c.createLinearGradient(0, 0, 0, PHOTO_H);
  m.addColorStop(0, "rgba(0,0,0,1)");
  m.addColorStop(0.62, "rgba(0,0,0,1)");
  m.addColorStop(1, "rgba(0,0,0,0)");
  c.fillStyle = m;
  c.fillRect(0, 0, W, PHOTO_H);
  ctx.drawImage(layer, 0, 0);
}

// ═══════════════ LOGO / DATE / FOOTER ═══════════════
const MONTHS = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];

function dateParts(newsItem) {
  const m = String(newsItem.date || "").match(/(\d{1,2})\D+(\d{1,2})\D+(\d{4})/);
  const [d, mo, y] = m ? m.slice(1) : new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", day: "numeric", month: "numeric", year: "numeric",
  }).format(new Date()).split("/");
  return { day: String(Number(d)), month: MONTHS[Number(mo) - 1] || "", year: y };
}

async function drawHeader(ctx, newsItem) {
  ctx.save();
  const p = newsItem.logoPath || LOGO_PATH;
  if (newsItem.showLogo !== false && fs.existsSync(p)) {
    const logo = await loadImage(fs.readFileSync(p));
    const s = Math.min(90 / logo.height, 460 / logo.width);
    ctx.drawImage(logo, 68, 46, logo.width * s, logo.height * s);
  } else if (newsItem.showLogo !== false) {
    ctx.font = `54px ${FONT}`;
    const w = ctx.measureText("FLASH KERALAM").width + 40;
    ctx.fillStyle = "#e4000f";
    ctx.fillRect(68, 46, w, 78);
    ctx.fillStyle = WHITE;
    ctx.textBaseline = "middle";
    ctx.fillText("FLASH KERALAM", 88, 87);
  }
  if (newsItem.showDate !== false) {
    const { day, month } = dateParts(newsItem);
    ctx.fillStyle = WHITE;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.shadowColor = "rgba(0,0,0,0.9)";
    ctx.shadowBlur = 12;
    ctx.font = `78px ${FONT}`;
    ctx.fillText(day, 984, 98);
    ctx.font = `38px ${FONT}`;
    ctx.fillText(month, 984, 134);
  }
  ctx.restore();
}

function drawFooter(ctx, newsItem) {
  const site = newsItem.siteText || process.env.SITE_TEXT || "FLASH KERALAM";
  ctx.save();
  ctx.fillStyle = WHITE;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `36px ${FONT}`;
  ctx.fillText(`${site}   |   ${dateParts(newsItem).year}`, W / 2, 1262, W - 120);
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
//   title | titleLines, image | images[0], focus {x,y}, date "DD.MM.YYYY",
//   showDate, logoPath, showLogo, siteText, bgColor (fixed dark colour), adBannerUrl, adResourceType
async function createNewsPoster(newsItem) {
  const ad = await prepareAd(newsItem);
  const canvas = createCanvas(W, ad.video ? H : H + ad.adH);
  const ctx = canvas.getContext("2d");

  const src = newsItem.images?.find(Boolean) || newsItem.image;
  const photo = src ? await loadPhoto(src) : null;

  drawBackground(ctx, photo, newsItem.focus || newsItem.direction?.focus || DEFAULT_FOCUS, pickTheme(newsItem));
  await drawHeader(ctx, newsItem);
  drawTitle(ctx, newsItem);
  drawFooter(ctx, newsItem);
  if (!ad.video) drawAdStrip(ctx, ad.adImg, H, ad.adH);

  const buffer = toNodeBuffer(canvas.toBuffer("image/png"));
  return { type: "image", buffer, liveAdVideoUrl: ad.video, adH: ad.adH, adPosition: "bottom" };
}

module.exports = { createNewsPoster, toNodeBuffer, loadPhoto };
