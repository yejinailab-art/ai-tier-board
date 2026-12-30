// Board <-> URL hash and JSON file. Compression is the platform's own
// CompressionStream, so there is no dependency and nothing leaves the page.
import { sanitize, ZONES } from './state.js';

const PREFIX = '#b=1.';
const MAX_LINK = 200_000;
export const MAX_BYTES = 1_000_000;

async function pump(bytes, transform, limit = Infinity) {
  const reader = new Blob([bytes]).stream().pipeThrough(transform).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      reader.cancel().catch(() => {});
      throw new Error('데이터가 너무 커요.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

function toBase64Url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
}

/** Short array form; field order is the format. */
function pack(state) {
  const num = (id) => Number(id.slice(1));
  return [
    state.title,
    Object.values(state.cards).map((c) => [num(c.id), c.name, c.review, c.sample ? 1 : 0]),
    ZONES.map((z) => state.order[z].map(num)),
    state.history.map((h) => [h.at, num(h.id), h.from === null ? -1 : ZONES.indexOf(h.from), ZONES.indexOf(h.to),
      h.by === 'vote' ? h.votes : -1]),
    Object.entries(state.wins).map(([k, n]) => [...k.split('>').map(num), n]),
  ];
}

function unpack(data) {
  const [title, cards, order, history, wins] = data;
  const id = (n) => `k${n}`;
  return {
    title,
    cards: Object.fromEntries(cards.map(([n, name, review, sample]) => [id(n), { name, review, sample: sample === 1 }])),
    order: Object.fromEntries(ZONES.map((z, i) => [z, order[i].map(id)])),
    history: history.map(([at, n, from, to, votes]) => ({
      at, id: id(n), from: from < 0 ? null : ZONES[from], to: ZONES[to],
      ...(votes < 0 ? { by: 'hand' } : { by: 'vote', votes }),
    })),
    wins: Object.fromEntries(wins.map(([w, l, n]) => [`${id(w)}>${id(l)}`, n])),
  };
}

export async function encodeHash(state) {
  const bytes = new TextEncoder().encode(JSON.stringify(pack(state)));
  return PREFIX + toBase64Url(await pump(bytes, new CompressionStream('deflate-raw')));
}

export const isBoardHash = (hash) => typeof hash === 'string' && hash.startsWith(PREFIX);

/** Throws an Error with a readable message on anything malformed. */
export async function decodeHash(hash) {
  if (!isBoardHash(hash) || hash.length > MAX_LINK) throw new Error('공유 링크를 읽을 수 없어요.');
  let data;
  try {
    const bytes = await pump(fromBase64Url(hash.slice(PREFIX.length)), new DecompressionStream('deflate-raw'), MAX_BYTES);
    data = unpack(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    throw new Error('공유 링크가 잘렸거나 손상됐어요.');
  }
  return sanitize(data);
}

export function toJson(state) {
  return JSON.stringify({ format: 'ai-tier-board', version: 1, board: state }, null, 2);
}

export function fromJson(text) {
  if (text.length > MAX_BYTES) throw new Error('파일이 너무 커요. 1MB까지 읽을 수 있어요.');
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('JSON 형식이 아니에요.'); }
  if (data?.format !== 'ai-tier-board' || data.version !== 1) throw new Error('티어 보드에서 내보낸 파일이 아니에요.');
  return sanitize(data.board);
}
