// Page controller: events in, actions to the reducer, state out to the DOM.
import { closeDialog, el, openDialog } from './dom.js';
import { enableDrag } from './drag.js';
import { MIN_VOTES, pickPair, ratings } from './rating.js';
import { pngName, renderBoard } from './render.js';
import { hasSample, sampleState } from './sample.js';
import { decodeHash, encodeHash, fromJson, isBoardHash, MAX_BYTES, toJson } from './share.js';
import {
  commit, emptyState, reduce, redo, sanitize, startLog, TIERS, totalVotes, undo, votesByCard, ZONES, ZONE_LABEL, zoneOf,
} from './state.js';
import { renderBoardDom, renderCardLog, renderLog } from './view.js';

const KEY = 'ai-tier-board/v1';
const THEME_KEY = 'ai-tier-board/theme';

export function createApp(win, { now = Date.now, rng = Math.random } = {}) {
  const doc = win.document;
  const $ = (id) => doc.getElementById(id);
  const board = $('board');
  const storage = safeStorage(win);

  let log = loadLog();
  let focusId = null;
  let grab = null; // keyboard move in progress: { id, zone, index }
  let pair = null;
  let openCard = null;
  let toastTimer = 0;

  function loadLog() {
    try {
      const saved = JSON.parse(storage.get(KEY));
      if (saved) {
        return { past: saved.past.map(sanitize), present: sanitize(saved.present), future: saved.future.map(sanitize) };
      }
    } catch { /* unreadable storage: start over */ }
    return startLog(sampleState(now()));
  }

  function save() {
    if (!storage.set(KEY, JSON.stringify(log))) storage.set(KEY, JSON.stringify(startLog(log.present)));
  }

  const shown = () => (grab ? reduce(log.present, { type: 'move', id: grab.id, to: grab.zone, index: grab.index, at: now() }) : log.present);

  // --- Output ---------------------------------------------------------------

  function toast(message) {
    $('toast').textContent = message;
    $('toast').classList.add('on');
    win.clearTimeout(toastTimer);
    toastTimer = win.setTimeout(() => $('toast').classList.remove('on'), 4000);
  }
  const speak = (message) => { $('live').textContent = message; };

  function render({ focus = false } = {}) {
    const state = shown();
    const ids = ZONES.flatMap((z) => state.order[z]);
    if (!ids.includes(focusId)) focusId = ids[0] ?? null;
    const hadFocus = focus || board.contains(doc.activeElement);
    const calm = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    renderBoardDom(board, state, { grabbed: grab?.id ?? null, focusId, animate: !calm });
    if (hadFocus) (focusId ? board.querySelector(`[data-id="${focusId}"]`) : board).focus();
    if (doc.activeElement !== $('title')) $('title').value = state.title;
    doc.title = state.title;
    $('total').textContent = `${totalVotes(state)}표`;
    $('sample-note').hidden = !hasSample(state);
    // aria-disabled keeps keyboard focus on the button when the list runs out.
    $('undo').setAttribute('aria-disabled', String(!log.past.length));
    $('redo').setAttribute('aria-disabled', String(!log.future.length));
    renderLog($('log'), state);
    renderDuel();
  }

  function dispatch(action, options) {
    const next = commit(log, { at: now(), ...action });
    const changed = next !== log;
    log = next;
    if (changed) save();
    render(options);
    return changed;
  }

  function where(id) {
    const state = shown();
    const zone = zoneOf(state, id);
    return `${ZONE_LABEL[zone]} ${state.order[zone].length}개 중 ${state.order[zone].indexOf(id) + 1}번째`;
  }

  // --- Moving cards ----------------------------------------------------------

  function moveTo(id, to, index, options) {
    focusId = id;
    if (dispatch({ type: 'move', id, to, index }, options)) toast(`${log.present.cards[id].name}: ${where(id)}`);
  }

  enableDrag(board, { onDrop: (id, zone, index) => moveTo(id, zone, index, { focus: true }), isBusy: () => grab !== null });

  board.addEventListener('click', (e) => {
    const node = e.target.closest('.card');
    if (node && !grab) showCard(node.dataset.id);
  });

  board.addEventListener('focusin', (e) => {
    const id = e.target.closest?.('.card')?.dataset.id;
    if (!id || id === focusId) return;
    board.querySelector(`[data-id="${focusId}"]`)?.setAttribute('tabindex', '-1');
    focusId = id;
    e.target.setAttribute('tabindex', '0');
  });

  function cancelGrab(focus) {
    grab = null;
    render({ focus });
    speak('옮기기를 취소했어요.');
  }
  // Runs after the board's own handler, which ignores the press while held.
  doc.addEventListener('pointerdown', () => { if (grab) cancelGrab(false); });
  board.addEventListener('focusout', (e) => {
    // Leaving the board puts a held card back. Re-rendering also blurs, with no
    // new target, so only a real move of focus counts.
    if (grab && e.relatedTarget && !board.contains(e.relatedTarget)) cancelGrab(false);
  });

  board.addEventListener('keyup', (e) => { if (e.key === ' ') e.preventDefault(); });
  board.addEventListener('keydown', (e) => {
    const id = e.target.closest?.('.card')?.dataset.id;
    if (!id || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') {
      e.preventDefault();
      if (e.repeat) return;
      if (grab) drop(); else hold(id);
    } else if (grab && e.key === 'Enter') {
      e.preventDefault();
      drop();
    } else if (grab && e.key === 'Escape') {
      e.preventDefault();
      grab = null;
      render({ focus: true });
      speak(`옮기기를 취소했어요. ${where(id)}`);
    } else if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      if (grab) nudge(e.key); else walk(id, e.key);
    }
  });

  function hold(id) {
    const zone = zoneOf(log.present, id);
    focusId = id;
    grab = { id, zone, index: log.present.order[zone].indexOf(id) };
    render({ focus: true });
    speak(`${log.present.cards[id].name}을(를) 들었어요. ${where(id)}. 화살표로 옮기고 스페이스로 놓으세요. 취소는 Esc.`);
  }

  function drop() {
    const { id, zone, index } = grab;
    grab = null;
    dispatch({ type: 'move', id, to: zone, index }, { focus: true });
    speak(`${log.present.cards[id].name}을(를) 놓았어요. ${where(id)}`);
  }

  function nudge(key) {
    const row = log.present.order;
    const size = (z) => row[z].filter((x) => x !== grab.id).length;
    let { zone, index } = grab;
    if (key === 'ArrowLeft') index--;
    if (key === 'ArrowRight') index++;
    if (key === 'ArrowUp') zone = ZONES[ZONES.indexOf(zone) - 1] ?? zone;
    if (key === 'ArrowDown') zone = ZONES[ZONES.indexOf(zone) + 1] ?? zone;
    grab = { ...grab, zone, index: Math.max(0, Math.min(index, size(zone))) };
    render({ focus: true });
    speak(where(grab.id));
  }

  function walk(id, key) {
    const { order } = log.present;
    const all = ZONES.flatMap((z) => order[z]);
    let next;
    if (key === 'ArrowLeft') next = all[all.indexOf(id) - 1];
    else if (key === 'ArrowRight') next = all[all.indexOf(id) + 1];
    else {
      const zone = zoneOf(log.present, id);
      const filled = ZONES.filter((z) => order[z].length);
      const target = filled[filled.indexOf(zone) + (key === 'ArrowUp' ? -1 : 1)];
      if (target) next = order[target][Math.min(order[zone].indexOf(id), order[target].length - 1)];
    }
    if (next) board.querySelector(`[data-id="${next}"]`).focus();
  }

  // --- Card dialog -------------------------------------------------------------

  const dialog = $('card-dialog');
  for (const z of ZONES) {
    $('card-zones').append(el(doc, 'label', {}, el(doc, 'input', { type: 'radio', name: 'zone', value: z }), el(doc, 'span', { text: TIERS.includes(z) ? z : ZONE_LABEL[z] })));
  }

  /** `id` null opens the same form for a new card. */
  function showCard(id) {
    const state = log.present;
    openCard = id;
    const card = id ? state.cards[id] : { name: '', review: '' };
    $('card-title').textContent = id ? card.name : '모델 추가';
    $('card-name').value = card.name;
    $('card-review').value = card.review;
    $('card-save').textContent = id ? '저장' : '추가';
    $('card-remove').hidden = !id;
    const zone = id ? zoneOf(state, id) : 'review';
    for (const r of doc.querySelectorAll('input[name="zone"]')) r.checked = r.value === zone;
    $('card-proof').textContent = id ? proof(state, id) : '';
    renderCardLog($('card-log'), state, id);
    openDialog(dialog);
    if (!id) $('card-name').focus();
  }

  function proof(state, id) {
    const n = votesByCard(state)[id] ?? 0;
    if (!n) return '아직 투표가 없어요. 직접 놓은 자리예요.';
    const fit = ratings([...TIERS, 'review'].flatMap((z) => state.order[z]), state.wins)[id];
    if (!fit) return `은퇴 전까지 ${n}표를 받았어요.`;
    const range = fit.low === fit.high ? `${fit.low}` : `${fit.high}~${fit.low}`;
    const few = fit.votes < MIN_VOTES ? ` ${MIN_VOTES}표부터 순위에 반영돼요.` : '';
    return `${fit.votes}표 중 ${fit.wins}승. 이 보드의 평균 상대를 이길 확률 ${Math.round(fit.p * 100)}%, 표로 본 범위는 ${range}.${few}`;
  }

  $('card-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('card-name').value;
    const review = $('card-review').value;
    const to = doc.querySelector('input[name="zone"]:checked')?.value ?? 'review';
    if (!name.trim()) { $('card-name').focus(); return; }
    closeDialog(dialog);
    if (openCard) {
      // Name, review and tier are saved together, so one undo reverts them all.
      const at = now();
      const id = openCard;
      let state = reduce(log.present, { type: 'edit', id, name, review });
      if (zoneOf(state, id) !== to) state = reduce(state, { type: 'move', id, to, at });
      if (state !== log.present) dispatch({ type: 'load', state });
      toast(`${log.present.cards[id].name}: 저장했어요.`);
    } else if (dispatch({ type: 'add', name, review, to })) {
      toast(`${ZONE_LABEL[to]}에 추가했어요.`);
    } else toast('더 추가할 수 없어요. 카드는 60개까지예요.');
  });
  $('card-cancel').addEventListener('click', () => closeDialog(dialog));
  $('card-remove').addEventListener('click', () => {
    const { name } = log.present.cards[openCard];
    closeDialog(dialog);
    dispatch({ type: 'remove', id: openCard });
    toast(`${name}을(를) 삭제했어요. 되돌리기로 살릴 수 있어요.`);
  });
  $('add').addEventListener('click', () => showCard(null));

  // --- Votes ---------------------------------------------------------------------

  const duel = $('duel');
  const candidates = () => [...TIERS, 'review'].flatMap((z) => log.present.order[z]);

  function renderDuel() {
    if (duel.hidden) return;
    const ids = candidates();
    if (pair && !pair.every((id) => ids.includes(id))) pair = null;
    pair ??= pickPair(ids, log.present.wins, rng);
    ['pick-a', 'pick-b'].forEach((key, i) => {
      $(key).textContent = pair ? log.present.cards[pair[i]].name : '모델이 2개 이상 필요해요';
      $(key).disabled = !pair;
    });
    $('skip').disabled = !pair;
  }

  function nextPair() { pair = pickPair(candidates(), log.present.wins, rng, pair); }

  function vote(side) {
    if (!pair) return;
    const [winner, loser] = side === 0 ? pair : [pair[1], pair[0]];
    const before = zoneOf(log.present, winner);
    log = commit(log, { type: 'vote', winner, loser, apply: $('auto').checked, at: now() });
    save();
    nextPair();
    render();
    const { cards } = log.present;
    const after = zoneOf(log.present, winner);
    speak(`${cards[winner].name} 선택. ${before === after ? '' : `${ZONE_LABEL[after]}로 이동. `}${pair ? `다음은 ${cards[pair[0]].name}, ${cards[pair[1]].name}.` : ''}`);
  }

  function toggleDuel(open) {
    duel.hidden = !open;
    $('vote-toggle').setAttribute('aria-expanded', String(open));
    renderDuel();
    (open ? $('pick-a') : $('vote-toggle')).focus();
  }

  $('vote-toggle').addEventListener('click', () => toggleDuel(duel.hidden));
  $('duel-close').addEventListener('click', () => toggleDuel(false));
  $('pick-a').addEventListener('click', () => vote(0));
  $('pick-b').addEventListener('click', () => vote(1));
  $('skip').addEventListener('click', () => { nextPair(); renderDuel(); });
  $('settle').addEventListener('click', () => {
    toast(dispatch({ type: 'settle' }) ? '투표 결과로 순위를 정했어요.' : `바뀔 순위가 없어요. ${MIN_VOTES}표 이상 받은 모델만 움직여요.`);
  });
  duel.addEventListener('keydown', (e) => {
    if (e.target.type === 'checkbox') return;
    const act = { ArrowLeft: () => vote(0), ArrowRight: () => vote(1), ArrowDown: () => { nextPair(); renderDuel(); } }[e.key];
    if (act && !e.repeat) { e.preventDefault(); act(); }
  });

  // --- Tools -----------------------------------------------------------------------

  function step(fn, message) {
    const next = fn(log);
    if (next === log) return;
    grab = null;
    log = next;
    save();
    render();
    toast(message);
  }
  $('undo').addEventListener('click', () => step(undo, '되돌렸어요.'));
  $('redo').addEventListener('click', () => step(redo, '다시 했어요.'));
  doc.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.target.matches?.('input') || doc.querySelector('dialog[open]')) return;
    const key = e.key.toLowerCase();
    if (key === 'z') { e.preventDefault(); if (e.shiftKey) step(redo, '다시 했어요.'); else step(undo, '되돌렸어요.'); }
    if (key === 'y') { e.preventDefault(); step(redo, '다시 했어요.'); }
  });

  $('title').addEventListener('change', () => { dispatch({ type: 'title', title: $('title').value }); $('title').value = log.present.title; });
  $('title').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) $('title').blur(); });

  function download(blob, name) {
    const url = win.URL.createObjectURL(blob);
    const a = el(doc, 'a', { href: url, download: name });
    doc.body.append(a);
    a.click();
    a.remove();
    win.setTimeout(() => win.URL.revokeObjectURL(url), 10_000);
  }

  async function savePng(view) {
    try {
      await Promise.all([500, 700, 800, 900].map((w) => doc.fonts?.load(`${w} 40px Pretendard`, '가A1')));
      const canvas = renderBoard((w, h) => Object.assign(doc.createElement('canvas'), { width: w, height: h }), log.present,
        { width: 1440, theme: doc.documentElement.dataset.theme, view });
      canvas.toBlob((blob) => {
        if (!blob) { toast('PNG를 만들지 못했어요.'); return; }
        download(blob, pngName(log.present, now()));
        toast('PNG로 저장했어요.');
      }, 'image/png');
    } catch { toast('PNG를 만들지 못했어요.'); }
  }
  $('png').addEventListener('click', () => savePng('board'));
  $('png-history').addEventListener('click', () => savePng('history'));

  $('json-out').addEventListener('click', () => {
    download(new win.Blob([toJson(log.present)], { type: 'application/json' }), pngName(log.present, now()).replace(/png$/, 'json'));
    toast('JSON으로 저장했어요.');
  });
  $('json-in').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', async () => {
    const [file] = $('file').files;
    $('file').value = '';
    if (!file) return;
    if (file.size > MAX_BYTES) { toast('파일이 너무 커요. 1MB까지 읽을 수 있어요.'); return; }
    importText(await file.text());
  });
  function importText(text) {
    try {
      dispatch({ type: 'load', state: fromJson(text) });
      toast('보드를 가져왔어요. 되돌리기로 이전 보드를 살릴 수 있어요.');
    } catch (err) { toast(err.message); }
  }

  $('clear-votes').addEventListener('click', () => { if (dispatch({ type: 'clearVotes' })) toast('표를 지웠어요. 순위는 그대로예요.'); });
  $('new').addEventListener('click', () => { dispatch({ type: 'load', state: emptyState() }); toast('빈 보드예요. 되돌리기로 이전 보드를 살릴 수 있어요.'); });
  $('sample').addEventListener('click', () => { dispatch({ type: 'load', state: sampleState(now()) }); toast('예시 보드를 불러왔어요.'); });
  $('more').addEventListener('click', (e) => { if (e.target.closest('.menu-list button')) $('more').open = false; });
  doc.addEventListener('click', (e) => { if (!$('more').contains(e.target)) $('more').open = false; });
  $('more').addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('more').open = false; $('more').querySelector('summary').focus(); } });

  // --- Sharing ----------------------------------------------------------------------

  async function shareUrl() {
    return win.location.href.split('#')[0] + await encodeHash(log.present);
  }
  $('share').addEventListener('click', async () => {
    $('share-url').value = await shareUrl();
    openDialog($('share-dialog'));
    $('share-url').select();
  });
  $('share-copy').addEventListener('click', async () => {
    try {
      await win.navigator.clipboard.writeText($('share-url').value);
      closeDialog($('share-dialog'));
      toast('링크를 복사했어요.');
    } catch {
      $('share-url').select();
      toast('자동으로 복사하지 못했어요. 선택된 주소를 직접 복사하세요.');
    }
  });
  $('share-close').addEventListener('click', () => closeDialog($('share-dialog')));

  /** A shared board opens as one undoable step, so the local board survives. */
  async function openHash() {
    const { hash } = win.location;
    if (!isBoardHash(hash)) return;
    try {
      const state = await decodeHash(hash);
      dispatch({ type: 'load', state });
      toast('공유 보드를 열었어요. 되돌리기로 내 보드로 돌아가요.');
    } catch (err) { toast(err.message); }
    win.history.replaceState(null, '', win.location.pathname + win.location.search);
  }
  win.addEventListener('hashchange', openHash);

  // --- Theme --------------------------------------------------------------------------

  function setTheme(theme) {
    doc.documentElement.dataset.theme = theme;
    $('theme').textContent = theme === 'dark' ? '밝은 화면' : '어두운 화면';
  }
  const stored = storage.get(THEME_KEY);
  setTheme(stored === 'dark' || stored === 'light' ? stored
    : win.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  $('theme').addEventListener('click', () => {
    setTheme(doc.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    storage.set(THEME_KEY, doc.documentElement.dataset.theme);
  });

  render();
  return { get state() { return log.present; }, get log() { return log; }, dispatch, importText, shareUrl, ready: openHash() };
}

function safeStorage(win) {
  return {
    get(key) { try { return win.localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { win.localStorage.setItem(key, value); return true; } catch { return false; } },
  };
}
