#!/usr/bin/env node
// Builds README.md and the halftone SVGs in ./profile from profile.config.json.
// Live data comes from the GitHub API (token: GITHUB_TOKEN env, else `gh auth token`).
// DEMO=1 uses made-up data so you can preview without a token.
// STATIC=1 turns off animations. No dependencies; Node 20+.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "profile");
const cfg = JSON.parse(readFileSync(join(ROOT, "profile.config.json"), "utf8"));
const DEMO = process.env.DEMO === "1";
const STATIC = process.env.STATIC === "1";
const TODAY = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
const DAY = 864e5;
const addDays = (d, n) => new Date(d.getTime() + n * DAY);
const key = (d) => d.toISOString().slice(0, 10);
const fmt = (d, o) => d.toLocaleDateString("en-US", { timeZone: "UTC", ...o });
const short = (d) => fmt(d, { month: "short", day: "numeric" }) + (d.getUTCFullYear() !== TODAY.getUTCFullYear() ? ` '${String(d.getUTCFullYear()).slice(2)}` : "");

function rng(seed) {
  let s = parseInt(createHash("md5").update(String(seed)).digest("hex").slice(0, 8), 16) || 1;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

// ---------------- data ----------------
const token = process.env.GITHUB_TOKEN || (() => { try { return execSync("gh auth token", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } })();
const headers = { Accept: "application/vnd.github+json", "User-Agent": "profile-kit", ...(token && { Authorization: `Bearer ${token}` }) };

async function rest(path) {
  const r = await fetch(`https://api.github.com/${path}`, { headers });
  if (!r.ok) throw new Error(`GET ${path}: ${r.status}`);
  return { body: await r.json(), link: r.headers.get("link") || "" };
}
async function gql(query, variables) {
  const r = await fetch("https://api.github.com/graphql", { method: "POST", headers, body: JSON.stringify({ query, variables }) });
  const j = await r.json();
  if (j.errors || !j.data) throw new Error(JSON.stringify(j.errors || j));
  return j.data;
}

async function liveContributions() {
  const q = `query($u:String!,$f:DateTime!,$t:DateTime!){user(login:$u){contributionsCollection(from:$f,to:$t){contributionCalendar{weeks{contributionDays{date contributionCount}}}}}}`;
  const m = new Map();
  for (let f = new Date(cfg.since + "T00:00:00Z"); f <= TODAY; f = addDays(f, 365)) {
    const t = addDays(f, 364) > TODAY ? addDays(TODAY, 1) : addDays(f, 364);
    const d = await gql(q, { u: cfg.user, f: f.toISOString(), t: t.toISOString() });
    for (const w of d.user.contributionsCollection.contributionCalendar.weeks) for (const c of w.contributionDays) m.set(c.date, c.contributionCount);
  }
  return m;
}
async function liveRepos() {
  const q = `query($u:String!,$c:String){user(login:$u){repositories(first:100,after:$c,ownerAffiliations:OWNER,isFork:false){pageInfo{hasNextPage endCursor}nodes{stargazerCount languages(first:10,orderBy:{field:SIZE,direction:DESC}){edges{size node{name color}}}}}}}`;
  let after = null, nodes = [];
  do {
    const d = await gql(q, { u: cfg.user, c: after });
    nodes = nodes.concat(d.user.repositories.nodes);
    after = d.user.repositories.pageInfo.hasNextPage ? d.user.repositories.pageInfo.endCursor : null;
  } while (after);
  return nodes;
}
async function livePinned(n) {
  const q = `query($u:String!,$n:Int!){user(login:$u){pinnedItems(first:$n,types:REPOSITORY){nodes{... on Repository{nameWithOwner description primaryLanguage{name}}}}}}`;
  const d = await gql(q, { u: cfg.user, n });
  return d.user.pinnedItems.nodes.map((r) => ({ repo: r.nameWithOwner, description: r.description || "", language: r.primaryLanguage?.name || "" }));
}
async function liveRepo(full) {
  const { body: meta } = await rest(`repos/${full}`);
  const dates = [];
  for (let p = 1; p <= 10; p++) {
    const { body, link } = await rest(`repos/${full}/commits?per_page=100&page=${p}`);
    for (const c of body) dates.push((c.commit.author?.date || c.commit.committer.date).slice(0, 10));
    if (!link.includes('rel="next"')) break;
  }
  return { name: meta.name, owner: meta.owner.login, stars: meta.stargazers_count, pushed: new Date(meta.pushed_at), dates };
}

function demoContributions() {
  if (process.env.DEMO_DAYS) return new Map(Object.entries(JSON.parse(readFileSync(process.env.DEMO_DAYS, "utf8"))));
  const r = rng("contrib"), m = new Map();
  let mood = 0.5;
  for (let d = new Date(cfg.since + "T00:00:00Z"); d <= TODAY; d = addDays(d, 1)) {
    mood = Math.min(1, Math.max(0, mood + (r() - 0.5) * 0.22 + (r() < 0.01 ? 0.5 : 0) - (r() < 0.01 ? 0.5 : 0)));
    const wk = [0, 6].includes(d.getUTCDay()) ? 0.5 : 1;
    m.set(key(d), r() < mood * mood ? Math.round(r() * 18 * mood * mood * wk + 1) : 0);
  }
  return m;
}
function demoRepos() {
  const langs = [["TypeScript", "#3178c6", 9e5], ["Python", "#3572A5", 6e5], ["C++", "#f34b7d", 4e5], ["Go", "#00ADD8", 2e5], ["Shell", "#89e051", 5e4], ["CSS", "#563d7c", 8e4]];
  return [{ stargazerCount: 212, languages: { edges: langs.map(([name, color, size]) => ({ size, node: { name, color } })) } }];
}
function demoRepo(full, i) {
  const r = rng(full), dates = [];
  const start = addDays(TODAY, -(60 + i * 45)), len = 40 + i * 30;
  for (let k = 0; k < len; k++) {
    const burst = Math.sin(k / (5 + i)) * 0.5 + 0.5;
    const n = Math.round(r() * 6 * burst * burst);
    for (let j = 0; j < n; j++) dates.push(key(addDays(start, k)));
  }
  return { name: full.split("/")[1], owner: full.split("/")[0], stars: Math.round(r() * 80), pushed: addDays(start, len), dates };
}

function streaks(days) {
  const keys = [...days.keys()].sort();
  let longest = 0, run = 0;
  for (const k of keys) { run = days.get(k) > 0 ? run + 1 : 0; longest = Math.max(longest, run); }
  let current = 0, i = keys.length - 1;
  if (i >= 0 && days.get(keys[i]) === 0) i--; // today not counted yet is fine
  for (; i >= 0 && days.get(keys[i]) > 0; i--) current++;
  return { longest, current };
}

// ---------------- drawing ----------------
const THEMES = {
  dark: { bg: "#0d1117", panel: "#161b22", line: "#30363d", text: "#e6edf3", muted: "#8b949e", ink: "#c9d1d9", faint: "#30363d" },
  light: { bg: "#ffffff", panel: "#f6f8fa", line: "#d0d7de", text: "#1f2328", muted: "#656d76", ink: "#24292f", faint: "#d0d7de" },
};
const SANS = `-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif`;
const MONO = `ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace`;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const CSS = `<style>
.sans{font-family:${SANS}}.mono{font-family:${MONO}}
.up{animation:up .8s cubic-bezier(.2,.8,.2,1) both}
@keyframes up{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.fade{animation:fade .7s ease-out both}
@keyframes fade{from{opacity:0}to{opacity:1}}
.grow{animation:grow 1s cubic-bezier(.2,.8,.2,1) both}
@keyframes grow{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}
.blink{animation:blink 1.1s steps(1) infinite}
@keyframes blink{50%{opacity:0}}
.pulse{animation:pulse 2.2s ease-in-out infinite}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.3}}
.wave{animation:wave 3.2s ease-in-out infinite}
@keyframes wave{0%,100%{opacity:1}50%{opacity:.4}}
.twinkle{animation:twinkle 2.4s ease-in-out infinite alternate}
@keyframes twinkle{from{opacity:.9}to{opacity:.1}}
.swish{animation:swish 2.6s ease-in-out infinite alternate;transform-box:view-box}
@keyframes swish{from{transform:rotate(-7deg)}to{transform:rotate(9deg)}}
.wink{animation:wink 5s steps(1) infinite}
@keyframes wink{0%,92%,100%{opacity:1}94%,97%{opacity:0}}
@media (prefers-reduced-motion:reduce){.up,.fade,.grow,.blink,.pulse,.swish,.wink,.wave,.twinkle{animation:none}}
</style>`;
const open = (w, h, label) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">${CSS}`;
const frame = (w, h, t) => `<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="10" fill="${t.bg}" stroke="${t.line}"/>`;

// Halftone field: a grid of circles whose radius tracks value(c,r) in 0..1.
// Radii are snapped to a few sizes so each size per column band is one <path>.
function halftone(x0, y0, cols, rows, cell, value, fill, { band = 12, delay = 0, step = 0.03, accent } = {}) {
  const LEVELS = 6, maxR = cell * 0.48;
  const bands = Array.from({ length: Math.ceil(cols / band) }, () => Array.from({ length: LEVELS }, () => []));
  const hot = [];
  const dot = (cx, cy, r) => `M${(cx - r).toFixed(1)} ${cy.toFixed(1)}a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(2 * r).toFixed(2)} 0a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(-2 * r).toFixed(2)} 0`;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const v = value(c, r);
      const cx = x0 + c * cell + cell / 2, cy = y0 + r * cell + cell / 2;
      if (v === "hot") { hot.push(dot(cx, cy, maxR * 0.9)); continue; }
      if (!(v > 0.04)) continue;
      const lvl = Math.min(LEVELS - 1, Math.floor(v * LEVELS));
      bands[Math.floor(c / band)][lvl].push(dot(cx, cy, maxR * Math.sqrt((lvl + 1) / LEVELS)));
    }
  const body = bands.map((lv, b) => {
    const inner = lv.map((p) => (p.length ? `<path d="${p.join("")}"/>` : "")).join("");
    const phase = ((bands.length - b) * 0.11).toFixed(2);
    return inner ? `<g class="fade" fill="${fill}" style="animation-delay:${(delay + b * step).toFixed(2)}s"><g class="wave" style="animation-delay:-${phase}s">${inner}</g></g>` : "";
  }).join("");
  return body + (hot.length ? `<path class="pulse" fill="${accent}" d="${hot.join("")}"/>` : "");
}

// Bucket a series into n columns (max per bucket, linear when stretched), then blur a little.
function resample(series, n, sigma = 1.2) {
  const L = series.length, out = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    if (L >= n) { const a = Math.floor((i * L) / n), b = Math.max(a + 1, Math.floor(((i + 1) * L) / n)); for (let k = a; k < b; k++) out[i] = Math.max(out[i], series[k]); }
    else { const p = (i / Math.max(1, n - 1)) * (L - 1), a = Math.floor(p), f = p - a; out[i] = (series[a] || 0) * (1 - f) + (series[Math.min(a + 1, L - 1)] || 0) * f; }
  }
  const R = Math.ceil(sigma * 2.5), w = [];
  for (let k = -R; k <= R; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  return out.map((_, i) => { let s = 0, ws = 0; w.forEach((wk, j) => { const x = i + j - R; if (x >= 0 && x < n) { s += out[x] * wk; ws += wk; } }); return s / ws; });
}

function wrap(text, max, lines) {
  const out = [];
  let cur = "";
  for (const w of String(text).split(/\s+/)) { if ((cur + " " + w).trim().length > max) { out.push(cur); cur = w; } else cur = (cur + " " + w).trim(); }
  if (cur) out.push(cur);
  if (out.length > lines) { out.length = lines; out[lines - 1] = out[lines - 1].replace(/\s*\S*$/, "") + " …"; }
  return out;
}

// Approximate rendered width of bold sans text (Arial/Helvetica metrics), for placing things after it.
const BOLD_W = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
const nameWidth = (str, size) => [...str].reduce((a, ch) => a + (BOLD_W[ch.charCodeAt(0) - 32] ?? 600), 0) * size / 1000 - str.length * 1.5 * size / 62;

// ---------------- header ----------------
function header(t, accent, days) {
  const W = 1200, H = 470, cell = 8, cols = W / cell, rows = 26, y0 = 30, ridgeH = rows * cell;
  const keys = [...days.keys()].sort();
  const first = keys.findIndex((k) => days.get(k) > 0);
  const ks = keys.slice(Math.max(0, first)), series = ks.map((k) => days.get(k));
  const weekly = [];
  for (let i = 0; i < series.length; i += 7) weekly.push(series.slice(i, i + 7).reduce((a, b) => a + b, 0));
  const peak = Math.max(...weekly, 1);
  const h = resample(weekly.map((v) => (v ? 0.1 + 0.9 * Math.log1p(v) / Math.log1p(peak) : 0)), cols, 1.4);
  const rnd = rng("hdr" + t.bg), activeToday = series.at(-1) > 0;

  // A little halftone cat sits in the lowest dip of the most recent stretch of the graph.
  let catSvg = "";
  const cat = cfg.cat === false ? null : (() => {
    const CW = 15, CH = 15;
    const lo = Math.floor(cols * 0.55), hi = cols - CW - 2;
    let best = lo;
    for (let c = lo; c <= hi; c++) {
      const m = Math.max(...h.slice(c, c + CW).map((v) => v * (rows - 2)));
      if (m < Math.max(...h.slice(best, best + CW).map((v) => v * (rows - 2)))) best = c;
    }
    const base = Math.ceil(Math.max(...h.slice(best, best + CW).map((v) => v * (rows - 2))));
    const bottomRow = Math.max(CH - 1, rows - 1 - base - 1); // row index of the cat's feet
    const body = (u, v) =>
      ((u - 8.2) / 4.6) ** 2 + ((v - 4.0) / 4.1) ** 2 <= 1 ||   // body
      ((u - 5.2) / 3.1) ** 2 + ((v - 9.4) / 2.8) ** 2 <= 1 ||   // head
      inTri(u, v, [2.4, 10.4], [2.9, 14.0], [5.0, 11.6]) ||      // ear
      inTri(u, v, [5.6, 11.8], [7.7, 14.0], [8.0, 10.4]) ||      // ear
      (u > 3.6 && u < 6.4 && v < 2.2 && v > 0);                  // front paws
    const tail = (u, v) => { for (let k = 0; k <= 1; k += 0.05) { const x = 12.4 + 2.4 * Math.sin(k * 2.2), y = 0.6 + 8 * k; if ((u - x) ** 2 + (v - y) ** 2 < 0.75) return true; } return false; };
    const cover = (fn, c, r) => { let n = 0; for (const dx of [0.2, 0.5, 0.8]) for (const dy of [0.2, 0.5, 0.8]) if (fn(c + dx, CH - 1 - r + (1 - dy))) n++; return n / 9; };
    const map = new Map(), tailMap = new Map();
    for (let r = 0; r < CH; r++) for (let c = 0; c < CW; c++) {
      const gc = best + c, gr = bottomRow - (CH - 1 - r);
      const b = cover(body, c, r), tl = cover(tail, c, r);
      if (b > 0.1) map.set(`${gc},${gr}`, 0.25 + 0.75 * b);
      else if (tl > 0.15) tailMap.set(`${gc},${gr}`, 0.3 + 0.7 * tl);
    }
    const eyes = [[4, 9], [6.6, 9]].map(([u, v]) => [x0cat(best, u), y0 + (bottomRow - v + 0.5) * cell]);
    function x0cat(b, u) { return (b + u) * cell; }
    const tailOrigin = [(best + 12.2) * cell, y0 + (bottomRow + 0.6) * cell];
    // a one-dot gap around the cat so its silhouette reads against the graph
    const halo = new Set();
    for (const k of [...map.keys(), ...tailMap.keys()]) {
      const [x, y] = k.split(",").map(Number);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const n = `${x + dx},${y + dy}`; if (!map.has(n) && !tailMap.has(n)) halo.add(n); }
    }
    const eyeCells = new Set(eyes.map(([x, y]) => `${Math.floor(x / cell)},${Math.floor((y - y0) / cell)}`));
    return { map, tailMap, eyes, tailOrigin, eyeCells, halo, best, CW, bottomRow };
  })();
  function inTri(x, y, a, b, c) {
    const s = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
    const d1 = s([x, y], a, b), d2 = s([x, y], b, c), d3 = s([x, y], c, a);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  }
  if (cat) {
    const tailDots = halftone(0, y0, cols, rows, cell, (c, r) => cat.tailMap.get(`${c},${r}`) || 0, t.ink, { band: 200, delay: 1.2 });
    catSvg = `<g class="swish" style="transform-origin:${cat.tailOrigin[0]}px ${cat.tailOrigin[1]}px">${tailDots}</g>` +
      `<g class="wink" fill="${accent}">${cat.eyes.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${cell * 0.42}"/>`).join("")}</g>`;
  }

  const stars = [];
  const field = halftone(0, y0, cols, rows, cell, (c, r) => {
    if (cat) {
      const cv = cat.map.get(`${c},${r}`);
      if (cv) return cat.eyeCells.has(`${c},${r}`) ? 0 : cv;
      if (cat.tailMap.has(`${c},${r}`) || cat.halo.has(`${c},${r}`)) return 0;
      // nothing drawn above the cat's feet inside its footprint
      if (c >= cat.best - 1 && c <= cat.best + cat.CW && r <= cat.bottomRow + 1) return 0;
    }
    const fromBottom = rows - 1 - r, top = h[c] * (rows - 2);
    if (activeToday && c >= cols - 2 && fromBottom <= top + 1 && fromBottom >= top - 2) return "hot";
    if (fromBottom > top) { if (rnd() < 0.014) stars.push([c, r]); return 0; }
    // dense at the ridge, fading toward the floor: classic halftone gradient
    const depth = (top - fromBottom) / Math.max(top, 1);
    return Math.max(0.06, Math.pow(1 - depth, 1.6)) * (0.85 + rnd() * 0.3);
  }, t.ink, { band: 10, step: 0.02, accent });

  const starSvg = stars.map(([c, r], i) => `<circle class="twinkle" cx="${c * cell + cell / 2}" cy="${y0 + r * cell + cell / 2}" r="${(cell * 0.22).toFixed(1)}" fill="${t.ink}" style="animation-delay:-${((i * 0.37) % 2.4).toFixed(2)}s"/>`).join("");
  const start = new Date(ks[0] + "T00:00:00Z");
  let ticks = "";
  for (let y = start.getUTCFullYear() + 1; y <= TODAY.getUTCFullYear(); y++) {
    const x = Math.round(((Date.UTC(y, 0, 1) - start) / DAY / ks.length) * W);
    if (x > 50 && x < W - 50) ticks += `<line x1="${x}" y1="${y0}" x2="${x}" y2="${y0 + ridgeH}" stroke="${t.line}" stroke-dasharray="1 5"/><text class="mono" x="${x + 6}" y="${y0 + 10}" font-size="11" fill="${t.muted}">${y}</text>`;
  }
  const total = series.reduce((a, b) => a + b, 0);
  const ty0 = y0 + ridgeH + 30;
  let gifSvg = "";
  if (cfg.nameGif) {
    try {
      const b64 = readFileSync(join(ROOT, cfg.nameGif)).toString("base64");
      const gx = Math.round(38 + nameWidth(cfg.name, 62) + 20), gh = 72, gw = 96, gy = ty0 + 102 - gh + 8;
      gifSvg = `<defs><clipPath id="gifclip"><rect x="${gx}" y="${gy}" width="${gw}" height="${gh}" rx="12"/></clipPath></defs>` +
        `<g class="up" style="animation-delay:.45s"><image href="data:image/gif;base64,${b64}" x="${gx}" y="${gy}" width="${gw}" height="${gh}" preserveAspectRatio="xMidYMid slice" clip-path="url(#gifclip)"/>` +
        `<rect x="${gx + 0.5}" y="${gy + 0.5}" width="${gw - 1}" height="${gh - 1}" rx="12" fill="none" stroke="${t.line}"/></g>`;
    } catch (e) { console.warn("! couldn't read nameGif:", e.message); }
  }
  const ty = ty0, statusW = Math.round(cfg.status.length * 7.4 + 38);
  const tag = esc(cfg.tagline);
  return open(W, H, `${cfg.name} (@${cfg.user}). ${cfg.headline} ${cfg.tagline}`) + frame(W, H, t) +
    field + catSvg + starSvg + gifSvg + ticks +
    `<text class="mono fade" x="20" y="${ty - 8}" font-size="12" fill="${t.muted}" style="animation-delay:.6s">${total.toLocaleString("en-US")} contributions since ${fmt(start, { month: "short", year: "numeric" })}</text>` +
    `<text class="mono fade" x="${W - 20}" y="${ty - 8}" font-size="12" fill="${activeToday ? accent : t.muted}" text-anchor="end" style="animation-delay:.6s">${activeToday ? "● shipping today" : "weekly activity"}</text>` +
    `<line x1="0" y1="${ty}" x2="${W}" y2="${ty}" stroke="${t.line}"/>` +
    `<g class="up" style="animation-delay:.2s"><text class="mono" x="40" y="${ty + 40}" font-size="15" fill="${accent}">~/${esc(cfg.user)} $ whoami</text>` +
    `<text class="sans" x="38" y="${ty + 102}" font-size="62" font-weight="700" letter-spacing="-1.5" fill="${t.text}"${cfg.nameGif ? ` textLength="${nameWidth(cfg.name, 62).toFixed(0)}" lengthAdjust="spacingAndGlyphs"` : ""}>${esc(cfg.name)}</text></g>` +
    `<g transform="translate(${W - 40 - statusW},${ty + 26})"><g class="up" style="animation-delay:.5s"><rect width="${statusW}" height="30" rx="15" fill="${t.panel}" stroke="${t.line}"/>` +
    `<circle class="pulse" cx="17" cy="15" r="4.5" fill="${accent}"/><text class="mono" x="30" y="19.5" font-size="12.5" fill="${t.text}">${esc(cfg.status)}</text></g></g>` +
    `<g class="up" style="animation-delay:.35s"><text class="sans" x="40" y="${ty + 146}" font-size="23" fill="${t.text}">${esc(cfg.headline)}</text>` +
    `<text class="mono" x="40" y="${ty + 182}" font-size="17" fill="${t.muted}">${tag} <tspan class="blink" fill="${accent}">█</tspan></text></g>` +
    `</svg>`;
}

// ---------------- shared card chrome (same look as the project cards) ----------------
// Orange ramp, strongest first. Used for language bars, stack icons and the snake.
const RAMP = {
  dark: ["#ffa657", "#f0883e", "#db6d28", "#bd561d", "#9b4215", "#762d0a"],
  light: ["#953800", "#bc4c00", "#e16f24", "#fb8f44", "#ffa657", "#ffc680"],
};
function cardHead(W, t, accent, title, right) {
  return `<path d="M1 11a10 10 0 0 1 10-10h${W - 22}a10 10 0 0 1 10 10v45H1z" fill="${t.panel}"/><line x1="0" y1="56" x2="${W}" y2="56" stroke="${t.line}"/>` +
    `<circle cx="22" cy="28" r="5" fill="${accent}"/><text class="mono" x="36" y="34" font-size="19" font-weight="600" fill="${t.text}">${esc(title)}</text>` +
    (right ? `<text class="mono" x="${W - 20}" y="34" font-size="14" fill="${t.muted}" text-anchor="end">${esc(right)}</text>` : "");
}

// ---------------- stats + languages ----------------
function stats(t, accent, days, repos, ramp) {
  const W = 1200;
  const total = [...days.values()].reduce((a, b) => a + b, 0);
  const { current, longest } = streaks(days);
  const stars = repos.reduce((a, r) => a + r.stargazerCount, 0);
  const langs = new Map();
  for (const r of repos) for (const e of r.languages.edges) langs.set(e.node.name, (langs.get(e.node.name) || 0) + e.size);
  const top = [...langs.entries()].sort((a, b) => b[1] - a[1]).slice(0, cfg.topLanguages || 6);
  const sum = top.reduce((a, [, v]) => a + v, 0) || 1;
  const first = [...days.keys()].sort().find((k) => days.get(k) > 0);

  const cells = [["contributions", total.toLocaleString("en-US")], ["current streak", `${current}d`], ["longest streak", `${longest}d`], ["stars earned", stars.toLocaleString("en-US")]];
  const cw = W / cells.length, NY = 56;
  let out = cells.map(([label, val], i) => `${i ? `<line x1="${i * cw}" y1="${NY}" x2="${i * cw}" y2="${NY + 96}" stroke="${t.line}"/>` : ""}<g class="up" style="animation-delay:${(0.9 + i * 0.1).toFixed(2)}s">` +
    `<text class="sans" x="${i * cw + 24}" y="${NY + 54}" font-size="34" font-weight="700" fill="${accent}">${val}</text>` +
    `<text class="mono" x="${i * cw + 24}" y="${NY + 78}" font-size="13" fill="${t.muted}">${label}</text></g>`).join("");
  out += `<line x1="0" y1="${NY + 96}" x2="${W}" y2="${NY + 96}" stroke="${t.line}"/>`;

  // languages as halftone bars, one row each, in the orange ramp
  const LY = NY + 96, cell = 7, x0 = 190, maxCols = Math.floor((W - x0 - 90) / cell), RH = 40;
  out += `<text class="mono" x="20" y="${LY + 30}" font-size="13" fill="${t.muted}">top languages · by bytes across your repos</text>`;
  top.forEach(([name, v], i) => {
    const y = LY + 48 + i * RH, pct = v / sum, len = Math.max(2, Math.round(pct * maxCols / (top[0][1] / sum)));
    const fill = ramp[Math.min(i, ramp.length - 1)];
    out += `<text class="mono" x="20" y="${y + 18}" font-size="15" fill="${t.text}">${esc(name)}</text>` +
      halftone(x0, y + 2, len, 3, cell, (c, r) => (c === len - 1 && r !== 1 ? 0.45 : 0.55 + 0.45 * (1 - c / len)), fill, { band: 8, delay: 1.2 + i * 0.08, step: 0.02 }) +
      `<text class="mono fade" x="${W - 20}" y="${y + 18}" font-size="15" fill="${fill}" text-anchor="end" style="animation-delay:${(1.5 + i * 0.08).toFixed(2)}s">${(pct * 100).toFixed(1)}%</text>`;
  });
  const H = LY + 48 + top.length * RH + 12;
  return open(W, H, `Stats: ${total} contributions, current streak ${current} days, longest ${longest} days, ${stars} stars. Top languages: ${top.map(([n]) => n).join(", ")}`) + frame(W, H, t) +
    cardHead(W, t, accent, "stats", first ? `since ${fmt(new Date(first + "T00:00:00Z"), { month: "short", year: "numeric" })}` : "") + out + `</svg>`;
}

// ---------------- project card ----------------
function card(t, accent, c, d, delay) {
  const W = 600, H = 440, cell = 7, cols = Math.floor((W - 24) / cell), rows = 22, x0 = 12, y0 = 96;
  const counts = new Map();
  for (const k of d.dates) counts.set(k, (counts.get(k) || 0) + 1);
  const ks = [...counts.keys()].sort();
  const first = ks.length ? new Date(ks[0] + "T00:00:00Z") : addDays(TODAY, -30);
  const last = ks.length ? new Date(ks.at(-1) + "T00:00:00Z") : TODAY;
  const dormant = (TODAY - last) / DAY > 60, end = dormant ? addDays(last, 2) : TODAY;
  const series = [];
  for (let x = first; x <= end; x = addDays(x, 1)) series.push(counts.get(key(x)) || 0);
  const v = resample(series, cols, series.length < cols ? 2.4 : 1.3), vmax = Math.max(...v, 1e-9);
  const h = v.map((y) => Math.sqrt(y / vmax) * (rows - 2));
  const rnd = rng(c.repo + t.bg);
  const field = halftone(x0, y0, cols, rows, cell, (col, r) => {
    const fb = rows - 1 - r, top = h[col];
    if (fb === 0) return 0.35;
    if (fb > top) return 0;
    if (top - fb < 1.2) return "hot";
    return Math.max(0.08, Math.pow(1 - (top - fb) / Math.max(top, 1), 1.4)) * (0.85 + rnd() * 0.3);
  }, t.ink, { band: 8, delay, step: 0.025, accent });
  const title = c.title || d.name, desc = wrap(c.description || "", 48, 2);
  const peak = Math.max(...series, 0);
  const meta = `${d.stars ? `★ ${d.stars} · ` : ""}pushed ${short(d.pushed)}`;
  const chartBottom = y0 + rows * cell;
  return open(W, H, `${title}: ${c.description || ""}`) + frame(W, H, t) +
    `<path d="M1 11a10 10 0 0 1 10-10h${W - 22}a10 10 0 0 1 10 10v45H1z" fill="${t.panel}"/><line x1="0" y1="56" x2="${W}" y2="56" stroke="${t.line}"/>` +
    `<circle cx="22" cy="28" r="5" fill="${accent}"/><text class="mono" x="36" y="34" font-size="19" font-weight="600" fill="${t.text}">${esc(title)}</text>` +
    `<text class="mono" x="${W - 20}" y="34" font-size="14" fill="${t.muted}" text-anchor="end">${esc(d.owner)}</text>` +
    `<text class="mono" x="20" y="83" font-size="13" fill="${t.muted}">commits · ${short(first)} → ${dormant ? short(end) : "now"}</text>` +
    `<text class="mono" x="${W - 20}" y="83" font-size="13" fill="${t.muted}" text-anchor="end">${d.dates.length} total · peak ${peak}/day</text>` +
    field +
    `<line x1="0" y1="${chartBottom + 14}" x2="${W}" y2="${chartBottom + 14}" stroke="${t.line}"/>` +
    `<g class="up" style="animation-delay:${(delay + 0.3).toFixed(2)}s">` +
    desc.map((l, i) => `<text class="sans" x="20" y="${chartBottom + 50 + i * 28}" font-size="20" fill="${t.text}">${esc(l)}</text>`).join("") + `</g>` +
    `<text class="mono" x="20" y="${H - 20}" font-size="14" fill="${t.muted}">${esc(c.language || "")}</text>` +
    `<text class="mono" x="${W - 20}" y="${H - 20}" font-size="14" fill="${t.muted}" text-anchor="end">${esc(meta)}</text></svg>`;
}

// ---------------- snake ----------------
// Wraps the SVG made by Platane/snk (dist/snake-<mode>.svg) in a card that matches the rest.
function snake(t, accent, raw) {
  const W = 1200, HEAD = 57;
  const vb = (raw.match(/viewBox="([^"]+)"/) || [])[1]?.split(/\s+/).map(Number);
  if (!vb) return null;
  const sw = W - 80, sh = Math.round((sw * vb[3]) / vb[2]), H = HEAD + sh + 28;
  const inner = raw.replace(/^[\s\S]*?<svg/, "<svg").replace(/<svg([^>]*)>/, (m, a) => `<svg x="40" y="${HEAD + 14}" width="${sw}" height="${sh}"${a.replace(/\s(width|height|xmlns)="[^"]*"/g, "")}>`);
  return open(W, H, "A snake eating my GitHub contribution graph") + frame(W, H, t) +
    cardHead(W, t, accent, "snake --eat contributions", "last 12 months") + inner + `</svg>`;
}

