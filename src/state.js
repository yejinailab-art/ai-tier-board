// Pure board state. No clock, no randomness, no DOM: callers pass `at` in ms.
import { ratings, tierFor, MIN_VOTES } from './rating.js';

export const TIERS = ['S', 'A', 'B', 'C', 'D'];
export const ZONES = [...TIERS, 'review', 'retired'];
export const ZONE_LABEL = {
  S: 'S 티어', A: 'A 티어', B: 'B 티어', C: 'C 티어', D: 'D 티어',
  review: '심사중', retired: '은퇴',
};
export const LIMITS = { cards: 60, name: 24, review: 120, title: 30, history: 200, pairVotes: 9999 };

const CARD_ID = /^k[1-9]\d{0,5}$/;
const PAIR_KEY = /^(k[1-9]\d{0,5})>(k[1-9]\d{0,5})$/;

const emptyOrder = () => Object.fromEntries(ZONES.map((z) => [z, []]));

export function emptyState(title = 'AI 모델 티어 보드') {
  return { v: 1, title, cards: {}, order: emptyOrder(), history: [], wins: {} };
}

/** Collapse whitespace and control characters, then cut to `max` code points. */
export function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const flat = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ');
  return [...flat.replace(/\s+/g, ' ').trim()].slice(0, max).join('').trim();
}

export function zoneOf(state, id) {
  return ZONES.find((z) => state.order[z].includes(id)) ?? null;
}

export const rankOf = (zone) => TIERS.indexOf(zone);

