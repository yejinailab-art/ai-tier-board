// Renders the demo clip from the shipped modules: every board shown is a state
// returned by the reducer, every tier change by votes comes from the rating
// module, every frame is drawn by src/render.js. Needs ffmpeg.
//   node tools/capture.mjs [output folder]
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { dropTarget } from '../src/geometry.js';
import { pickPair } from '../src/rating.js';
import { drawBoard, drawDuel, drawHistory, drawPointer, historyLabel, historyModel, layoutBoard, layoutZones } from '../src/render.js';
import { sampleState } from '../src/sample.js';
import { commit, redo, startLog, TIERS, totalVotes, undo, votesByCard, zoneOf } from '../src/state.js';
import { registerFonts } from './fonts.mjs';

const W = 1080;
const H = 1350;
const FPS = 30;
const END = 21;
const GRIP = { x: 72, y: 42 }; // finger sits low on the card so the name stays readable
const VOTES = 140;
const REWIND = 45;
const NAME = 'ai-tier-board';
const DAY = 86_400_000;
const out = process.argv[2] ?? 'out';
mkdirSync(out, { recursive: true });
registerFonts();

// Hidden strengths of the simulated voters. Only votes reach the board.
const STRENGTH = { k1: 1.0, k2: -0.7, k3: 2.4, k4: 0.1, k5: 0.4, k6: -1.5, k7: -0.4, k8: 1.7, k9: -2.3 };
let seed = 20261229;
const rng = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const start = new Date(2026, 11, 25, 9).getTime();
let log = startLog(sampleState(start));
const state = () => log.present;
const layout = () => layoutBoard(state(), { minHeight: H });

const clamp = (t) => Math.max(0, Math.min(1, t));
const smooth = (t) => { const x = clamp(t); return x * x * (3 - 2 * x); };
const phase = (t, a, b) => clamp((t - a) / (b - a));
const mix = (a, b, t) => a + (b - a) * t;

// --- Script ---------------------------------------------------------------------

const DRAGS = [{ id: 'k9', to: 'S' }, { id: 'k8', to: 'B' }, { id: 'k7', to: 'C' }]
  .map((d, i) => ({ ...d, press: 0.25 + i * 1.4, release: 1.15 + i * 1.4 }));
const DUEL = [4.4, 12.7];
// Slow votes first so the choice can be read, then faster and faster.
const voteTimes = [];
for (let i = 0, t = 5.1; i < VOTES; i++) {
  voteTimes.push(t);
  t += i < 5 ? 0.56 : Math.max(0.026, 0.4 * 0.72 ** (i - 5));
}
const UNDO = [13.0, 14.0];
const REDO = [14.2, 15.0];
const HISTORY = [15.3, 18.6];
const DARK = [19.0, 19.9];

let rects = structuredClone(layout().cards); // where cards are drawn now
let drag = null;
let pointer = { x: 760, y: 1240, down: false, alpha: 1 };
let voted = 0;
let pair = null; // pair on screen
let picked = null;
let pickedAt = -9;
let shownAt = -9;
let stepped = 0;
const seen = { most: 0, undoTo: null };

const candidates = () => [...TIERS, 'review'].flatMap((z) => state().order[z]);

function slot(id, to) {
  const next = commit(log, { type: 'move', id, to, at: start });
  const r = layoutBoard(next.present, { minHeight: H }).cards[id];
  return { x: r.x + r.w / 2 + GRIP.x, y: r.y + r.h / 2 + GRIP.y };
}