// ---------------- more / stack / links ----------------
function more(t, accent, ramp) {
  const W = 1200, RH = 58, HEAD = 57, H = HEAD + cfg.more.length * RH;
  const rows = cfg.more.map((r, i) => {
    const y = HEAD + i * RH;
    return `${i ? `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${t.line}"/>` : ""}<g class="up" style="animation-delay:${(1.4 + i * 0.1).toFixed(2)}s">` +
      `<text class="mono" x="20" y="${y + 36}" font-size="17" font-weight="600" fill="${t.text}"><tspan fill="${accent}">›</tspan> ${esc(r.name)}</text>` +
      `<text class="sans" x="230" y="${y + 36}" font-size="17" fill="${t.text}">${esc(wrap(r.description, 70, 1)[0])}</text>` +
      `<text class="mono" x="${W - 170}" y="${y + 36}" font-size="14" fill="${ramp[1]}" text-anchor="end">${esc(r.language || "")}</text>` +
      `<text class="mono" x="${W - 20}" y="${y + 36}" font-size="14" fill="${t.muted}" text-anchor="end">${esc(r.meta || "")}</text></g>`;
  }).join("");
  return open(W, H, "More projects: " + cfg.more.map((r) => r.name).join(", ")) + frame(W, H, t) +
    cardHead(W, t, accent, "more projects", `${cfg.more.length} more`) + rows + `</svg>`;
}

