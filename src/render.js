// Canvas renderer. The page uses it for PNG export and tools/capture.mjs uses
// it, frame by frame, for the clip. It touches no DOM and no Node API: callers
// hand in a 2D context. All coordinates are in a 1080-unit wide space.
import { TIERS, ZONES, dayKey, lastChange, timeline, totalVotes, votesByCard } from './state.js';
import { hasSample } from './sample.js';
import { THEMES } from './theme.js';

export const WIDTH = 1080;
const EDGE = 44;
const FACE = "Pretendard, 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif";
const HEADER = 176;
const BAND = { S: 232, A: 206, B: 184, C: 164, D: 148 };
const DOCK = 240;
const CARD = { x: 236, w: 188, h: 112, gap: 16, cols: 4 };
const CHIP = { w: 168, h: 56, gap: 16 };
const RETIRED_X = 684;

const font = (ctx, weight, px) => { ctx.font = `${weight} ${px}px ${FACE}`; };
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const mix = (a, b, t) => a + (b - a) * t;

function box(ctx, x, y, w, h, r, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
  ctx.fillStyle = fill;
  ctx.fill();
}

/** Longest prefix of `text` that fits, with an ellipsis if it was cut. */
export function fitText(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  const chars = [...text];
  while (chars.length && ctx.measureText(`${chars.join('').trimEnd()}…`).width > max) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

function write(ctx, text, x, y, { weight = 600, size = 34, color, align = 'left', max = Infinity }) {
  font(ctx, weight, size);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(max === Infinity ? text : fitText(ctx, text, max), x, y);
}

function arrow(ctx, x, y, size, dir, color) {
  const s = dir === 'up' ? -1 : 1;
  ctx.beginPath();
  ctx.moveTo(x, y + (s * size) / 2);
  ctx.lineTo(x - size / 2, y - (s * size) / 2);
  ctx.lineTo(x + size / 2, y - (s * size) / 2);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

/** Rects for bands and cards. `minHeight` stretches the bands to fill. */
export function layoutBoard(state, { minHeight = 0 } = {}) {
  const pad = 18;
  const rowsOf = (n, cols) => Math.max(1, Math.ceil(n / cols));
  const stack = (n, h, gap) => n * h + (n - 1) * gap;
  const heights = {};
  for (const t of TIERS) {
    heights[t] = Math.max(BAND[t], stack(rowsOf(state.order[t].length, CARD.cols), CARD.h, CARD.gap) + 2 * pad);
  }
  const dockHeight = Math.max(DOCK, 110 + pad
    + stack(rowsOf(state.order.review.length, 3), CARD.h, CARD.gap),
  110 + pad + stack(rowsOf(state.order.retired.length, 2), CHIP.h, CHIP.gap));
  const natural = HEADER + TIERS.reduce((s, t) => s + heights[t], 0) + dockHeight;
  const spare = Math.max(0, minHeight - natural) / TIERS.length;

  const rows = {};
  const cards = {};
  let y = HEADER;
  for (const t of TIERS) {
    const h = heights[t] + spare;
    rows[t] = { x: 0, y, w: WIDTH, h };
    const lines = rowsOf(state.order[t].length, CARD.cols);
    const top = y + (h - stack(lines, CARD.h, CARD.gap)) / 2;
    state.order[t].forEach((id, i) => {
      cards[id] = {
        x: CARD.x + (i % CARD.cols) * (CARD.w + CARD.gap),
        y: top + Math.floor(i / CARD.cols) * (CARD.h + CARD.gap),
        w: CARD.w, h: CARD.h,
      };
    });
    y += h;
  }
  rows.review = { x: 0, y, w: RETIRED_X - 24, h: dockHeight };
  rows.retired = { x: RETIRED_X - 24, y, w: WIDTH - RETIRED_X + 24, h: dockHeight };
  state.order.review.forEach((id, i) => {
    cards[id] = {
      x: EDGE + (i % 3) * (CARD.w + CARD.gap), y: y + 92 + Math.floor(i / 3) * (CARD.h + CARD.gap), w: CARD.w, h: CARD.h,
    };
  });
  state.order.retired.forEach((id, i) => {
    cards[id] = {
      x: RETIRED_X + (i % 2) * (CHIP.w + CHIP.gap), y: y + 92 + Math.floor(i / 2) * (CHIP.h + CHIP.gap), w: CHIP.w, h: CHIP.h,
    };
  });
  return { width: WIDTH, height: y + dockHeight, rows, cards };
}

/** Zones in the shape geometry.dropTarget() expects. */
export function layoutZones(state, layout) {
  return ZONES.map((id) => ({
    id, rect: layout.rows[id], cards: state.order[id].map((c) => ({ id: c, rect: layout.cards[c] })),
  }));
}

function drawHeader(ctx, state, c, { heading = state.title, votes = totalVotes(state), votesLabel = '둘씩 비교한 표' } = {}) {
  const sample = hasSample(state);
  const wide = votes === null ? WIDTH - 2 * EDGE : 660;
  write(ctx, heading, EDGE, sample ? 88 : 108, { weight: 800, size: 58, color: c.ink, max: wide });
  if (sample) write(ctx, '예시 데이터 · 실제 평가 아님', EDGE, 138, { size: 34, weight: 500, color: c.muted });
  if (votes !== null) {
    write(ctx, `${votes}표`, WIDTH - EDGE, 88, { weight: 800, size: 58, color: c.ink, align: 'right' });
    write(ctx, votesLabel, WIDTH - EDGE, 138, { size: 34, weight: 500, color: c.muted, align: 'right' });
  }
}

function drawBands(ctx, layout, c) {
  for (const t of TIERS) {
    const r = layout.rows[t];
    ctx.fillStyle = c[t];
    // Half a unit of overlap hides seams at fractional scales.
    ctx.fillRect(0, r.y, WIDTH, r.h + 0.5);
    const size = Math.min(r.h, BAND[t]) * 0.86;
    write(ctx, t, EDGE, r.y + r.h / 2 + size * 0.355, { weight: 900, size, color: c[`letter${t}`] });
  }
}

function drawDock(ctx, state, layout, c) {
  const { review, retired } = layout.rows;
  ctx.fillStyle = c.ground;
  ctx.fillRect(0, review.y, WIDTH, review.h);
  write(ctx, '심사중', EDGE, review.y + 60, { weight: 700, size: 38, color: c.ink });
  write(ctx, '은퇴', RETIRED_X, retired.y + 60, { weight: 700, size: 38, color: c.muted });
  ctx.fillStyle = c.line;
  ctx.fillRect(retired.x - 1, retired.y + 30, 2, retired.h - 60);
  if (!state.order.review.length) {
    write(ctx, '모두 자리를 찾았어요', EDGE, review.y + 150, { size: 36, weight: 500, color: c.muted });
  }
}

function drawCard(ctx, card, rect, c, { change, votes, share, retired, outlined, lifted }) {
  const { x, y, w, h } = rect;
  ctx.save();
  if (lifted) {
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate(-0.035);
    ctx.scale(1.08, 1.08);
    ctx.translate(-(x + w / 2), -(y + h / 2));
    ctx.shadowColor = 'rgba(8,24,17,.45)';
    ctx.shadowBlur = 36;
    ctx.shadowOffsetY = 18;
  }
  box(ctx, x, y, w, h, 12, c.card);
  ctx.shadowColor = 'transparent';
  if (outlined) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = c.line;
    ctx.stroke();
  }
  if (retired) {
    write(ctx, card.name, x + w / 2, y + h / 2 + 12, { size: 34, weight: 500, color: c.muted, align: 'center', max: w - 24 });
    ctx.restore();
    return;
  }
  write(ctx, card.name, x + 16, y + 47, { size: 38, weight: 700, color: c.ink, max: w - 32 });
  let left = x + 16;
  const base = y + 89;
  if (change?.dir === 'up' || change?.dir === 'down') {
    const color = c[change.dir];
    arrow(ctx, left + 11, base - 12, 22, change.dir, color);
    write(ctx, String(change.steps), left + 28, base, { size: 34, weight: 700, color });
    left += 62;
  }
  if (votes) write(ctx, `${votes}표`, x + w - 16, base, { size: 34, weight: 500, color: c.muted, align: 'right', max: x + w - 16 - left });
  else if (!change || change.dir === 'new') write(ctx, '표 없음', x + 16, base, { size: 34, weight: 500, color: c.muted });
  // Support bar: this card's votes against the most-voted card.
  if (share > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 12);
    ctx.clip();
    ctx.fillStyle = c.muted;
    ctx.fillRect(x, y + h - 7, w * clamp01(share), 7);
    ctx.restore();
  }
  ctx.restore();
}