function runDrags(t) {
  for (const d of DRAGS) {
    if (!d.from && t >= d.press - 0.25) {
      const r = rects[d.id];
      d.from = { x: r.x + r.w / 2 + GRIP.x, y: r.y + r.h / 2 + GRIP.y };
      d.rest = { x: pointer.x, y: pointer.y };
      d.goal = slot(d.id, d.to);
    }
    if (t >= d.press - 0.25 && t < d.press) {
      const k = smooth(phase(t, d.press - 0.25, d.press));
      pointer = { x: mix(d.rest.x, d.from.x, k), y: mix(d.rest.y, d.from.y, k), down: false, alpha: 1 };
    } else if (t >= d.press && t < d.release) {
      const k = smooth(phase(t, d.press + 0.08, d.release - 0.08));
      pointer = { x: mix(d.from.x, d.goal.x, k) + Math.sin(k * Math.PI) * 60, y: mix(d.from.y, d.goal.y, k), down: true, alpha: 1 };
      drag = d.id;
      rects[d.id] = { x: pointer.x - 94 - GRIP.x, y: pointer.y - 56 - GRIP.y, w: 188, h: 112 };
    } else if (t >= d.release && !d.done) {
      d.done = true;
      drag = null;
      const hit = dropTarget(d.goal.x, d.goal.y, layoutZones(state(), layout()), d.id);
      log = commit(log, { type: 'move', id: d.id, to: hit.zone, index: hit.index, at: start });
      if (zoneOf(state(), d.id) !== d.to) throw new Error('drop missed');
      pointer = { ...pointer, down: false };
    }
  }
}

function runVotes(t) {
  if (t < DUEL[0]) return;
  if (!pair) { pair = pickPair(candidates(), state().wins, rng); shownAt = t; }
  while (voted < VOTES && t >= voteTimes[voted]) {
    // The next pair is chosen from the votes so far, as in the page.
    if (voted) pair = pickPair(candidates(), state().wins, rng, pair);
    const [a, b] = pair;
    const aWins = rng() < 1 / (1 + Math.exp(STRENGTH[b] - STRENGTH[a]));
    picked = aWins ? a : b;
    pickedAt = t;
    const at = start + DAY * Math.floor((voted / VOTES) * 3);
    log = commit(log, { type: 'vote', winner: picked, loser: aWins ? b : a, apply: true, at });
    voted++;
  }
}

function runUndo(t) {
  const want = Math.round(REWIND * (smooth(phase(t, ...UNDO)) - smooth(phase(t, ...REDO))));
  while (stepped < want) { log = undo(log); stepped++; }
  if (stepped === REWIND) seen.undoTo = totalVotes(state());
  while (stepped > want) { log = redo(log); stepped--; }
}

function follow(dt) {
  const goal = layout().cards;
  const k = 1 - Math.exp(-dt * 13);
  for (const id in goal) {
    if (id === drag) continue;
    for (const f of ['x', 'y', 'w', 'h']) rects[id][f] = mix(rects[id][f], goal[id][f], k);
  }
}

// --- Drawing --------------------------------------------------------------------

const canvas = createCanvas(W, H);
const ctx = canvas.getContext('2d');

function drawFrame(t) {
  const lay = layout();
  if (lay.height !== H) throw new Error(`Board grew to ${lay.height}`);
  seen.most = Math.max(seen.most, totalVotes(state()));
  if (t >= HISTORY[0] && t < HISTORY[1]) {
    const k = smooth(phase(t, HISTORY[0], HISTORY[0] + 0.45)) - smooth(phase(t, HISTORY[1] - 0.45, HISTORY[1]));
    const moving = {};
    for (const line of historyModel(state(), lay).lines) {
      const a = lay.cards[line.id];
      const b = historyLabel(state(), lay, line);
      moving[line.id] = Object.fromEntries(['x', 'y', 'w', 'h'].map((f) => [f, mix(a[f], b[f], k)]));
    }
    const forward = phase(t, HISTORY[0] + 0.45, HISTORY[0] + 2.1);
    const back = phase(t, HISTORY[1] - 0.45, HISTORY[1] - 0.1);
    drawHistory(ctx, state(), { layout: lay, rects: moving, progress: smooth(forward) * (1 - back) });
    return;
  }
  const dark = smooth(phase(t, ...DARK));
  const paint = (theme) => drawBoard(ctx, state(), { theme, layout: lay, rects, lifted: drag });
  if (dark < 1) paint('light');
  if (dark > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(W, 0, dark * Math.hypot(W, H), 0, Math.PI * 2);
    ctx.clip();
    paint('dark');
    ctx.restore();
  }
  const show = smooth(phase(t, DUEL[0], DUEL[0] + 0.4)) - smooth(phase(t, DUEL[1] - 0.4, DUEL[1]));
  if (show > 0 && pair) {
    // During slow votes the next pair is drawn as soon as the pick fades.
    const cards = pair.map((id) => state().cards[id]);
    const age = t - pickedAt;
    const slow = voted < 6;
    drawDuel(ctx, {
      left: cards[0], right: cards[1], picked: age < 0.42 || !slow ? picked : null, flash: Math.exp(-age * 7),
      note: '가상 투표', bottom: H, show,
    });
  }
  if (t < DUEL[0] && pointer.alpha > 0) {
    ctx.globalAlpha = 1 - phase(t, 4.05, 4.3);
    drawPointer(ctx, pointer.x, pointer.y, pointer.down);
    ctx.globalAlpha = 1;
  }
}

