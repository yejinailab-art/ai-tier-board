// Pointer Events drag for mouse, pen and touch. Mouse drags after a few
// pixels; touch needs a long press first so the page can still scroll.
import { dropTarget } from './geometry.js';

const SLOP = 6;
const HOLD_MS = 220;
const EDGE = 70;

const toRect = (r) => ({ x: r.left, y: r.top, w: r.width, h: r.height });

export function enableDrag(board, { onStart, onDrop, isBusy }) {
  const doc = board.ownerDocument;
  const win = doc.defaultView;
  let drag = null; // { id, node, startX, startY, x, y, live, ghost, marker, timer, pointer }
  let swallowClick = false;

  const zones = () => [...board.querySelectorAll('[data-zone]')].map((z) => ({
    id: z.dataset.zone, rect: toRect(z.getBoundingClientRect()),
    cards: [...z.querySelectorAll('.card')].map((c) => ({ id: c.dataset.id, rect: toRect(c.getBoundingClientRect()) })),
  }));

  function lift() {
    drag.live = true;
    const r = drag.node.getBoundingClientRect();
    drag.dx = drag.startX - r.left;
    drag.dy = drag.startY - r.top;
    const ghost = drag.node.cloneNode(true);
    ghost.classList.add('ghost');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.removeAttribute('data-id');
    ghost.style.width = `${r.width}px`;
    ghost.style.height = `${r.height}px`;
    drag.ghost = ghost;
    drag.marker = doc.createElement('div');
    drag.marker.className = 'marker';
    doc.body.append(ghost, drag.marker);
    drag.node.classList.add('away');
    doc.documentElement.classList.add('dragging');
    onStart?.(drag.id);
    win.navigator.vibrate?.(12);
    follow();
    scrollLoop();
  }

  function follow() {
    drag.ghost.style.transform = `translate(${drag.x - drag.dx}px, ${drag.y - drag.dy}px) rotate(-2deg) scale(1.05)`;
    const all = zones();
    drag.target = dropTarget(drag.x, drag.y, all, drag.id);
    for (const z of board.querySelectorAll('[data-zone]')) z.classList.toggle('over', z.dataset.zone === drag.target?.zone);
    const zone = all.find((z) => z.id === drag.target?.zone);
    const cards = zone.cards.filter((c) => c.id !== drag.id);
    const next = cards[drag.target.index];
    const prev = cards[drag.target.index - 1];
    const style = drag.marker.style;
    if (!next && !prev) { style.display = 'none'; return; }
    const r = (next ?? prev).rect;
    style.display = '';
    style.transform = `translate(${next ? r.x - 6 : r.x + r.w + 3}px, ${r.y}px)`;
    style.height = `${r.h}px`;
  }

  function scrollLoop() {
    if (!drag?.live) return;
    const h = win.innerHeight;
    const push = drag.y < EDGE ? drag.y - EDGE : drag.y > h - EDGE ? drag.y - (h - EDGE) : 0;
    if (push) { win.scrollBy(0, push / 5); follow(); }
    drag.frame = win.requestAnimationFrame?.(scrollLoop);
  }

  function end(commit) {
    if (!drag) return;
    const d = drag;
    drag = null;
    win.clearTimeout(d.timer);
    win.cancelAnimationFrame?.(d.frame);
    if (!d.live) return;
    d.ghost.remove();
    d.marker.remove();
    d.node.classList.remove('away');
    doc.documentElement.classList.remove('dragging');
    for (const z of board.querySelectorAll('.over')) z.classList.remove('over');
    swallowClick = true;
    win.setTimeout(() => { swallowClick = false; }, 0);
    if (commit && d.target) onDrop(d.id, d.target.zone, d.target.index);
  }

  board.addEventListener('pointerdown', (e) => {
    const node = e.target.closest?.('.card');
    if (!node || e.button !== 0 || e.isPrimary === false || drag || isBusy?.()) return;
    drag = { id: node.dataset.id, node, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, live: false, touch: e.pointerType === 'touch', pointer: e.pointerId };
    if (drag.touch) drag.timer = win.setTimeout(() => drag && lift(), HOLD_MS);
  });
  win.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (!drag.live) {
      if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < SLOP) return;
      if (drag.touch) { end(false); return; } // finger moved before the hold: it is a scroll
      lift();
    } else follow();
  });
  win.addEventListener('pointerup', (e) => { if (drag && e.pointerId === drag.pointer) end(true); });
  win.addEventListener('pointercancel', (e) => { if (drag && e.pointerId === drag.pointer) end(false); });
  win.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drag?.live) { e.preventDefault(); end(false); } });
  // Stops the browser from scrolling once a card is held.
  board.addEventListener('touchmove', (e) => { if (drag?.live && e.cancelable) e.preventDefault(); }, { passive: false });
  board.addEventListener('contextmenu', (e) => { if (drag?.touch) e.preventDefault(); });
  board.addEventListener('dragstart', (e) => e.preventDefault());
  board.addEventListener('click', (e) => {
    if (swallowClick) { e.stopImmediatePropagation(); e.preventDefault(); swallowClick = false; }
  }, true);
}