async function icons() {
  const slugs = [...new Set((cfg.stackGroups || []).flatMap((g) => g.items.map((i) => i[1])).filter(Boolean))];
  const out = {};
  if (DEMO && process.env.ICONS !== "1") return out;
  await Promise.all(slugs.map(async (s) => {
    try { const r = await fetch(`https://cdn.jsdelivr.net/npm/simple-icons@13/icons/${s}.svg`); if (r.ok) out[s] = (await r.text()).match(/ d="([^"]+)"/)?.[1]; } catch {}
  }));
  return out;
}
function stack(t, accent, ic, ramp) {
  const W = 1200, X0 = 170, CH = 38, GAP = 10, IC = 17;
  let y = 76, body = "", n = 0;
  cfg.stackGroups.forEach((g, gi) => {
    const tone = ramp[Math.min(gi, ramp.length - 1)];
    if (gi) body += `<line x1="20" y1="${y - 8}" x2="${W - 20}" y2="${y - 8}" stroke="${t.line}" stroke-dasharray="1 5"/>`;
    body += `<circle cx="24" cy="${y + 19}" r="3.5" fill="${tone}"/><text class="mono" x="36" y="${y + 24}" font-size="14" fill="${t.muted}">${esc(g.label)}</text>`;
    let x = X0;
    for (const [name, slug] of g.items) {
      const d = ic[slug], w = Math.round(name.length * 9.6 + 28 + (d ? IC + 10 : 0));
      if (x + w > W - 20) { x = X0; y += CH + GAP; }
      body += `<g transform="translate(${x},${y})"><g class="up" style="animation-delay:${(1.7 + n++ * 0.025).toFixed(2)}s">` +
        `<rect x=".5" y=".5" width="${w - 1}" height="${CH - 1}" rx="5" fill="${tone}" fill-opacity=".1" stroke="${tone}" stroke-opacity=".55"/>` +
        (d ? `<path transform="translate(14,${(CH - IC) / 2}) scale(${IC / 24})" fill="${tone}" d="${d}"/>` : "") +
        `<text class="mono" x="${d ? 14 + IC + 9 : 14}" y="24.5" font-size="15" fill="${t.text}">${esc(name)}</text></g></g>`;
      x += w + GAP;
    }
    y += CH + 22;
  });
  const H = y - 4, count = cfg.stackGroups.reduce((a, g) => a + g.items.length, 0);
  return open(W, H, "Stack: " + cfg.stackGroups.map((g) => `${g.label}: ${g.items.map((i) => i[0]).join(", ")}`).join("; ")) + frame(W, H, t) +
    cardHead(W, t, accent, "stack", `${count} tools`) + body + `</svg>`;
}

