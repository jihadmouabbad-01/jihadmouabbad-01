// Render every profile card twice (light + dark) into profile/cards/ and
// write README.md + preview.html. Cards are self-contained animated SVGs:
// CSS keyframes only, JetBrains Mono subset + embedded per card, no JS,
// no external references. Resting state is always the finished card, and
// all animation sits behind prefers-reduced-motion: no-preference.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import subsetFont from "subset-font";
import * as simpleIcons from "simple-icons";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(await readFile(path.join(root, "profile/config.json"), "utf8"));

/* ---------------- themes ---------------- */
const THEMES = {
  light: {
    card: "#FBF3EC", border: "#EAD3CC", text: "#1E0B0C", secondary: "#7A5E5A",
    squares: ["#F1E2DD", "#F7C6BF", "#F08A80", "#E1141A", "#9A0B10"],
  },
  dark: {
    card: "#140A0B", border: "#2E1A1C", text: "#FBF3EC", secondary: "#A98F8B",
    squares: ["#24100F", "#5A0D12", "#9A1218", "#E1141A", "#FF5A5E"],
  },
};

/* ---------------- small helpers ---------------- */
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fmt = (n) => n.toLocaleString("en-US");

function hashString(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
const shortHash = (s) => hashString(s).toString(16).padStart(8, "0").slice(0, 7);
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const rgbToHex = (rgb) => "#" + rgb.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0")).join("");
const mix = (a, b, t) => rgbToHex(hexToRgb(a).map((v, i) => v + (hexToRgb(b)[i] - v) * t));
const luminance = (hex) => { const [r, g, b] = hexToRgb(hex); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
// Keep brand colours readable on both card backgrounds.
function brandColor(hex, themeName) {
  const color = "#" + hex;
  const lum = luminance(color);
  if (themeName === "dark" && lum < 0.28) return mix(color, "#FFFFFF", 0.68);
  if (themeName === "light" && lum > 0.72) return mix(color, "#000000", 0.38);
  return color;
}
// JetBrains Mono advance width is 0.6em.
const textWidth = (s, size) => s.length * size * 0.6;
function wrap(s, size, maxWidth) {
  const maxChars = Math.max(8, Math.floor(maxWidth / (size * 0.6)));
  const lines = [];
  let line = "";
  for (const word of s.split(/\s+/)) {
    if (line && (line + " " + word).length > maxChars) { lines.push(line); line = word; }
    else line = line ? line + " " + word : word;
  }
  if (line) lines.push(line);
  return lines;
}

/* ---------------- font subsetting ---------------- */
const fontFiles = {
  400: path.join(root, "node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2"),
  700: path.join(root, "node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2"),
};
const fontBuffers = { 400: await readFile(fontFiles[400]), 700: await readFile(fontFiles[700]) };
const subsetCache = new Map();
async function fontFaceCss(text, weights) {
  const chars = [...new Set(text)].sort().join("");
  const key = chars + "|" + weights.join(",");
  if (!subsetCache.has(key)) {
    const faces = [];
    for (const weight of weights) {
      const subset = await subsetFont(fontBuffers[weight], chars, { targetFormat: "woff2" });
      faces.push(
        `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:${weight};` +
        `src:url(data:font/woff2;base64,${subset.toString("base64")}) format('woff2')}`,
      );
    }
    subsetCache.set(key, faces.join(""));
  }
  return subsetCache.get(key);
}

/* ---------------- animation CSS ---------------- */
// One shared stylesheet per card. Every animation loops over --dur: build in
// the first few percent, hold readable, clear near the end, repeat. Per-
// element animation-delay ripples the build (and the clear) across the card.
const cardCss = (dur) => `
text{font-family:'JetBrains Mono',ui-monospace,monospace}
.pop,.flip,.drop,.bgpop,.namepop,.hl{transform-box:fill-box;transform-origin:center}
@media (prefers-reduced-motion: no-preference){
  .pop,.fade,.flip,.drop,.bgpop,.namepop,.late,.hl,.sweep,.draw{animation-duration:${dur}s;animation-iteration-count:infinite;animation-fill-mode:backwards;animation-timing-function:ease-out;animation-delay:var(--d,0s)}
  .pop{animation-name:pop}.fade{animation-name:fade}.flip{animation-name:flip}.drop{animation-name:drop}
  .bgpop{animation-name:bgpop}.namepop{animation-name:pop}.late{animation-name:late}.hl{animation-name:hl}
  .sweep{animation-name:sweep;animation-timing-function:linear}.draw{animation-name:draw;animation-timing-function:linear}
  @keyframes pop{0%{opacity:0;transform:scale(.25)}4%{opacity:1;transform:scale(1.14)}7%{transform:scale(1)}88%{opacity:1;transform:scale(1)}93%,100%{opacity:0;transform:scale(.25)}}
  @keyframes bgpop{0%{opacity:0;transform:scale(.25)}4%{opacity:.45;transform:scale(1.1)}7%{transform:scale(1)}88%{opacity:.45;transform:scale(1)}93%,100%{opacity:0;transform:scale(.25)}}
  @keyframes fade{0%{opacity:0;transform:translateY(10px)}5%{opacity:1;transform:translateY(0)}88%{opacity:1;transform:translateY(0)}93%,100%{opacity:0;transform:translateY(10px)}}
  @keyframes flip{0%{opacity:0;transform:scaleX(0)}5%{opacity:1;transform:scaleX(1.06)}8%{transform:scaleX(1)}88%{opacity:1;transform:scaleX(1)}93%,100%{opacity:0;transform:scaleX(0)}}
  @keyframes drop{0%{opacity:0;transform:translateY(-26px)}5%{opacity:1;transform:translateY(2px)}8%{transform:translateY(0)}88%{opacity:1;transform:translateY(0)}93%,100%{opacity:0;transform:translateY(-26px)}}
  @keyframes late{0%,18%{opacity:0;transform:translateY(8px)}27%{opacity:1;transform:translateY(0)}88%{opacity:1;transform:translateY(0)}93%,100%{opacity:0;transform:translateY(8px)}}
  @keyframes hl{0%{opacity:0;transform:scale(.5)}4%{opacity:1;transform:scale(1.3)}7%{transform:scale(1)}88%{opacity:1;transform:scale(1)}93%,100%{opacity:0;transform:scale(.5)}}
  @keyframes sweep{0%,14%{opacity:0;transform:translateX(-260px)}20%{opacity:.55}34%{opacity:0;transform:translateX(900px)}100%{opacity:0;transform:translateX(900px)}}
  @keyframes draw{0%{stroke-dashoffset:var(--len)}22%{stroke-dashoffset:0}88%{stroke-dashoffset:0}94%,100%{stroke-dashoffset:var(--len)}}
}`;
const delay = (s) => ` style="--d:${s.toFixed(2).replace(/^0/, "")}s"`;

/* ---------------- card scaffold ---------------- */
class Card {
  constructor(name, width, height, themeName, dur = 12) {
    this.name = name; this.width = width; this.height = height;
    this.themeName = themeName; this.theme = THEMES[themeName]; this.dur = dur;
    this.parts = []; this.texts = ""; this.weights = new Set();
  }
  add(svg) { this.parts.push(svg); return this; }
  // Every visible string goes through here so the font subset covers it.
  text(x, y, str, { size = 18, weight = 400, fill = this.theme.text, anchor = "start", cls = "", d = null, opacity = null } = {}) {
    this.texts += str; this.weights.add(weight);
    const attrs = [
      `x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}"`,
      anchor !== "start" ? `text-anchor="${anchor}"` : "",
      cls ? `class="${cls}"` : "",
      opacity !== null ? `opacity="${opacity}"` : "",
      d !== null ? `style="--d:${d.toFixed(2).replace(/^0/, '')}s"` : "",
    ].filter(Boolean).join(" ");
    return this.add(`<text ${attrs}>${esc(str)}</text>`);
  }
  square(x, y, size, fill, { rx = 3, cls = "pop", d = 0, opacity = null, stroke = null } = {}) {
    const attrs = [
      `x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${size}" height="${size}" rx="${rx}" fill="${fill}"`,
      stroke ? `stroke="${stroke}" stroke-width="1.5"` : "",
      opacity !== null ? `opacity="${opacity}"` : "",
      cls ? `class="${cls}"${delay(d)}` : "",
    ].filter(Boolean).join(" ");
    return this.add(`<rect ${attrs}/>`);
  }
  // Section title: three accent squares + lowercase bold label.
  title(label, x = 40, y = 56) {
    const t = this.theme;
    [t.squares[1], t.squares[2], t.squares[3]].forEach((fill, i) =>
      this.square(x + i * 20, y - 15, 14, fill, { rx: 3, d: i * 0.08 }));
    this.text(x + 68, y, label, { size: 27, weight: 700, cls: "fade", d: 0.1 });
    return this;
  }
  samplePill() {
    const label = "Sample data";
    const w = textWidth(label, 14) + 28;
    const x = this.width - 40 - w;
    this.add(`<rect x="${x}" y="30" width="${w}" height="30" rx="15" fill="none" stroke="${this.theme.secondary}" stroke-width="1.5" class="fade"${delay(0.2)}/>`);
    this.text(x + w / 2, 50, label, { size: 14, fill: this.theme.secondary, anchor: "middle", cls: "fade", d: 0.2 });
    return this;
  }
  async svg() {
    const t = this.theme;
    const fonts = await fontFaceCss(this.texts, [...this.weights].sort());
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.width}" height="${this.height}" viewBox="0 0 ${this.width} ${this.height}" role="img">` +
      `<style>${fonts}${cardCss(this.dur)}</style>` +
      `<rect x="1" y="1" width="${this.width - 2}" height="${this.height - 2}" rx="18" fill="${t.card}" stroke="${t.border}" stroke-width="2"/>` +
      this.parts.join("") + `</svg>\n`;
  }
}

/* ---------------- icons ---------------- */
const STACK_ICONS = {
  Python: "siPython", Java: "siOpenjdk", "C++": "siCplusplus", PHP: "siPhp",
  JavaScript: "siJavascript", TypeScript: "siTypescript", Django: "siDjango",
  Laravel: "siLaravel", React: "siReact", Angular: "siAngular", Docker: "siDocker",
  Git: "siGit", Linux: "siLinux", MySQL: "siMysql", MongoDB: "siMongodb",
  Instagram: "siInstagram", GitHub: "siGithub",
};
// Draw a simple-icons logo centred at (cx, cy) with the given pixel size.
function icon(card, key, cx, cy, size) {
  const iconDef = STACK_ICONS[key] ? simpleIcons[STACK_ICONS[key]] : null;
  if (iconDef) {
    const scale = size / 24;
    card.add(`<path d="${iconDef.path}" fill="${brandColor(iconDef.hex, card.themeName)}" transform="translate(${(cx - size / 2).toFixed(1)} ${(cy - size / 2).toFixed(1)}) scale(${scale.toFixed(3)})"/>`);
    return;
  }
  // No logo in simple-icons (C#, LinkedIn, Email, unknown): simple line icon.
  const t = card.theme;
  const stroke = t.squares[3];
  const half = size / 2;
  if (key === "Email") {
    card.add(`<g fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linejoin="round">` +
      `<rect x="${cx - half}" y="${cy - half * 0.72}" width="${size}" height="${size * 0.72}" rx="5"/>` +
      `<path d="M${cx - half} ${cy - half * 0.72} L${cx} ${cy + half * 0.18} L${cx + half} ${cy - half * 0.72}"/></g>`);
  } else {
    const label = key === "LinkedIn" ? "in" : key;
    card.add(`<rect x="${cx - half}" y="${cy - half}" width="${size}" height="${size}" rx="9" fill="none" stroke="${stroke}" stroke-width="2.4"/>`);
    card.text(cx, cy + size * 0.19, label, { size: Math.round(size * 0.52), weight: 700, fill: stroke, anchor: "middle" });
  }
}

/* ---------------- data: real or labelled sample ---------------- */
let realData = null;
try {
  const parsed = JSON.parse(await readFile(path.join(root, "profile/data/github.json"), "utf8"));
  if (parsed.username === config.username) realData = parsed;
} catch { /* no fetched data yet */ }
const isSample = !realData;

function sampleCalendar() {
  const rand = rng(hashString(config.username + ":sample-calendar"));
  const days = [];
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const start = new Date(today); start.setDate(start.getDate() - 370 - today.getDay());
  for (let i = 0; i < 371; i++) {
    const date = new Date(start); date.setDate(start.getDate() + i);
    const weekday = date.getDay();
    let count = rand() < (weekday === 0 || weekday === 6 ? 0.35 : 0.72) ? 1 + Math.floor(rand() * rand() * 12) : 0;
    if (i >= 210 && i < 228) count = Math.max(count, 2 + Math.floor(rand() * 6)); // one long streak to highlight
    if (date > today) count = 0;
    days.push({ date: date.toISOString().slice(0, 10), count });
  }
  return days;
}
const sampleData = {
  commits: 842, pullRequests: 37, issues: 18, stars: 24, repos: 19, followers: 42,
  languages: [
    { name: "Python", size: 34 }, { name: "PHP", size: 22 }, { name: "JavaScript", size: 16 },
    { name: "Java", size: 12 }, { name: "TypeScript", size: 8 }, { name: "Other", size: 8 },
  ],
  calendarDays: sampleCalendar(),
};
const data = realData
  ? { ...realData, calendarDays: realData.calendar.weeks.flat() }
  : sampleData;

// Normalise the calendar into Sunday-first week columns.
function calendarWeeks(days) {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const first = new Date(sorted[0].date + "T00:00:00Z");
  const padded = [...Array(first.getUTCDay()).fill(null), ...sorted];
  const weeks = [];
  for (let i = 0; i < padded.length; i += 7) weeks.push(padded.slice(i, i + 7));
  return { weeks, sorted };
}
function streakStats(sorted) {
  let longest = { len: 0, start: null, end: null };
  let run = 0, runStart = null;
  for (const day of sorted) {
    if (day.count > 0) { if (!run) runStart = day.date; run++; }
    else run = 0;
    if (run > longest.len) longest = { len: run, start: runStart, end: day.date };
  }
  let current = { len: 0, start: null, end: null };
  let i = sorted.length - 1;
  if (i >= 0 && sorted[i].count === 0) i--; // today may simply not be done yet
  if (i >= 0 && sorted[i].count > 0) {
    current.end = sorted[i].date;
    while (i >= 0 && sorted[i].count > 0) { current.len++; current.start = sorted[i].date; i--; }
  }
  return { longest, current, total: sorted.reduce((s, d) => s + d.count, 0) };
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (iso) => iso ? `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : "-";
const levelOf = (count) => count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : count <= 9 ? 3 : 4;

/* ---------------- photo -> 40x40 squares ---------------- */
async function photoGrid() {
  const size = 40;
  const { data: px, info } = await sharp(path.join(root, config.photo))
    .resize(size, size, { fit: "cover" }).removeAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  const at = (x, y) => { const i = (y * info.width + x) * 3; return [px[i], px[i + 1], px[i + 2]]; };
  // Background = average of the four corners (plain backdrop or photo edges).
  const corners = [at(0, 0), at(size - 1, 0), at(0, size - 1), at(size - 1, size - 1)];
  const bg = [0, 1, 2].map((c) => corners.reduce((s, p) => s + p[c], 0) / 4);
  const cells = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const p = at(x, y);
    const dist = Math.hypot(p[0] - bg[0], p[1] - bg[1], p[2] - bg[2]) / 441; // 0..1 from background
    const darkness = 1 - (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255;
    // Foreground strength: far-from-background and/or dark. Near-background
    // pixels stay empty squares; swapping in a face photo works the same way.
    const strength = clamp(Math.max(dist * 1.6, dist > 0.08 ? darkness : 0), 0, 1);
    cells.push(strength < 0.09 ? 0 : 1 + Math.round(Math.pow(strength, 0.75) * 5)); // 0 empty, 1..6 of 7 shades
  }
  return cells;
}
// 7 accent shades per theme; index 0 is the empty square. Light theme gets
// darker towards the foreground, dark theme gets brighter, so the picture
// reads the same way in both.
const photoShades = (themeName) => {
  const t = THEMES[themeName];
  const [from, to] = themeName === "light" ? [t.squares[1], t.squares[4]] : [t.squares[1], t.squares[4]];
  return [t.squares[0], ...Array.from({ length: 6 }, (_, i) => mix(from, to, i / 5))];
};

/* ---------------- 5x7 pixel font ---------------- */
const PIXEL_FONT = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11100", "10010", "10001", "10001", "10001", "10010", "11100"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "01010", "00100", "00100", "00100", "01010", "10001"],
  Y: ["10001", "01010", "00100", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

/* ---------------- card builders ---------------- */
const photo = await photoGrid();

function headerCard(themeName) {
  const card = new Card("header", 1280, 420, themeName, 14);
  const t = card.theme;
  // Left: photo as a 40x40 grid of rounded squares.
  const shades = photoShades(themeName);
  const cell = 7.4, pitch = 8.7, ox = 42, oy = 36;
  photo.forEach((level, i) => {
    const x = i % 40, y = Math.floor(i / 40);
    card.square(ox + x * pitch, oy + y * pitch, cell,
      level === 0 ? mix(shades[0], t.card, 0.4) : shades[level], { rx: 2, d: (x + y) * 0.011 });
  });
  // Right: name in pixel squares over a random contribution-graph backdrop.
  const name = config.name.toUpperCase().slice(0, 8);
  const cols = 37, rows = 9, npitch = 21, ncell = 17.5, nx = 452, ny = 44;
  const nameCols = name.length * 6 - 1;
  const nameX = Math.floor((cols - nameCols) / 2), nameY = 1;
  const lit = new Set();
  [...name].forEach((ch, li) => {
    (PIXEL_FONT[ch] ?? PIXEL_FONT[" "]).forEach((row, ry) => {
      [...row].forEach((bit, rx) => { if (bit === "1") lit.add(`${nameX + li * 6 + rx},${nameY + ry}`); });
    });
  });
  const rand = rng(hashString(config.username + ":header"));
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const px = nx + x * npitch, py = ny + y * npitch;
    if (lit.has(`${x},${y}`)) {
      card.square(px, py, ncell, t.squares[3], { rx: 4, cls: "namepop", d: 0.8 + x * 0.045 });
    } else {
      const level = rand() < 0.45 ? 0 : 1 + Math.floor(rand() * 2);
      card.square(px, py, ncell, t.squares[level], { rx: 4, cls: "bgpop", d: rand() * 0.6, opacity: 0.45 });
    }
  }
  // Soft light sweeping across the name.
  card.add(`<defs><linearGradient id="sweep" x1="0" x2="1"><stop offset="0" stop-color="${t.squares[4]}" stop-opacity="0"/><stop offset="0.5" stop-color="${t.squares[4]}" stop-opacity="0.85"/><stop offset="1" stop-color="${t.squares[4]}" stop-opacity="0"/></linearGradient>` +
    `<clipPath id="nameclip"><rect x="${nx}" y="${ny}" width="${cols * npitch}" height="${rows * npitch}"/></clipPath></defs>` +
    `<g clip-path="url(#nameclip)"><rect class="sweep" x="${nx}" y="${ny}" width="240" height="${rows * npitch}" fill="url(#sweep)" opacity="0"/></g>`);
  // Role + location underneath.
  const roleLines = wrap(config.role, 25, 780);
  roleLines.forEach((line, i) =>
    card.text(nx + 2, 292 + i * 36, line, { size: 25, weight: 700, cls: "fade", d: 1.3 + i * 0.15 }));
  const locY = 292 + roleLines.length * 36 + 14;
  card.square(nx + 2, locY - 15, 15, t.squares[3], { rx: 4, d: 1.7 });
  card.text(nx + 30, locY, `${config.location}  ·  github.com/${config.username}`,
    { size: 20, fill: t.secondary, cls: "fade", d: 1.7 });
  return card;
}

function aboutCard(themeName) {
  const card = new Card("about", 1280, 330, themeName, 12);
  const t = card.theme;
  card.title("about");
  card.text(1240, 56, "$ git log --graph --oneline", { size: 18, fill: t.secondary, anchor: "end", cls: "fade", d: 0.2 });
  const x = 84, top = 112, rowH = 54;
  const lineLen = rowH * (config.about.length - 1);
  card.add(`<line x1="${x}" y1="${top - 6}" x2="${x}" y2="${top + lineLen}" stroke="${t.squares[2]}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${lineLen + 6}" class="draw" style="--len:${lineLen + 6}"/>`);
  config.about.forEach((entry, i) => {
    const y = top + i * rowH;
    const d = 0.3 + i * 0.4;
    card.square(x - 9, y - 9, 18, i === 0 ? t.squares[3] : t.squares[2], { rx: 5, d });
    card.square(x - 4, y - 4, 8, t.card, { rx: 2, d: d + 0.05 });
    let tx = x + 40;
    if (i === 0) {
      const tag = "(HEAD -> main)";
      const w = textWidth(tag, 19) + 24;
      card.add(`<rect x="${tx}" y="${y - 21}" width="${w}" height="32" rx="8" fill="${t.squares[3]}" class="fade"${delay(d)}/>`);
      card.text(tx + w / 2, y + 1, tag, { size: 19, weight: 700, fill: "#FFFFFF", anchor: "middle", cls: "fade", d });
      tx += w + 18;
    }
    card.text(tx, y + 1, shortHash(entry.message), { size: 20, weight: 700, fill: t.squares[3], cls: "fade", d });
    card.text(tx + textWidth(shortHash(entry.message), 20) + 20, y + 1, entry.message,
      { size: 21, cls: "fade", d: d + 0.08 });
    card.text(1240, y + 1, entry.date, { size: 18, fill: t.secondary, anchor: "end", cls: "fade", d: d + 0.12 });
  });
  return card;
}

function stackCard(themeName) {
  const perRow = 8;
  const rows = Math.ceil(config.stack.length / perRow);
  const card = new Card("stack", 1280, 96 + rows * 132 + 24, themeName, 12);
  const t = card.theme;
  card.title("stack");
  const tileW = (1280 - 80 - (perRow - 1) * 14) / perRow, tileH = 118;
  config.stack.forEach((name, i) => {
    const col = i % perRow, row = Math.floor(i / perRow);
    const x = 40 + col * (tileW + 14), y = 92 + row * (tileH + 14);
    const d = 0.25 + i * 0.09;
    card.add(`<g class="flip"${delay(d)}>`);
    card.add(`<rect x="${x.toFixed(1)}" y="${y}" width="${tileW.toFixed(1)}" height="${tileH}" rx="14" fill="${t.squares[0]}" fill-opacity="0.55" stroke="${t.border}" stroke-width="1.5"/>`);
    icon(card, name, x + tileW / 2, y + 46, 46);
    card.text(x + tileW / 2, y + 98, name, { size: 17, weight: 700, anchor: "middle" });
    card.add(`</g>`);
  });
  return card;
}

function statsCard(themeName) {
  const card = new Card("stats", 630, 370, themeName, 12);
  const t = card.theme;
  card.title("stats");
  if (isSample) card.samplePill();
  const items = [
    ["commits", data.commits], ["pull requests", data.pullRequests], ["issues", data.issues],
    ["stars", data.stars], ["repos", data.repos],
  ];
  const baseline = 292, blockH = 15, blockGap = 4, towerW = 58;
  const slotW = (630 - 80) / items.length;
  items.forEach(([label, value], i) => {
    const cx = 40 + slotW * i + slotW / 2;
    // Log scale so small numbers still build a visible tower.
    const blocks = clamp(Math.round(2 + Math.log10(value + 1) * 2.6), 2, 10);
    for (let b = 0; b < blocks; b++) {
      const level = 1 + Math.round((b / Math.max(1, blocks - 1)) * 3);
      card.square(cx - towerW / 2, baseline - (b + 1) * (blockH + blockGap), towerW, t.squares[level],
        { rx: 4, cls: "drop", d: 0.3 + i * 0.18 + b * 0.09 });
      // square() draws size x size; towers need wide short blocks:
      card.parts[card.parts.length - 1] = card.parts[card.parts.length - 1]
        .replace(`height="${towerW}"`, `height="${blockH}"`);
    }
    const topY = baseline - blocks * (blockH + blockGap);
    card.text(cx, topY - 14, fmt(value), { size: 26, weight: 700, anchor: "middle", cls: "fade", d: 0.5 + i * 0.18 + blocks * 0.09 });
    const labelLines = wrap(label, 16, slotW - 6);
    labelLines.forEach((line, li) =>
      card.text(cx, baseline + 28 + li * 20, line, { size: 16, fill: t.secondary, anchor: "middle", cls: "fade", d: 0.4 + i * 0.18 }));
  });
  card.add(`<line x1="40" y1="${baseline + 2}" x2="590" y2="${baseline + 2}" stroke="${t.border}" stroke-width="2"/>`);
  return card;
}

const LANGUAGE_COLORS = {
  Python: "#3572A5", PHP: "#4F5D95", JavaScript: "#F1E05A", TypeScript: "#3178C6",
  Java: "#B07219", "C++": "#F34B7D", "C#": "#178600", C: "#555555", HTML: "#E34C26",
  CSS: "#663399", Shell: "#89E051", Blade: "#F7523F", Other: "#A98F8B",
};
function languagePercents() {
  const total = data.languages.reduce((s, l) => s + l.size, 0) || 1;
  const top = data.languages.slice(0, 5).map((l) => ({ name: l.name, pct: (l.size / total) * 100 }));
  const rest = data.languages.slice(5).reduce((s, l) => s + l.size, 0);
  if (rest > 0) top.push({ name: "Other", pct: (rest / total) * 100 });
  top.forEach((l) => { l.cells = Math.round(l.pct); });
  let diff = 100 - top.reduce((s, l) => s + l.cells, 0);
  for (let i = 0; diff !== 0; i = (i + 1) % top.length) {
    if (diff > 0) { top[i].cells++; diff--; }
    else if (top[i].cells > 0) { top[i].cells--; diff++; }
  }
  return top;
}
function languagesCard(themeName) {
  const card = new Card("languages", 630, 370, themeName, 12);
  const t = card.theme;
  card.title("languages");
  if (isSample) card.samplePill();
  const langs = languagePercents();
  const cell = 21, pitch = 24.5, ox = 44, oy = 92;
  let index = 0;
  for (const lang of langs) {
    const color = LANGUAGE_COLORS[lang.name] ?? t.squares[2];
    for (let c = 0; c < lang.cells; c++, index++) {
      const x = ox + (index % 10) * pitch, y = oy + Math.floor(index / 10) * pitch;
      card.square(x, y, cell, color, { rx: 4, d: 0.25 + index * 0.013 });
    }
  }
  langs.forEach((lang, i) => {
    const y = 118 + i * 40, d = 0.4 + i * 0.15;
    card.square(340, y - 15, 17, LANGUAGE_COLORS[lang.name] ?? t.squares[2], { rx: 4, d });
    card.text(370, y, lang.name, { size: 19, cls: "fade", d });
    card.text(590, y, `${lang.cells}%`, { size: 19, weight: 700, anchor: "end", cls: "fade", d });
  });
  card.text(44, 356, "each square = 1%", { size: 15, fill: t.secondary, cls: "fade", d: 1.2 });
  return card;
}

function streakCard(themeName) {
  const card = new Card("streak", 1280, 380, themeName, 14);
  const t = card.theme;
  card.title("contributions");
  if (isSample) card.samplePill();
  const { weeks, sorted } = calendarWeeks(data.calendarDays);
  const stats = streakStats(sorted);
  const cell = 14.5, pitch = 17.6, ox = 44, oy = 118;
  // Month labels above the first week of each month.
  let lastMonth = -1;
  weeks.forEach((week, wi) => {
    const firstDay = week.find(Boolean);
    if (!firstDay) return;
    const month = Number(firstDay.date.slice(5, 7)) - 1;
    if (month !== lastMonth && Number(firstDay.date.slice(8, 10)) <= 7) {
      card.text(ox + wi * pitch, oy - 14, MONTHS[month], { size: 14, fill: t.secondary, cls: "fade", d: 0.3 });
      lastMonth = month;
    }
  });
  const posByDate = new Map();
  weeks.forEach((week, wi) => week.forEach((day, di) => {
    if (!day) return;
    const x = ox + wi * pitch, y = oy + di * pitch;
    posByDate.set(day.date, [x, y]);
    card.square(x, y, cell, t.squares[levelOf(day.count)], { rx: 3.5, d: 0.2 + wi * 0.018 + di * 0.008 });
  }));
  // Longest streak lights up one day at a time on top of the graph.
  if (stats.longest.start) {
    const startIdx = sorted.findIndex((d) => d.date === stats.longest.start);
    for (let i = 0; i < stats.longest.len; i++) {
      const day = sorted[startIdx + i];
      const [x, y] = posByDate.get(day.date);
      card.square(x - 1.5, y - 1.5, cell + 3, t.squares[4],
        { rx: 4.5, cls: "hl", d: 1.7 + i * 0.1, stroke: themeName === "light" ? "#FFFFFF" : "#140A0B" });
    }
  }
  // Legend under the graph.
  const legendY = oy + 7 * pitch + 34;
  card.text(ox, legendY, "Less", { size: 14, fill: t.secondary, cls: "fade", d: 1 });
  t.squares.forEach((fill, i) => card.square(ox + 52 + i * 21, legendY - 13, 15, fill, { rx: 3.5, d: 1 + i * 0.06 }));
  card.text(ox + 52 + 5 * 21 + 8, legendY, "More", { size: 14, fill: t.secondary, cls: "fade", d: 1.3 });
  card.text(ox + 260, legendY, "highlighted: longest streak", { size: 14, fill: t.secondary, cls: "fade", d: 1.4 });
  // Side panel: totals and streaks with dates.
  const panelX = 1010;
  const rows = [
    [fmt(stats.total), "total contributions", `${fmtDate(sorted[0].date)} - ${fmtDate(sorted[sorted.length - 1].date)}`],
    [`${stats.current.len} day${stats.current.len === 1 ? "" : "s"}`, "current streak", stats.current.start ? `${fmtDate(stats.current.start)} - ${fmtDate(stats.current.end)}` : "-"],
    [`${stats.longest.len} day${stats.longest.len === 1 ? "" : "s"}`, "longest streak", stats.longest.start ? `${fmtDate(stats.longest.start)} - ${fmtDate(stats.longest.end)}` : "-"],
  ];
  rows.forEach(([value, label, dates], i) => {
    const y = 128 + i * 86, d = 0.6 + i * 0.25;
    card.square(panelX, y - 24, 16, t.squares[3], { rx: 4, d });
    card.text(panelX + 28, y, value, { size: 30, weight: 700, cls: "fade", d });
    card.text(panelX + 28, y + 28, label, { size: 16, fill: t.secondary, cls: "fade", d: d + 0.08 });
    card.text(panelX + 28, y + 52, dates, { size: 13.5, fill: t.secondary, cls: "fade", d: d + 0.14 });
  });
  return card;
}

function projectsHeadingCard(themeName) {
  const card = new Card("projects-heading", 1280, 104, themeName, 12);
  const t = card.theme;
  card.title("projects", 40, 64);
  const rand = rng(hashString(config.username + ":projects"));
  for (let i = 0; i < 42; i++) {
    const level = rand() < 0.4 ? 0 : 1 + Math.floor(rand() * 4);
    card.square(300 + i * 22, 44, 16, t.squares[level], { rx: 4, d: 0.2 + i * 0.03, opacity: level === 0 ? 0.6 : 1 });
  }
  return card;
}

function projectCard(themeName, project, index) {
  const card = new Card(`project-${index + 1}`, 630, 236, themeName, 12);
  const t = card.theme;
  const d = 0.2 + index * 0.1;
  card.square(40, 38, 16, t.squares[3], { rx: 4, d });
  card.text(70, 54, project.name, { size: 25, weight: 700, cls: "fade", d });
  wrap(project.description, 18, 550).slice(0, 3).forEach((line, i) =>
    card.text(40, 98 + i * 27, line, { size: 18, fill: t.secondary, cls: "fade", d: d + 0.1 + i * 0.08 }));
  // Language dot (a square, naturally) + tag pills along the bottom.
  const baseY = 196;
  card.square(40, baseY - 14, 15, LANGUAGE_COLORS[project.language] ?? t.squares[2], { rx: 4, d: d + 0.3 });
  card.text(65, baseY, project.language, { size: 17, cls: "fade", d: d + 0.3 });
  let tx = 65 + textWidth(project.language, 17) + 26;
  for (const tag of project.tags) {
    const w = textWidth(tag, 15) + 24;
    if (tx + w > 592) break;
    card.add(`<rect x="${tx.toFixed(1)}" y="${baseY - 22}" width="${w.toFixed(1)}" height="30" rx="15" fill="${t.squares[0]}" stroke="${t.border}" class="fade"${delay(d + 0.35)}/>`);
    card.text(tx + w / 2, baseY - 2, tag, { size: 15, fill: t.secondary, anchor: "middle", cls: "fade", d: d + 0.35 });
    tx += w + 10;
  }
  return card;
}

function linkCard(themeName, link, index) {
  const card = new Card(`link-${index + 1}`, 300, 100, themeName, 11);
  const t = card.theme;
  const d = 0.2 + index * 0.12;
  card.add(`<g class="flip"${delay(d)}>`);
  icon(card, link.label, 58, 50, 44);
  card.text(98, 59, link.label, { size: 23, weight: 700 });
  card.add(`</g>`);
  // Row of mini squares under the label.
  for (let i = 0; i < 5; i++)
    card.square(99 + i * 17, 70, 11, t.squares[Math.min(4, i)], { rx: 3, d: d + 0.2 + i * 0.06 });
  return card;
}

function footerCard(themeName) {
  const card = new Card("footer", 1280, 176, themeName, 10);
  const t = card.theme;
  card.text(40, 58, `$ git push origin main`, { size: 23, weight: 700, cls: "fade", d: 0.15 });
  const blocks = 44, bw = (1200 - (blocks - 1) * 6) / blocks;
  for (let i = 0; i < blocks; i++) {
    const level = 1 + Math.round((i / (blocks - 1)) * 3);
    card.add(`<rect x="${(40 + i * (bw + 6)).toFixed(1)}" y="82" width="${bw.toFixed(1)}" height="22" rx="5" fill="${t.squares[level]}" class="pop"${delay(0.4 + i * 0.045)}/>`);
  }
  card.square(40, 126, 16, t.squares[3], { rx: 4, cls: "late", d: 0 });
  card.text(68, 140, "Everything up-to-date.", { size: 21, fill: t.secondary, cls: "late", d: 0 });
  card.text(1240, 140, `@${config.username}`, { size: 18, fill: t.secondary, anchor: "end", cls: "late", d: 0 });
  return card;
}

/* ---------------- assemble ---------------- */
const builders = [
  () => headerCard, () => aboutCard, () => stackCard, () => statsCard, () => languagesCard,
  () => streakCard, () => projectsHeadingCard,
  ...config.projects.map((p, i) => () => (theme) => projectCard(theme, p, i)),
  ...config.links.map((l, i) => () => (theme) => linkCard(theme, l, i)),
  () => footerCard,
];

await mkdir(path.join(root, "profile/cards"), { recursive: true });
const cardNames = [];
for (const build of builders) {
  for (const themeName of ["light", "dark"]) {
    const card = build()(themeName);
    if (themeName === "light") cardNames.push(card.name);
    await writeFile(path.join(root, `profile/cards/${card.name}-${themeName}.svg`), await card.svg());
  }
}
console.log(`Rendered ${cardNames.length} cards x2 themes (${isSample ? "sample data, labelled" : "live GitHub data"}): ${cardNames.join(", ")}`);

/* ---------------- README.md ---------------- */
const picture = (name, alt, width) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg">` +
  `<img alt="${esc(alt)}" src="profile/cards/${name}-light.svg" width="${width}"></picture>`;
const linked = (url, inner) => `<a href="${esc(url)}">${inner}</a>`;

const projectPairs = [];
for (let i = 0; i < config.projects.length; i += 2) {
  projectPairs.push(config.projects.slice(i, i + 2)
    .map((p, j) => linked(p.url, picture(`project-${i + j + 1}`, `${p.name} - ${p.description}`, "49%")))
    .join("\n"));
}
const readme = [
  picture("header", `${config.name} - ${config.role}, ${config.location}`, "100%"),
  picture("about", `About ${config.name}: ` + config.about.map((a) => `${a.message} (${a.date})`).join("; "), "100%"),
  picture("stack", `Tech stack: ${config.stack.join(", ")}`, "100%"),
  picture("stats", `GitHub stats for ${config.username}: commits, pull requests, issues, stars and repos`, "49%") + "\n" +
    picture("languages", `Most used languages for ${config.username}`, "49%"),
  picture("streak", `Contribution graph and streaks for ${config.username}`, "100%"),
  picture("projects-heading", "Projects", "100%"),
  ...projectPairs,
  config.links.map((l, i) => linked(l.url, picture(`link-${i + 1}`, l.label, "23%"))).join("\n"),
  picture("footer", "git push origin main - Everything up-to-date.", "100%"),
].join("\n\n") + "\n";
await writeFile(path.join(root, "README.md"), readme);

/* ---------------- preview.html ---------------- */
const previewSection = (themeName, bg, fg) => {
  const img = (name, width, url = null) => {
    const tag = `<img src="profile/cards/${name}-${themeName}.svg" style="width:${width}" alt="${name} (${themeName})">`;
    return url ? `<a href="${esc(url)}">${tag}</a>` : tag;
  };
  const rows = [
    img("header", "100%"), img("about", "100%"), img("stack", "100%"),
    `<div class="pair">${img("stats", "49%")}${img("languages", "49%")}</div>`,
    img("streak", "100%"), img("projects-heading", "100%"),
  ];
  for (let i = 0; i < config.projects.length; i += 2) {
    rows.push(`<div class="pair">${config.projects.slice(i, i + 2)
      .map((p, j) => img(`project-${i + j + 1}`, "49%", p.url)).join("")}</div>`);
  }
  rows.push(`<div class="pair">${config.links.map((l, i) => img(`link-${i + 1}`, "23%", l.url)).join("")}</div>`);
  rows.push(img("footer", "100%"));
  return `<section style="background:${bg};color:${fg}"><h2>${themeName}</h2><div class="readme">${rows.join("\n")}</div></section>`;
};
const preview = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Profile cards preview</title>
<style>
  body{margin:0;font-family:ui-monospace,monospace}
  section{padding:32px 16px 48px}
  h2{max-width:896px;margin:0 auto 16px;font-size:15px;text-transform:uppercase;letter-spacing:.2em;opacity:.6}
  .readme{max-width:896px;margin:0 auto;display:flex;flex-direction:column;gap:14px}
  .readme img{display:block;height:auto}
  .pair{display:flex;justify-content:space-between;align-items:flex-start}
  .pair a{display:contents}
</style></head><body>
${previewSection("light", "#ffffff", "#1f2328")}
${previewSection("dark", "#0d1117", "#e6edf3")}
</body></html>\n`;
await writeFile(path.join(root, "preview.html"), preview);
console.log("Wrote README.md and preview.html");