/** Local calendar day as YYYY-MM-DD. */
export function dayKey(at) {
  const d = new Date(at);
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export function totalVotes(state) {
  let n = 0;
  for (const k in state.wins) n += state.wins[k];
  return n;
}

export function votesByCard(state) {
  const out = {};
  for (const k in state.wins) {
    const [a, b] = k.split('>');
    out[a] = (out[a] ?? 0) + state.wins[k];
    out[b] = (out[b] ?? 0) + state.wins[k];
  }
  return out;
}

/** Latest rank change of a card, or null if it never changed tier. */
export function lastChange(state, id) {
  for (let i = state.history.length - 1; i >= 0; i--) {
    const h = state.history[i];
    if (h.id !== id) continue;
    const from = rankOf(h.from);
    const to = rankOf(h.to);
    if (to < 0) return null;
    if (from < 0) return { dir: 'new', steps: 0, at: h.at };
    return { dir: to < from ? 'up' : 'down', steps: Math.abs(to - from), at: h.at };
  }
  return null;
}

function record(history, entry) {
  // Several vote-driven changes of one card on one day collapse into one line.
  if (entry.by === 'vote') {
    const i = history.findLastIndex((h) => h.id === entry.id);
    const last = history[i];
    if (last && last.by === 'vote' && dayKey(last.at) === dayKey(entry.at)) {
      const rest = history.filter((_, j) => j !== i);
      return last.from === entry.to ? rest : [...rest, { ...entry, from: last.from }];
    }
  }
  return [...history, entry].slice(-LIMITS.history);
}

function place(order, id, to, index) {
  const next = {};
  for (const z of ZONES) next[z] = order[z].includes(id) ? order[z].filter((x) => x !== id) : order[z];
  const row = [...next[to]];
  const at = Number.isInteger(index) ? Math.max(0, Math.min(index, row.length)) : row.length;
  row.splice(at, 0, id);
  next[to] = row;
  return next;
}

/** Move every card that has enough votes to the tier its rating points at. */
function settle(state, at) {
  const active = [...TIERS, 'review'].flatMap((z) => state.order[z]);
  const fit = ratings(active, state.wins);
  const rated = active.filter((id) => fit[id].votes >= MIN_VOTES);
  if (!rated.length) return state;
  const byStrength = [...rated].sort((a, b) => fit[b].p - fit[a].p);
  const target = {};
  for (const id of rated) target[id] = tierFor(fit[id].p, zoneOf(state, id));

  const order = { ...state.order, review: state.order.review.filter((id) => !target[id]) };
  for (const tier of TIERS) {
    order[tier] = [
      ...byStrength.filter((id) => target[id] === tier),
      ...state.order[tier].filter((id) => !target[id]),
    ];
  }
  let history = state.history;
  for (const id of byStrength) {
    const from = zoneOf(state, id);
    if (from !== target[id]) {
      history = record(history, { at, id, from, to: target[id], by: 'vote', votes: fit[id].votes });
    }
  }
  const same = ZONES.every((z) => order[z].length === state.order[z].length
    && order[z].every((id, i) => id === state.order[z][i]));
  return same ? state : { ...state, order, history };
}

/** Returns the same reference when an action changes nothing. */
export function reduce(state, action) {
  const has = (id) => Object.hasOwn(state.cards, id);
  switch (action.type) {
    case 'add': {
      const name = cleanText(action.name, LIMITS.name);
      const ids = Object.keys(state.cards);
      const to = ZONES.includes(action.to) ? action.to : 'review';
      if (!name || ids.length >= LIMITS.cards) return state;
      const id = `k${1 + ids.reduce((m, k) => Math.max(m, Number(k.slice(1))), 0)}`;
      const card = { id, name, review: cleanText(action.review, LIMITS.review), sample: action.sample === true };
      return {
        ...state,
        cards: { ...state.cards, [id]: card },
        order: place(state.order, id, to),
        history: record(state.history, { at: action.at, id, from: null, to, by: 'hand' }),
      };
    }
    case 'edit': {
      if (!has(action.id)) return state;
      const old = state.cards[action.id];
      const name = cleanText(action.name ?? old.name, LIMITS.name) || old.name;
      const review = cleanText(action.review ?? old.review, LIMITS.review);
      if (name === old.name && review === old.review) return state;
      // Once the owner rewrites a card it is their opinion, not sample data.
      return { ...state, cards: { ...state.cards, [old.id]: { ...old, name, review, sample: false } } };
    }
    case 'remove': {
      if (!has(action.id)) return state;
      const { [action.id]: _gone, ...cards } = state.cards;
      const order = {};
      for (const z of ZONES) order[z] = state.order[z].filter((id) => id !== action.id);
      const wins = Object.fromEntries(Object.entries(state.wins)
        .filter(([k]) => !k.split('>').includes(action.id)));
      return { ...state, cards, order, wins, history: state.history.filter((h) => h.id !== action.id) };
    }
    case 'move': {
      if (!has(action.id) || !ZONES.includes(action.to)) return state;
      const from = zoneOf(state, action.id);
      const order = place(state.order, action.id, action.to, action.index);
      if (from === action.to) {
        return order[from].every((id, i) => id === state.order[from][i]) ? state : { ...state, order };
      }
      return {
        ...state,
        order,
        history: record(state.history, { at: action.at, id: action.id, from, to: action.to, by: 'hand' }),
      };
    }
    case 'vote': {
      const { winner, loser } = action;
      if (!has(winner) || !has(loser) || winner === loser) return state;
      const key = `${winner}>${loser}`;
      if ((state.wins[key] ?? 0) >= LIMITS.pairVotes) return state;
      const voted = { ...state, wins: { ...state.wins, [key]: (state.wins[key] ?? 0) + 1 } };
      return action.apply ? settle(voted, action.at) : voted;
    }
    case 'settle': return settle(state, action.at);
    case 'clearVotes': return Object.keys(state.wins).length ? { ...state, wins: {} } : state;
    case 'title': {
      const title = cleanText(action.title, LIMITS.title);
      return title && title !== state.title ? { ...state, title } : state;
    }
    case 'load': return sanitize(action.state);
    default: return state;
  }
}

/**
 * Rebuild a trusted state from anything: imported JSON, a shared link, storage.
 * Unknown fields are dropped, ids are remapped if odd, text is cut and cleaned.
 */
export function sanitize(raw) {
  if (!raw || typeof raw !== 'object' || !raw.cards || typeof raw.cards !== 'object' || !raw.order || typeof raw.order !== 'object') {
    throw new Error('티어 보드 데이터가 아니에요.');
  }
  const state = emptyState(cleanText(raw.title, LIMITS.title) || undefined);
  const map = new Map();
  const taken = new Set(Object.keys(raw.cards).filter((k) => CARD_ID.test(k)));
  let next = 1;
  for (const key of Object.keys(raw.cards)) {
    if (map.size >= LIMITS.cards) break;
    const c = raw.cards[key];
    const name = cleanText(c?.name, LIMITS.name);
    if (!name) continue;
    let id = key;
    if (!CARD_ID.test(key)) {
      while (taken.has(`k${next}`)) next++;
      id = `k${next}`;
      taken.add(id);
    }
    map.set(key, id);
    state.cards[id] = { id, name, review: cleanText(c.review, LIMITS.review), sample: c.sample === true };
  }
  const placed = new Set();
  for (const z of ZONES) {
    if (!Array.isArray(raw.order[z])) continue;
    for (const key of raw.order[z]) {
      const id = map.get(key);
      if (id && !placed.has(id)) { placed.add(id); state.order[z].push(id); }
    }
  }
  for (const id of map.values()) if (!placed.has(id)) state.order.review.push(id);

  if (Array.isArray(raw.history)) {
    for (const h of raw.history.slice(-LIMITS.history)) {
      const id = map.get(h?.id);
      const validAt = Number.isFinite(h?.at) && Math.abs(h.at) < 8e15;
      if (!id || !validAt || !ZONES.includes(h.to) || !(h.from === null || ZONES.includes(h.from))) continue;
      const entry = { at: Math.trunc(h.at), id, from: h.from, to: h.to, by: h.by === 'vote' ? 'vote' : 'hand' };
      if (entry.by === 'vote') entry.votes = count(h.votes);
      state.history.push(entry);
    }
  }
  if (raw.wins && typeof raw.wins === 'object') {
    for (const key of Object.keys(raw.wins).slice(0, LIMITS.cards * LIMITS.cards)) {
      const [a, b, extra] = key.split('>');
      const w = map.get(a);
      const l = map.get(b);
      const n = count(raw.wins[key]);
      if (extra === undefined && w && l && w !== l && n && PAIR_KEY.test(`${w}>${l}`)) state.wins[`${w}>${l}`] = n;
    }
  }
  return state;
}

function count(v) {
  return Number.isFinite(v) ? Math.max(0, Math.min(LIMITS.pairVotes, Math.trunc(v))) : 0;
}

/** Where each card stood at the end of each day that has a change. */
export function timeline(state) {
  const days = [...new Set(state.history.map((h) => dayKey(h.at)))].sort();
  const tracks = {};
  for (const id of Object.keys(state.cards)) {
    let zone = zoneOf(state, id);
    const at = new Array(days.length);
    for (let d = days.length - 1; d >= 0; d--) {
      at[d] = zone;
      for (let i = state.history.length - 1; i >= 0; i--) {
        const h = state.history[i];
        if (h.id === id && dayKey(h.at) === days[d]) zone = h.from;
      }
    }
    tracks[id] = at;
  }
  return { days, tracks };
}

// --- Undo / redo -----------------------------------------------------------

export const UNDO_LIMIT = 50;

export const startLog = (present) => ({ past: [], present, future: [] });

export function commit(log, action) {
  const present = reduce(log.present, action);
  if (present === log.present) return log;
  return { past: [...log.past, log.present].slice(-UNDO_LIMIT), present, future: [] };
}

export function undo(log) {
  if (!log.past.length) return log;
  return { past: log.past.slice(0, -1), present: log.past.at(-1), future: [log.present, ...log.future] };
}

export function redo(log) {
  if (!log.future.length) return log;
  return { past: [...log.past, log.present], present: log.future[0], future: log.future.slice(1) };
}