function link(t, accent, label, delay) {
  const W = Math.round(label.length * 8.6 + 62), H = 40;
  return open(W, H, label) + `<g class="up" style="animation-delay:${delay.toFixed(2)}s"><rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="5" fill="${t.panel}" stroke="${t.line}"/>` +
    `<circle cx="18" cy="20" r="3.5" fill="${t.muted}"/><text class="mono" x="30" y="25" font-size="14" fill="${t.text}">${esc(label)}</text>` +
    `<path d="M${W - 28} 25l8 -8m-5.5 0h5.5v5.5" fill="none" stroke="${t.muted}" stroke-width="1.5"/></g></svg>`;
}

// ---------------- main ----------------
mkdirSync(OUT, { recursive: true });
const hashes = {};
function emit(name, svg) {
  if (STATIC) svg = svg.replace(/<style>[\s\S]*?<\/style>/, (s) => s.replace(/animation:[^;}]+/g, "animation:none"));
  writeFileSync(join(OUT, name), svg);
  hashes[name] = createHash("sha1").update(svg).digest("hex").slice(0, 10);
}

// "cards": "pinned" uses whatever you've pinned on your profile (descriptions come from the repos).
// Per-repo tweaks can go in "cardOverrides": { "owner/repo": { "title": ..., "description": ..., "language": ... } }.
if (!Array.isArray(cfg.cards)) {
  const n = cfg.pinnedCount || 4;
  cfg.cards = DEMO
    ? Array.from({ length: n }, (_, i) => ({ repo: `${cfg.user}/pinned-repo-${i + 1}`, description: "Pulled from your pinned repos and their GitHub descriptions when the Action runs.", language: ["Python", "TypeScript", "JavaScript", "Java"][i % 4] }))
    : await livePinned(n).catch((e) => { console.warn("! couldn't read pinned repos:", e.message); return []; });
  cfg.cards = cfg.cards.map((c) => ({ ...c, ...(cfg.cardOverrides?.[c.repo] || {}) }));
}

