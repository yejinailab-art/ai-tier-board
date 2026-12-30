import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleState } from '../src/sample.js';
import { decodeHash, encodeHash, fromJson, toJson } from '../src/share.js';
import { reduce } from '../src/state.js';
import { T0 } from './helpers.js';

function busyBoard() {
  let s = sampleState(T0);
  s = reduce(s, { type: 'edit', id: 'k2', review: '따옴표 " 와 <b>, 이모지 🧪, 한글' });
  for (let i = 0; i < 40; i++) s = reduce(s, { type: 'vote', winner: `k${1 + (i % 4)}`, loser: `k${5 + (i % 5)}`, apply: true, at: T0 });
  return s;
}

test('URL round-trip returns the same board', async () => {
  const s = busyBoard();
  const hash = await encodeHash(s);
  assert.match(hash, /^#b=1\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(await decodeHash(hash), s);
});

test('JSON round-trip returns the same board', () => {
  const s = busyBoard();
  assert.deepEqual(fromJson(toJson(s)), s);
});

test('damaged links and files fail with a message, not a crash', async () => {
  const hash = await encodeHash(sampleState(T0));
  for (const bad of ['#b=1.', '#b=1.!!!!', hash.slice(0, -20), '#x', `#b=1.${'A'.repeat(300_000)}`]) {
    await assert.rejects(decodeHash(bad), /공유 링크/);
  }
  assert.throws(() => fromJson('{'), /JSON/);
  assert.throws(() => fromJson('{"format":"other"}'), /내보낸 파일/);
  assert.throws(() => fromJson('{"format":"ai-tier-board","version":1,"board":null}'), /데이터가 아니에요/);
});

test('a decompression bomb is refused although it would parse', async () => {
  const link = async (size) => {
    const json = `["${'a'.repeat(size)}",[],[[],[],[],[],[],[],[]],[],[]]`;
    const packed = new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return `#b=1.${Buffer.from(await new Response(packed).arrayBuffer()).toString('base64url')}`;
  };
  assert.equal((await decodeHash(await link(1000))).title, 'a'.repeat(30));
  await assert.rejects(decodeHash(await link(30_000_000)), /공유 링크/);
});