/**
 * Draw the whole board. `rects` overrides card positions (animation), `lifted`
 * names a card held by the pointer; it is drawn last.
 */
export function drawBoard(ctx, state, { theme = 'light', layout = layoutBoard(state), rects = layout.cards, lifted = null, header } = {}) {
  const c = THEMES[theme];
  ctx.fillStyle = c.ground;
  ctx.fillRect(0, 0, WIDTH, layout.height);
  drawHeader(ctx, state, c, header);
  drawBands(ctx, layout, c);
  drawDock(ctx, state, layout, c);
  const votes = votesByCard(state);
  const most = Math.max(1, ...Object.values(votes));
  const retired = new Set(state.order.retired);
  const docked = new Set([...state.order.review, ...state.order.retired]);
  const ids = ZONES.flatMap((z) => state.order[z]).filter((id) => id !== lifted);
  if (lifted) ids.push(lifted);
  for (const id of ids) {
    drawCard(ctx, state.cards[id], rects[id] ?? layout.cards[id], c, {
      change: lastChange(state, id), votes: votes[id] ?? 0, share: (votes[id] ?? 0) / most,
      retired: retired.has(id) && id !== lifted, outlined: docked.has(id), lifted: id === lifted,
    });
  }
}

/** The "which one is better?" sheet, `show` 0..1 slides it up from the bottom. */
export function drawDuel(ctx, { left, right, picked = null, flash = 0, note = '', theme = 'light', bottom, height = DOCK, show = 1 }) {
  const c = THEMES[theme];
  const y = bottom - height * show;
  ctx.fillStyle = c.dock;
  ctx.fillRect(0, y, WIDTH, height + 1);
  write(ctx, '둘 중 뭐가 나아?', EDGE, y + 62, { weight: 800, size: 44, color: c.onDock });
  if (note) write(ctx, note, WIDTH - EDGE, y + 60, { weight: 500, size: 34, color: c.onDock, align: 'right' });
  const w = (WIDTH - 2 * EDGE - 20) / 2;
  [left, right].forEach((card, i) => {
    if (!card) return;
    const x = EDGE + i * (w + 20);
    const chosen = picked === card.id;
    const grow = chosen ? 6 * flash : 0;
    box(ctx, x - grow, y + 92 - grow, w + 2 * grow, 108 + 2 * grow, 16, chosen ? c.pick : c.card);
    ctx.globalAlpha = picked && !chosen ? 0.45 : 1;
    write(ctx, card.name, x + w / 2, y + 163, { weight: 800, size: 48, color: chosen ? c.onPick : c.ink, align: 'center', max: w - 48 });
    ctx.globalAlpha = 1;
  });
}

