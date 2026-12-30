import assert from 'node:assert/strict';
import test from 'node:test';
import {
  commit, dayKey, emptyState, lastChange, LIMITS, reduce, redo, sanitize, startLog, timeline, undo, UNDO_LIMIT, zoneOf,
} from '../src/state.js';
import { dropTarget } from '../src/geometry.js';
import { DAY, T0 } from './helpers.js';

const make = (...names) => names.reduce((s, name) => reduce(s, { type: 'add', name, at: T0 }), emptyState());

test('add puts a card in review with the next free id', () => {
  const s = make('하나', '둘');
  assert.deepEqual(s.order.review, ['k1', 'k2']);
  assert.equal(s.cards.k2.name, '둘');
  assert.equal(reduce(s, { type: 'add', name: '   ', at: T0 }), s, 'blank name is ignored');
});

test('move inserts at an index and writes a dated history entry', () => {
  let s = make('하나', '둘', '셋');
  s = reduce(s, { type: 'move', id: 'k1', to: 'B', at: T0 });
  s = reduce(s, { type: 'move', id: 'k2', to: 'B', index: 0, at: T0 });
  assert.deepEqual(s.order.B, ['k2', 'k1']);
  s = reduce(s, { type: 'move', id: 'k1', to: 'S', at: T0 + DAY });
  assert.deepEqual(s.history.at(-1), { at: T0 + DAY, id: 'k1', from: 'B', to: 'S', by: 'hand' });
  assert.deepEqual(lastChange(s, 'k1'), { dir: 'up', steps: 2, at: T0 + DAY });
  assert.equal(lastChange(s, 'k2').dir, 'new');
  assert.equal(lastChange(s, 'k3'), null);
});

test('reordering inside a tier keeps history untouched', () => {
  let s = make('하나', '둘');
  for (const id of ['k1', 'k2']) s = reduce(s, { type: 'move', id, to: 'A', at: T0 });
  const t = reduce(s, { type: 'move', id: 'k2', to: 'A', index: 0, at: T0 });
  assert.deepEqual(t.order.A, ['k2', 'k1']);
  assert.equal(t.history, s.history);
  assert.equal(reduce(t, { type: 'move', id: 'k2', to: 'A', index: 0, at: T0 }), t, 'no-op returns the same object');
});

test('reducer does not mutate its input', () => {
  const s = make('하나', '둘');
  const before = structuredClone(s);
  reduce(s, { type: 'move', id: 'k1', to: 'S', at: T0 });
  reduce(s, { type: 'vote', winner: 'k1', loser: 'k2', apply: true, at: T0 });
  reduce(s, { type: 'remove', id: 'k1' });
  assert.deepEqual(s, before);
});

test('remove drops votes and history of that card only', () => {
  let s = make('하나', '둘', '셋');
  s = reduce(s, { type: 'vote', winner: 'k1', loser: 'k2', at: T0 });
  s = reduce(s, { type: 'vote', winner: 'k2', loser: 'k3', at: T0 });
  s = reduce(s, { type: 'remove', id: 'k1' });
  assert.deepEqual(s.wins, { 'k2>k3': 1 });
  assert.ok(s.history.every((h) => h.id !== 'k1'));
});

test('editing a sample card makes it the owner’s own', () => {
  const s = reduce(emptyState(), { type: 'add', name: '모델', sample: true, at: T0 });
  assert.equal(s.cards.k1.sample, true);
  assert.equal(reduce(s, { type: 'edit', id: 'k1', review: '내 생각' }).cards.k1.sample, false);
});

test('undo and redo walk back and forward, a new action clears redo', () => {
  let log = startLog(make('하나'));
  const start = log.present;
  log = commit(log, { type: 'move', id: 'k1', to: 'A', at: T0 });
  log = commit(log, { type: 'move', id: 'k1', to: 'S', at: T0 });
  const end = log.present;
  log = undo(undo(log));
  assert.equal(log.present, start);
  assert.equal(undo(log), log, 'nothing left to undo');
  log = redo(redo(log));
  assert.equal(log.present, end);
  assert.equal(redo(log), log);
  log = commit(undo(log), { type: 'move', id: 'k1', to: 'D', at: T0 });
  assert.equal(log.future.length, 0);
  assert.equal(commit(log, { type: 'move', id: 'nope', to: 'D', at: T0 }), log, 'no-op is not recorded');
});

test('undo list is bounded', () => {
  let log = startLog(make('하나'));
  for (let i = 0; i < UNDO_LIMIT + 20; i++) log = commit(log, { type: 'move', id: 'k1', to: i % 2 ? 'A' : 'B', at: T0 });
  assert.equal(log.past.length, UNDO_LIMIT);
});

test('timeline replays where each card stood per day', () => {
  let s = make('하나');
  s = reduce(s, { type: 'move', id: 'k1', to: 'C', at: T0 + DAY });
  s = reduce(s, { type: 'move', id: 'k1', to: 'B', at: T0 + DAY });
  s = reduce(s, { type: 'move', id: 'k1', to: 'S', at: T0 + 3 * DAY });
  const { days, tracks } = timeline(s);
  assert.deepEqual(days, [T0, T0 + DAY, T0 + 3 * DAY].map(dayKey));
  assert.deepEqual(tracks.k1, ['review', 'B', 'S']);
});

test('sanitize repairs hostile or broken input', () => {
  const raw = JSON.parse(`{
    "title": "제목\\u202e\\u0000", "cards": {
      "__proto__": {"name": "프로토"}, "constructor": {"name": "생성자"}, "k3": {"name": "${'가'.repeat(99)}"}, "k4": {"name": 5}
    },
    "order": {"S": ["k3", "k3", "ghost"], "A": "nope"},
    "history": [{"at": 1e999, "id": "k3", "from": "S", "to": "A"}, {"at": 5, "id": "k3", "from": "S", "to": "Z"}, null],
    "wins": {"k3>constructor": 1e12, "k3>k3": 4, "a>b>c": 1, "k3>__proto__": -2}
  }`);
  const s = sanitize(raw);
  assert.equal(s.title, '제목');
  assert.deepEqual(Object.keys(s.cards).sort(), ['k1', 'k2', 'k3']);
  assert.equal([...s.cards.k3.name].length, LIMITS.name);
  assert.deepEqual(s.order.S, ['k3']);
  assert.equal(zoneOf(s, 'k1'), 'review');
  assert.deepEqual(s.history, []);
  assert.deepEqual(s.wins, { 'k3>k2': LIMITS.pairVotes });
  assert.equal({}.name, undefined, 'no prototype pollution');
  for (const bad of [null, 3, 'x', [], {}, { cards: {} }]) assert.throws(() => sanitize(bad));
});

test('dropTarget finds zone and insert index, skipping the dragged card', () => {
  const r = (x, y, w, h) => ({ x, y, w, h });
  const zones = [
    { id: 'S', rect: r(0, 0, 300, 100), cards: [{ id: 'a', rect: r(0, 10, 90, 80) }, { id: 'b', rect: r(100, 10, 90, 80) }] },
    { id: 'A', rect: r(0, 100, 300, 100), cards: [] },
  ];
  assert.deepEqual(dropTarget(20, 50, zones), { zone: 'S', index: 0 });
  assert.deepEqual(dropTarget(95, 50, zones), { zone: 'S', index: 1 });
  assert.deepEqual(dropTarget(280, 50, zones), { zone: 'S', index: 2 });
  assert.deepEqual(dropTarget(280, 50, zones, 'a'), { zone: 'S', index: 1 });
  assert.deepEqual(dropTarget(50, 999, zones), { zone: 'A', index: 0 });
});
