import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { layoutBoard, layoutZones, renderBoard, WIDTH } from '../src/render.js';
import { sampleState } from '../src/sample.js';
import { emptyState, reduce, ZONES } from '../src/state.js';
import { dropTarget } from '../src/geometry.js';
import { THEMES } from '../src/theme.js';
import { registerFonts } from '../tools/fonts.mjs';
import { T0 } from './helpers.js';

registerFonts();

test('PNG has the requested width and the layout height', async () => {
  const s = sampleState(T0);
  const { height } = layoutBoard(s);
  for (const width of [540, 1080, 1440]) {
    for (const view of ['board', 'history']) {
      const img = await loadImage(renderBoard(createCanvas, s, { width, view }).toBuffer('image/png'));
      assert.equal(img.width, width);
      assert.equal(img.height, Math.round((height * width) / WIDTH));
    }
  }
});

test('themes paint their own ground and tier colours', () => {
  for (const theme of ['light', 'dark']) {
    const canvas = renderBoard(createCanvas, sampleState(T0), { width: WIDTH, theme });
    const layout = layoutBoard(sampleState(T0));
    const at = (x, y) => `#${[...canvas.getContext('2d').getImageData(x, y, 1, 1).data.slice(0, 3)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    assert.equal(at(4, 4), THEMES[theme].ground);
    for (const t of ['S', 'A', 'B', 'C', 'D']) assert.equal(at(1076, Math.round(layout.rows[t].y + 20)), THEMES[theme][t]);
  }
});

test('a full board keeps every card inside its band without overlap', () => {
  let s = emptyState();
  for (let i = 0; i < 60; i++) s = reduce(s, { type: 'add', name: `아주 긴 이름을 가진 카드 ${i}`, to: ZONES[i % 9 % 7], at: T0 });
  const layout = layoutBoard(s);
  for (const zone of layoutZones(s, layout)) {
    zone.cards.forEach(({ id, rect: r }, i) => {
      const z = zone.rect;
      assert.ok(r.x >= z.x && r.x + r.w <= z.x + z.w && r.y >= z.y && r.y + r.h <= z.y + z.h, `${id} in ${zone.id}`);
      for (const { rect: q } of zone.cards.slice(i + 1)) assert.ok(r.x + r.w <= q.x || q.x + q.w <= r.x || r.y + r.h <= q.y || q.y + q.h <= r.y);
      assert.deepEqual(dropTarget(r.x + 1, r.y + 1, layoutZones(s, layout)), { zone: zone.id, index: i });
    });
  }
  assert.ok(renderBoard(createCanvas, s, { width: 1080 }).toBuffer('image/png').length > 10_000);
  assert.ok(renderBoard(createCanvas, emptyState(), { width: 1080, view: 'history' }).height > 0);
});

function contrast(a, b) {
  const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('style.css repeats theme.js, and text contrast is at least 4.5', () => {
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  for (const [name, c] of Object.entries(THEMES)) {
    const block = css.slice(css.indexOf(`[data-theme="${name}"] {`)).split('}')[0];
    for (const [k, v] of Object.entries(c)) assert.ok(block.includes(`--${k}: ${v};`), `${name} --${k}`);
    const pairs = [['ink', 'ground'], ['ink', 'card'], ['muted', 'ground'], ['muted', 'card'], ['up', 'card'], ['down', 'card'],
      ['onPick', 'pick'], ['onDock', 'dock'], ...['S', 'A', 'B', 'C', 'D'].map((t) => [`letter${t}`, t])];
    for (const [f, b] of pairs) assert.ok(contrast(c[f], c[b]) >= 4.5, `${name} ${f} on ${b}: ${contrast(c[f], c[b]).toFixed(2)}`);
  }
});
