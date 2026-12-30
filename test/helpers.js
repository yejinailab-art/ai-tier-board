import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createApp } from '../src/app.js';

export const T0 = Date.UTC(2026, 0, 10, 12);
export const DAY = 86_400_000;

/** Seeded generator so every run sees the same votes. */
export function seeded(seed) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

/** The real index.html and the real app; scripts in the page are not run. */
export async function openPage({ hash = '', saved } = {}) {
  const dom = new JSDOM(html, { url: `https://board.test/${hash}`, pretendToBeVisual: true });
  const { window } = dom;
  for (const [k, v] of Object.entries(saved ?? {})) window.localStorage.setItem(k, v);
  const app = createApp(window, { now: () => T0, rng: seeded(1) });
  await app.ready;
  const doc = window.document;
  const key = (k, init = {}) => doc.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
  const card = (id) => doc.querySelector(`#board [data-id="${id}"]`);
  const zone = (id) => card(id)?.closest('[data-zone]').dataset.zone;
  return { window, doc, app, key, card, zone, $: (id) => doc.getElementById(id) };
}
