// State -> DOM. Rebuilds the board on every change and animates the cards
// that ended up somewhere else.
import { el } from './dom.js';
import { TIERS, ZONES, ZONE_LABEL, dayKey, lastChange, votesByCard } from './state.js';

const WHO = { hand: '직접', vote: '투표' };

export function dateLabel(at) {
  const [, m, d] = dayKey(at).split('-');
  return `${Number(m)}월 ${Number(d)}일`;
}

export function changeText(change) {
  if (!change) return '';
  if (change.dir === 'new') return '새로 들어옴';
  return `${change.steps}단계 ${change.dir === 'up' ? '상승' : '하락'}`;
}

function delta(doc, change) {
  if (!change || change.dir === 'new') return null;
  return el(doc, 'span', { class: `delta ${change.dir}`, text: `${change.dir === 'up' ? '▲' : '▼'}${change.steps}` });
}

function cardNode(doc, state, id, zone, i, votes, most, { grabbed, focusId }) {
  const card = state.cards[id];
  const change = TIERS.includes(zone) ? lastChange(state, id) : null;
  const label = [
    card.name, `${ZONE_LABEL[zone]} ${state.order[zone].length}개 중 ${i + 1}번째`, changeText(change),
    votes ? `${votes}표` : '표 없음', card.sample ? '예시' : '',
  ].filter(Boolean).join(', ');
  const button = el(doc, 'button', {
    type: 'button', class: grabbed === id ? 'card grabbed' : 'card', 'data-id': id, 'aria-label': label,
    'aria-pressed': grabbed === id ? 'true' : undefined, tabindex: focusId === id ? '0' : '-1', title: card.review || undefined,
  },
  el(doc, 'span', { class: 'name', text: card.name }),
  zone === 'retired' ? null : el(doc, 'span', { class: 'meta' }, delta(doc, change),
    el(doc, 'span', { class: 'votes', text: votes ? `${votes}표` : '표 없음' })),
  zone === 'retired' ? null : el(doc, 'span', { class: 'bar' }));
  button.querySelector('.bar')?.style.setProperty('--share', String(votes / most));
  return el(doc, 'li', {}, button);
}

const rectsOf = (root) => new Map([...root.querySelectorAll('.card')].map((n) => [n.dataset.id, n.getBoundingClientRect()]));

export function renderBoardDom(root, state, { grabbed = null, focusId = null, animate = true } = {}) {
  const doc = root.ownerDocument;
  const before = rectsOf(root);
  const votes = votesByCard(state);
  const most = Math.max(1, ...Object.values(votes));
  const zone = (z) => el(doc, 'section', { class: TIERS.includes(z) ? 'zone tier' : 'zone dock', 'data-zone': z, 'aria-label': ZONE_LABEL[z] },
    el(doc, 'h2', { text: TIERS.includes(z) ? z : ZONE_LABEL[z], 'aria-hidden': 'true' }),
    el(doc, 'ul', {}, ...state.order[z].map((id, i) => cardNode(doc, state, id, z, i, votes[id] ?? 0, most, { grabbed, focusId })),
      state.order[z].length ? null : el(doc, 'li', { class: 'empty', text: z === 'retired' ? '아직 없어요' : '여기로 옮겨요' })));
  root.replaceChildren(...ZONES.map(zone));
  if (!animate) return;
  for (const node of root.querySelectorAll('.card')) {
    const a = before.get(node.dataset.id);
    if (!a || typeof node.animate !== 'function') continue;
    const b = node.getBoundingClientRect();
    const dx = a.left - b.left;
    const dy = a.top - b.top;
    if (Math.abs(dx) + Math.abs(dy) > 1) {
      node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }
}

function logItem(doc, state, h, withName) {
  const change = lastChange({ history: [h] }, h.id);
  const from = h.from === null ? '추가' : ZONE_LABEL[h.from];
  return el(doc, 'li', {},
    withName ? el(doc, 'strong', { text: state.cards[h.id].name }) : el(doc, 'time', { datetime: dayKey(h.at), text: dateLabel(h.at) }),
    el(doc, 'span', { class: 'path', text: `${from} → ${ZONE_LABEL[h.to]}` }),
    delta(doc, change),
    el(doc, 'span', { class: 'who', text: h.by === 'vote' ? `${WHO.vote} · ${h.votes}표` : WHO.hand }));
}

export function renderLog(root, state) {
  const doc = root.ownerDocument;
  const days = new Map();
  for (const h of [...state.history].sort((a, b) => b.at - a.at)) {
    const key = dayKey(h.at);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(h);
  }
  root.replaceChildren(...[...days].map(([key, list]) => el(doc, 'li', {},
    el(doc, 'time', { datetime: key, text: dateLabel(list[0].at) }),
    el(doc, 'ul', {}, ...list.map((h) => logItem(doc, state, h, true))))));
  if (!days.size) root.replaceChildren(el(doc, 'li', { class: 'empty', text: '카드가 티어를 옮기면 날짜와 함께 남아요.' }));
}

export function renderCardLog(root, state, id) {
  const doc = root.ownerDocument;
  root.replaceChildren(...state.history.filter((h) => h.id === id).reverse().map((h) => logItem(doc, state, h, false)));
}
