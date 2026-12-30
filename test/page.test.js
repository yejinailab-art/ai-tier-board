import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { encodeHash, toJson } from '../src/share.js';
import { emptyState, reduce } from '../src/state.js';
import { openPage, T0 } from './helpers.js';

const EVIL = '<img src=x onerror=1>';

test('first visit shows the labelled sample board', async () => {
  const p = await openPage();
  assert.equal(p.doc.querySelectorAll('#board .card').length, 10);
  assert.equal(p.$('sample-note').hidden, false);
  assert.match(p.$('sample-note').textContent, /예시 데이터/);
  assert.match(p.card('k3').getAttribute('aria-label'), /모델 다, A 티어 2개 중 2번째, 1단계 상승, 표 없음, 예시/);
});

test('user text is never parsed as markup', async () => {
  let s = emptyState(EVIL);
  s = reduce(s, { type: 'add', name: EVIL, review: '"><script>x()</script>', to: 'S', at: T0 });
  s = reduce(s, { type: 'add', name: '<b>굵게</b>', to: 'A', at: T0 });
  for (const open of [
    async () => openPage({ hash: await encodeHash(s) }),
    async () => { const p = await openPage(); p.app.importText(toJson(s)); return p; },
  ]) {
    const p = await open();
    p.$('vote-toggle').click();
    p.card('k1').click();
    assert.equal(p.card('k1').querySelector('.name').textContent, EVIL);
    assert.equal(p.$('card-title').textContent, EVIL);
    assert.equal(p.$('title').value, EVIL);
    assert.equal(p.doc.querySelectorAll('img, b, body script, [onerror]').length, 0);
  }
  for (const f of readdirSync(new URL('../src/', import.meta.url))) {
    assert.doesNotMatch(readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(/, f);
  }
});

test('keyboard: hold, move up, drop, with announcements and focus kept', async () => {
  const p = await openPage();
  p.card('k4').focus(); // tier B
  p.key(' ');
  assert.equal(p.card('k4').getAttribute('aria-pressed'), 'true');
  p.key('ArrowUp');
  assert.equal(p.zone('k4'), 'A');
  assert.match(p.$('live').textContent, /A 티어 3개 중 1번째/);
  p.key('ArrowRight');
  assert.equal(p.app.log.past.length, 0, 'nothing is saved before the drop');
  p.key(' ');
  assert.deepEqual(p.app.state.order.A, ['k1', 'k4', 'k3']);
  assert.equal(p.app.log.past.length, 1);
  assert.equal(p.doc.activeElement.dataset.id, 'k4');
  assert.match(p.$('live').textContent, /놓았어요/);
});

test('keyboard: Escape puts the card back', async () => {
  const p = await openPage();
  const before = p.app.state;
  p.card('k1').focus();
  p.key(' ');
  p.key('ArrowDown');
  p.key('ArrowDown');
  assert.equal(p.zone('k1'), 'C');
  p.key('Escape');
  assert.equal(p.zone('k1'), 'A');
  assert.equal(p.app.state, before);
});

test('keyboard: arrows walk between cards with one tab stop', async () => {
  const p = await openPage();
  p.card('k2').focus();
  p.key('ArrowDown');
  assert.equal(p.doc.activeElement.dataset.id, 'k1');
  p.key('ArrowRight');
  assert.equal(p.doc.activeElement.dataset.id, 'k3');
  assert.equal(p.doc.querySelectorAll('#board [tabindex="0"]').length, 1);
});

test('pointer drag drops a card in the zone under the pointer', async () => {
  const p = await openPage();
  // jsdom has no layout, so give each zone a 100 px strip.
  for (const [i, z] of [...p.doc.querySelectorAll('[data-zone]')].entries()) {
    z.getBoundingClientRect = () => ({ left: 0, top: i * 100, width: 400, height: 100 });
  }
  const fire = (target, type, x, y, pointerType = 'mouse') => target.dispatchEvent(new p.window.PointerEvent(type, {
    bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0, pointerType,
  }));
  fire(p.card('k7'), 'pointerdown', 10, 550);
  fire(p.window, 'pointermove', 60, 300);
  assert.ok(p.doc.querySelector('.ghost'));
  fire(p.window, 'pointermove', 60, 50);
  fire(p.window, 'pointerup', 60, 50);
  assert.equal(p.zone('k7'), 'S');
  assert.equal(p.doc.querySelector('.ghost'), null);

  // A finger that moves at once is scrolling, not dragging.
  fire(p.card('k8'), 'pointerdown', 10, 550, 'touch');
  fire(p.window, 'pointermove', 10, 300, 'touch');
  assert.equal(p.doc.querySelector('.ghost'), null);
  fire(p.window, 'pointerup', 10, 300, 'touch');
  assert.equal(p.zone('k8'), 'review');

  // A held finger lifts the card.
  fire(p.card('k8'), 'pointerdown', 10, 550, 'touch');
  await new Promise((r) => { setTimeout(r, 300); });
  assert.ok(p.doc.querySelector('.ghost'));
  fire(p.window, 'pointercancel', 10, 550, 'touch');
  assert.equal(p.doc.querySelector('.ghost'), null);
});

test('card dialog saves name, review and tier as one undo step', async () => {
  const p = await openPage();
  p.card('k5').click();
  assert.equal(p.$('card-dialog').open, true);
  p.$('card-name').value = '새 이름';
  p.$('card-review').value = '한 줄 평';
  p.doc.querySelector('input[name="zone"][value="S"]').checked = true;
  p.$('card-form').dispatchEvent(new p.window.Event('submit', { cancelable: true, bubbles: true }));
  assert.equal(p.app.state.cards.k5.name, '새 이름');
  assert.equal(p.zone('k5'), 'S');
  p.$('undo').click();
  assert.equal(p.app.state.cards.k5.name, '모델 마');
  assert.equal(p.zone('k5'), 'D');
});

test('voting counts, moves on to another pair and can be undone', async () => {
  const p = await openPage();
  p.$('vote-toggle').click();
  const first = [p.$('pick-a').textContent, p.$('pick-b').textContent];
  p.$('pick-a').click();
  assert.equal(p.$('total').textContent, '1표');
  assert.notDeepEqual([p.$('pick-a').textContent, p.$('pick-b').textContent].sort(), first.sort());
  p.$('pick-a').focus();
  p.key('ArrowRight');
  assert.equal(p.$('total').textContent, '2표');
  p.$('undo').click();
  p.$('undo').click();
  assert.equal(p.$('total').textContent, '0표');
});

test('board and undo list survive a reload', async () => {
  const p = await openPage();
  p.app.dispatch({ type: 'move', id: 'k9', to: 'A' });
  const saved = { 'ai-tier-board/v1': p.window.localStorage.getItem('ai-tier-board/v1') };
  const q = await openPage({ saved });
  assert.deepEqual(q.app.state, p.app.state);
  q.$('undo').click();
  assert.equal(q.zone('k9'), 'review');
  const broken = await openPage({ saved: { 'ai-tier-board/v1': '{"past":3' } });
  assert.equal(Object.keys(broken.app.state.cards).length, 10);
});

test('a shared link opens the board, and undo restores the local one', async () => {
  const p = await openPage();
  p.app.dispatch({ type: 'title', title: '친구 보드' });
  const url = await p.app.shareUrl();
  const q = await openPage({ hash: new URL(url).hash });
  assert.equal(q.app.state.title, '친구 보드');
  assert.equal(q.window.location.hash, '');
  q.$('undo').click();
  assert.equal(q.app.state.title, 'AI 모델 티어 보드');
});