const [ic, days, repos, ...cardData] = await Promise.all([
  icons(),
  DEMO ? demoContributions() : liveContributions(),
  DEMO ? demoRepos() : liveRepos().catch((e) => { console.warn("! repo stats unavailable:", e.message); return []; }),
  ...cfg.cards.map((c, i) => (DEMO ? demoRepo(c.repo, i) : liveRepo(c.repo).catch((e) => {
    console.warn(`! couldn't load ${c.repo} (${e.message}); drawing an empty card. Check the name in profile.config.json.`);
    return { name: c.repo.split("/")[1], owner: c.repo.split("/")[0], stars: 0, pushed: TODAY, dates: [] };
  }))),
]);

for (const [mode, t] of Object.entries(THEMES)) {
  const a = (cfg.accent && cfg.accent[mode]) || "#f0883e";
  emit(`header-${mode}.svg`, header(t, a, days));
  emit(`stats-${mode}.svg`, stats(t, a, days, repos, RAMP[mode]));
  cfg.cards.forEach((c, i) => emit(`card-${i + 1}-${mode}.svg`, card(t, a, c, cardData[i], 0.5 + i * 0.15)));
  if (cfg.more?.length) emit(`more-${mode}.svg`, more(t, a, RAMP[mode]));
  try { const sn = snake(t, a, readFileSync(join(ROOT, "dist", `snake-${mode}.svg`), "utf8")); if (sn) emit(`snake-${mode}.svg`, sn); } catch {}
  if (cfg.stackGroups?.length) emit(`stack-${mode}.svg`, stack(t, a, ic, RAMP[mode]));
  cfg.links.forEach((l, i) => emit(`link-${i + 1}-${mode}.svg`, link(t, a, l.label, 2.2 + i * 0.1)));
}

