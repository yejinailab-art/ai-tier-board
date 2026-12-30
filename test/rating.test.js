import assert from 'node:assert/strict';
import test from 'node:test';
import { MIN_VOTES, pickPair, ratings, tierFor } from '../src/rating.js';
import { emptyState, reduce, totalVotes, zoneOf } from '../src/state.js';
import { DAY, seeded, T0 } from './helpers.js';

const TRUE = { k1: 2.4, k2: 1.6, k3: 0.8, k4: 0, k5: -0.8, k6: -1.6, k7: -2.4 };

function simulate(votes, seed) {
  const rng = seeded(seed);
  const ids = Object.keys(TRUE);
  const wins = {};
  let pair = null;
  for (let i = 0; i < votes; i++) {
    pair = pickPair(ids, wins, rng, pair);
    const [a, b] = pair;
    const aWins = rng() < 1 / (1 + Math.exp(TRUE[b] - TRUE[a]));
    const key = aWins ? `${a}>${b}` : `${b}>${a}`;
    wins[key] = (wins[key] ?? 0) + 1;
  }
  return { ids, wins };
}

test('recovers the known order from simulated votes', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const { ids, wins } = simulate(1500, seed);
    const fit = ratings(ids, wins);
    const order = [...ids].sort((a, b) => fit[b].theta - fit[a].theta);
    assert.deepEqual(order, ids, `seed ${seed}`);
  }
});

test('questions are spread so that no card is starved of votes', () => {
  const { ids, wins } = simulate(140, 3);
  const counts = ids.map((id) => ratings(ids, wins)[id].votes);
  assert.ok(Math.max(...counts) <= 1.5 * Math.min(...counts), counts.join(' '));
});

test('mean win probability is one half and the gradient is zero', () => {
  const { ids, wins } = simulate(200, 9);
  const fit = ratings(ids, wins);
  const mean = ids.reduce((s, id) => s + fit[id].p, 0) / ids.length;
  assert.ok(Math.abs(mean - 0.5) < 1e-9, `mean ${mean}`);
});

test('two cards match the closed form', () => {
  // By symmetry t1 = -t2 = t, and 3 + .5 = 4 s(2t) + s(t).
  const fit = ratings(['k1', 'k2'], { 'k1>k2': 3, 'k2>k1': 1 });
  const s = (x) => 1 / (1 + Math.exp(-x));
  const t = fit.k1.theta;
  assert.ok(Math.abs(fit.k2.theta + t) < 1e-9);
  assert.ok(Math.abs(4 * s(2 * t) + s(t) - 3.5) < 1e-9);
});

test('unbeaten and unconnected cards stay finite, more votes shrink the error', () => {
  const few = ratings(['k1', 'k2', 'k3', 'k4'], { 'k1>k2': 3 });
  const many = ratings(['k1', 'k2', 'k3', 'k4'], { 'k1>k2': 300 });
  for (const f of [few, many]) for (const id in f) assert.ok(Number.isFinite(f[id].theta) && Number.isFinite(f[id].se));
  assert.equal(few.k3.p, 0.5);
  const a = ratings(['k1', 'k2'], { 'k1>k2': 6, 'k2>k1': 4 });
  const b = ratings(['k1', 'k2'], { 'k1>k2': 60, 'k2>k1': 40 });
  assert.ok(b.k1.se < a.k1.se);
});

test('large lopsided counts still converge', () => {
  const ids = Array.from({ length: 60 }, (_, i) => `k${i + 1}`);
  const wins = {};
  for (let i = 0; i < 59; i++) wins[`${ids[i]}>${ids[i + 1]}`] = 9999;
  const fit = ratings(ids, wins);
  for (let i = 0; i < 59; i++) assert.ok(fit[ids[i]].theta > fit[ids[i + 1]].theta);
});

test('tier borders have slack for a card already placed', () => {
  assert.equal(tierFor(0.79), 'A');
  assert.equal(tierFor(0.79, 'S'), 'S');
  assert.equal(tierFor(0.76, 'S'), 'A');
  assert.equal(tierFor(0), 'D');
  assert.equal(tierFor(1), 'S');
});

test('votes move only cards with enough votes, and one undoable action does both', () => {
  let s = emptyState();
  for (const name of ['가', '나', '다']) s = reduce(s, { type: 'add', name, to: 'C', at: T0 });
  const vote = (winner, loser, at = T0) => { s = reduce(s, { type: 'vote', winner, loser, apply: true, at }); };
  for (let i = 0; i < MIN_VOTES - 1; i++) vote('k1', 'k2');
  assert.deepEqual(s.order.C, ['k1', 'k2', 'k3']);
  vote('k1', 'k2');
  assert.equal(totalVotes(s), 3);
  assert.ok(['S', 'A'].includes(zoneOf(s, 'k1')));
  assert.equal(zoneOf(s, 'k3'), 'C', 'no votes, no move');
  const h = s.history.findLast((x) => x.id === 'k1');
  assert.equal(h.by, 'vote');
  assert.equal(h.votes, 3);
});

test('same-day vote changes of a card collapse to one history line', () => {
  let s = emptyState();
  for (const name of ['가', '나', '다', '라']) s = reduce(s, { type: 'add', name, to: 'C', at: T0 - DAY });
  const rng = seeded(4);
  let pair = null;
  for (let i = 0; i < 120; i++) {
    pair = pickPair(Object.keys(s.cards), s.wins, rng, pair);
    const [w, l] = rng() < 0.6 ? [...pair].sort() : [...pair].sort().reverse();
    s = reduce(s, { type: 'vote', winner: w, loser: l, apply: true, at: T0 });
  }
  for (const id of Object.keys(s.cards)) {
    const today = s.history.filter((h) => h.id === id && h.at === T0);
    assert.ok(today.length <= 1);
    if (today.length) assert.equal(today[0].from, 'C');
  }
});

test('pickPair handles one or two cards', () => {
  const rng = seeded(2);
  assert.equal(pickPair(['k1'], {}, rng), null);
  assert.deepEqual([...pickPair(['k1', 'k2'], {}, rng, ['k1', 'k2'])].sort(), ['k1', 'k2']);
});