/** Lines of tier changes per day, on the same bands as the board. */
export function historyModel(state, layout, maxDays = 7) {
  const { days, tracks } = timeline(state);
  const shown = days.slice(-maxDays);
  const skip = days.length - shown.length;
  const first = CARD.x + 20;
  const last = 806;
  const xs = shown.map((_, i) => (shown.length > 1 ? mix(first, last, i / (shown.length - 1)) : last));
  const rank = {};
  ZONES.flatMap((z) => state.order[z]).forEach((id, i) => { rank[id] = i; });
  const ids = Object.keys(state.cards)
    .filter((id) => TIERS.includes(tracks[id].at(-1)))
    .sort((a, b) => rank[a] - rank[b]);
  const lines = ids.map((id) => ({ id, points: [] }));
  shown.forEach((_, d) => {
    const groups = {};
    for (const line of lines) {
      const zone = tracks[line.id][skip + d];
      if (zone) (groups[zone] ??= []).push(line);
    }
    for (const zone in groups) {
      const r = layout.rows[zone];
      // Leave the letters and labels readable: keep lines inside the band.
      groups[zone].forEach((line, i) => {
        line.points.push({ x: xs[d], y: r.y + (r.h * (i + 0.5)) / groups[zone].length, zone });
      });
    }
  });
  return { days: shown, xs, lines };
}