const pic = (base, alt, attrs) =>
  `<picture><source media="(prefers-color-scheme: light)" srcset="./profile/${base}-light.svg?v=${hashes[`${base}-light.svg`]}"><img src="./profile/${base}-dark.svg?v=${hashes[`${base}-dark.svg`]}" ${attrs} alt="${esc(alt)}"></picture>`;
const cards = cfg.cards.map((c, i) => `<a href="https://github.com/${c.repo}">${pic(`card-${i + 1}`, `${c.title || c.repo.split("/")[1]}: ${c.description}`, 'width="50%"')}</a>`);
const pairs = [];
for (let i = 0; i < cards.length; i += 2) pairs.push(cards.slice(i, i + 2).join(""));

const readme = [
  `<!-- Generated by scripts/build.mjs from profile.config.json. Edit those, not this file. -->`,
  `<p align="center">${pic("header", `${cfg.name} (@${cfg.user}). ${cfg.headline} ${cfg.tagline}`, 'width="100%"')}</p>`,
  ``,
  pic("stats", "GitHub stats and top languages", 'width="100%"'),
  ``,
  hashes["snake-dark.svg"] ? pic("snake", "A snake eating my GitHub contribution graph", 'width="100%"') + "\n" : "",
  pairs.join("\n"),
  ``,
  cfg.more?.length ? `<a href="https://github.com/${cfg.user}?tab=repositories">${pic("more", "More projects: " + cfg.more.map((r) => `${r.name} (${r.description})`).join("; "), 'width="100%"')}</a>\n` : "",
  cfg.stackGroups?.length ? pic("stack", "Tech stack: " + cfg.stackGroups.map((g) => g.items.map((i) => i[0]).join(", ")).join("; "), 'width="100%"') + "\n" : "",
  `<p align="center">${cfg.gif ? `<img src="${cfg.gif}" height="40" alt="${esc(cfg.gifAlt || "")}"> ` : ""}${cfg.links.map((l, i) => `<a href="${l.url}">${pic(`link-${i + 1}`, l.label, 'height="40"')}</a>`).join(" ")}</p>`,
  ``,
].join("\n");
writeFileSync(join(ROOT, "README.md"), readme);
console.log(`${DEMO ? "[demo] " : ""}Wrote README.md and ${Object.keys(hashes).length} SVGs.`);