const file = join(out, `${NAME}.mp4`);
const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-',
  '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-colorspace', 'bt709',
  '-color_primaries', 'bt709', '-color_trc', 'bt709', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file], { stdio: ['pipe', 'inherit', 'inherit'] });

for (let i = 0; i < END * FPS; i++) {
  const t = i / FPS;
  runDrags(t);
  runVotes(t);
  runUndo(t);
  follow(1 / FPS);
  drawFrame(t);
  const { data } = ctx.getImageData(0, 0, W, H);
  if (!ff.stdin.write(Buffer.from(data.buffer, data.byteOffset, data.byteLength))) await once(ff.stdin, 'drain');
}
ff.stdin.end();
const [code] = await once(ff, 'close');
if (code) throw new Error(`ffmpeg exited with ${code}`);

const s = state();
const votes = votesByCard(s);
const board = TIERS.map((z) => `${z}: ${s.order[z].map((id) => `${s.cards[id].name}(${votes[id]}표)`).join(', ') || '없음'}`).join(' / ');
writeFileSync(join(out, `${NAME}.json`), `${JSON.stringify({
  captions: [
    { from: 0, to: 4.3, text: '끌어서 티어에 놓기' },
    { from: 4.4, to: 8.4, text: '둘 중 뭐가 나아?' },
    { from: 8.4, to: 12.7, text: '표가 쌓이면 순위 정리' },
    { from: 13, to: 15.1, text: '되돌리기, 다시 하기' },
    { from: 15.3, to: 18.5, text: '날짜별 변경 이력' },
    { from: 18.8, to: 21, text: '어두운 화면으로 전환' },
  ],
  facts: [
    '모델 이름, 처음 자리, 한 줄 평, 날짜는 모두 지어낸 예시 데이터이며 실제 모델 평가가 아님',
    `오른쪽 위 표 수: 숨은 실력값을 둔 가상 투표자가 시드 고정 난수로 던진 ${seen.most}표를 리듀서 상태에서 센 값`,
    '카드의 표 수: 그 카드가 들어간 비교 횟수(투표 상태에서 계산). 한 표는 두 카드에 각각 1씩 셈',
    '카드의 삼각형과 숫자: 마지막 티어 변경의 방향과 단계 수(변경 이력에서 계산)',
    `되돌리기 장면: 실제 실행 취소 기록으로 ${REWIND}단계 뒤로 가서 ${seen.undoTo}표가 됐다가 다시 ${seen.most}표로 돌아옴`,
    `마지막 보드: ${board}`,
    '티어 기준: 브래들리-테리 모형으로 구한 평균 상대 승률 80/60/40/20%가 경계이고, 3표 이상인 카드만 투표로 이동',
  ],
}, null, 2)}\n`);
console.log(`${file}: ${END * FPS} frames, ${seen.most} votes, undo to ${seen.undoTo}\n${board}`);