/** `progress` 0..1 draws the lines from the first day to the last. */
export function drawHistory(ctx, state, { theme = 'light', layout = layoutBoard(state), progress = 1, rects = null } = {}) {
  const c = THEMES[theme];
  const { days, xs, lines } = historyModel(state, layout);
  ctx.fillStyle = c.ground;
  ctx.fillRect(0, 0, WIDTH, layout.height);
  write(ctx, '변경 이력', EDGE, 72, { weight: 800, size: 58, color: c.ink });
  if (hasSample(state)) write(ctx, '예시 데이터', WIDTH - EDGE, 70, { size: 34, weight: 500, color: c.muted, align: 'right' });
  drawBands(ctx, layout, c);
  ctx.fillStyle = c.ground;
  ctx.fillRect(0, layout.rows.review.y, WIDTH, layout.rows.review.h);
  write(ctx, '심사중', EDGE, layout.rows.review.y + 60, { weight: 700, size: 38, color: c.ink });
  const front = xs.length ? mix(xs[0], xs.at(-1), clamp01(progress)) : 0;
  days.forEach((d, i) => {
    const on = front >= xs[i] - 1;
    write(ctx, `${Number(d.slice(8))}일`, xs[i], 148, { size: 34, weight: on ? 700 : 500, color: on ? c.ink : c.muted, align: 'center' });
  });

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, HEADER, progress > 0 ? front + 14 : 0, layout.height - HEADER);
  ctx.clip();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const tone = (line) => {
    // Entering from "review" is not a rise, so compare from the first real tier.
    const start = line.points.find((p) => TIERS.includes(p.zone));
    const delta = TIERS.indexOf(start.zone) - TIERS.indexOf(line.points.at(-1).zone);
    return delta > 0 ? c.up : delta < 0 ? c.down : c.muted;
  };
  for (const line of [...lines].reverse()) {
    if (!line.points.length) continue;
    for (const [width, color] of [[20, c.card], [10, tone(line)]]) {
      ctx.beginPath();
      line.points.forEach((p, i) => {
        if (!i) { ctx.moveTo(p.x, p.y); if (line.points.length === 1) ctx.lineTo(p.x + 0.1, p.y); return; }
        const q = line.points[i - 1];
        const mid = (p.x + q.x) / 2;
        ctx.bezierCurveTo(mid, q.y, mid, p.y, p.x, p.y);
      });
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  }
  for (const line of lines) {
    line.points.forEach((p, i) => {
      if (!i || p.zone === line.points[i - 1].zone) return;
      const before = line.points[i - 1].zone;
      const up = ZONES.indexOf(p.zone) < ZONES.indexOf(before);
      box(ctx, p.x - 20, p.y - 20, 40, 40, 20, c.card);
      if (!TIERS.includes(p.zone) || !TIERS.includes(before)) {
        box(ctx, p.x - 9, p.y - 9, 18, 18, 9, c.ink);
        return;
      }
      arrow(ctx, p.x, p.y, 22, up ? 'up' : 'down', up ? c.up : c.down);
    });
  }
  ctx.restore();

  for (const line of lines) {
    const target = historyLabel(state, layout, line);
    const r = rects?.[line.id] ?? target;
    box(ctx, r.x, r.y, r.w, r.h, 10, c.card);
    const size = Math.min(34, r.h * 0.72);
    write(ctx, state.cards[line.id].name, r.x + 16, r.y + r.h / 2 + size * 0.35, { size, weight: 700, color: c.ink, max: r.w - 32 });
  }
}

/** Name label at the right end of a history line. */
export function historyLabel(state, layout, line) {
  const p = line.points.at(-1);
  const inRow = state.order[p.zone].length;
  const h = Math.min(56, layout.rows[p.zone].h / inRow - 6);
  return { x: 850, y: p.y - h / 2, w: WIDTH - EDGE - 850, h };
}

export function drawPointer(ctx, x, y, down) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, down ? 30 : 38, 0, Math.PI * 2);
  ctx.fillStyle = down ? 'rgba(228,243,107,.62)' : 'rgba(228,243,107,.38)';
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#10231b';
  ctx.stroke();
  ctx.restore();
}

/**
 * Render to a new canvas. `createCanvas(w, h)` is the only environment hook:
 * @napi-rs/canvas in Node, document.createElement in the page.
 */
export function renderBoard(createCanvas, state, { width = 1200, theme = 'light', view = 'board', minHeight = 0 } = {}) {
  const layout = layoutBoard(state, { minHeight });
  const scale = width / WIDTH;
  const canvas = createCanvas(width, Math.round(layout.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  (view === 'history' ? drawHistory : drawBoard)(ctx, state, { theme, layout });
  return canvas;
}

export const pngName = (state, at) => `${state.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'tier-board'}-${dayKey(at)}.png`;
