// Hit testing shared by the page (DOM rects) and the canvas renderer.
// Rects are { x, y, w, h }.

const gap = (v, lo, size) => Math.max(lo - v, 0, v - (lo + size));

/**
 * zones: [{ id, rect, cards: [{ id, rect }] }] in reading order.
 * Returns the zone under (or nearest to) the point and the insert index,
 * ignoring the card being dragged.
 */
export function dropTarget(x, y, zones, dragged = null) {
  let best = null;
  for (const z of zones) {
    const d = Math.hypot(gap(x, z.rect.x, z.rect.w), gap(y, z.rect.y, z.rect.h));
    if (!best || d < best.d) best = { d, z };
  }
  if (!best) return null;
  const cards = best.z.cards.filter((c) => c.id !== dragged);
  let index = cards.findIndex(({ rect: r }) => y < r.y || (y <= r.y + r.h && x < r.x + r.w / 2));
  if (index < 0) index = cards.length;
  return { zone: best.z.id, index };
}
