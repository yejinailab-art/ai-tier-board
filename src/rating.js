// Bradley-Terry ratings from pairwise votes.
//
// P(i beats j) = s(t_i - t_j), s = logistic. Each card also plays a weak
// virtual opponent of strength 0 (PRIOR wins and PRIOR losses). That keeps an
// unbeaten card finite, joins unconnected groups, and makes the mean of
// p = s(t) exactly 0.5 at the optimum, so p reads as "chance to beat an
// average card on this board".

export const PRIOR = 0.5;
export const MIN_VOTES = 3;
/** Lower bound of p for each tier; anything below is D. */
export const CUTS = [['S', 0.8], ['A', 0.6], ['B', 0.4], ['C', 0.2], ['D', 0]];
/** A placed card leaves its tier only when p is past the border by this much. */
export const MARGIN = 0.03;

const sigmoid = (x) => 1 / (1 + Math.exp(-x));

export function tierFor(p, current = null) {
  const i = CUTS.findIndex(([t]) => t === current);
  if (i >= 0) {
    const low = CUTS[i][1];
    const high = i === 0 ? 1 : CUTS[i - 1][1];
    if (p >= low - MARGIN && p < high + MARGIN) return current;
  }
  return CUTS.find(([, low]) => p >= low)[0];
}

/** Cholesky factor of a symmetric positive definite matrix (row arrays). */
function cholesky(m) {
  const n = m.length;
  const l = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = m[i][j];
      for (let k = 0; k < j; k++) s -= l[i][k] * l[j][k];
      l[i][j] = i === j ? Math.sqrt(s) : s / l[j][j];
    }
  }
  return l;
}

function solve(l, b) {
  const n = l.length;
  const x = Float64Array.from(b);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < i; k++) x[i] -= l[i][k] * x[k];
    x[i] /= l[i][i];
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) x[i] -= l[k][i] * x[k];
    x[i] /= l[i][i];
  }
  return x;
}

/**
 * Fit all cards. `wins` maps "winner>loser" to a count.
 * Returns { id: { theta, se, p, votes, wins, low, high } } where low..high is
 * the tier range covered by a 90 % interval around theta.
 */
export function ratings(ids, wins) {
  const n = ids.length;
  const at = new Map(ids.map((id, i) => [id, i]));
  const games = Array.from({ length: n }, () => new Float64Array(n));
  const won = new Float64Array(n);
  const played = new Float64Array(n);
  for (const key in wins) {
    const [a, b] = key.split('>');
    const i = at.get(a);
    const j = at.get(b);
    if (i === undefined || j === undefined) continue;
    const c = wins[key];
    games[i][j] += c; games[j][i] += c;
    won[i] += c; played[i] += c; played[j] += c;
  }

  const theta = new Float64Array(n);
  const derive = () => {
    const grad = new Float64Array(n);
    const hess = Array.from({ length: n }, () => new Float64Array(n));
    for (let i = 0; i < n; i++) {
      const p0 = sigmoid(theta[i]);
      grad[i] = won[i] + PRIOR - 2 * PRIOR * p0;
      hess[i][i] += 2 * PRIOR * p0 * (1 - p0);
      for (let j = 0; j < n; j++) {
        const g = games[i][j];
        if (!g) continue;
        const p = sigmoid(theta[i] - theta[j]);
        grad[i] -= g * p;
        hess[i][i] += g * p * (1 - p);
        hess[i][j] -= g * p * (1 - p);
      }
    }
    return { grad, factor: n ? cholesky(hess) : [] };
  };

  // Newton steps on a concave function; the step is capped to stay stable.
  let state = derive();
  for (let round = 0; round < 100 && n; round++) {
    const step = solve(state.factor, state.grad);
    const biggest = step.reduce((m, s) => Math.max(m, Math.abs(s)), 0);
    const scale = Math.min(1, 1.5 / (biggest || 1));
    for (let i = 0; i < n; i++) theta[i] += scale * step[i];
    state = derive();
    if (biggest < 1e-10) break;
  }

  const out = {};
  for (let i = 0; i < n; i++) {
    const unit = new Float64Array(n);
    unit[i] = 1;
    const se = Math.sqrt(solve(state.factor, unit)[i]);
    out[ids[i]] = {
      theta: theta[i],
      se,
      p: sigmoid(theta[i]),
      votes: played[i],
      wins: won[i],
      low: tierFor(sigmoid(theta[i] - 1.645 * se)),
      high: tierFor(sigmoid(theta[i] + 1.645 * se)),
    };
  }
  return out;
}

/**
 * Next pair to ask: start from a card with the fewest votes, so no card is
 * starved, then take the opponent whose result is least certain and least asked.
 */
export function pickPair(ids, wins, rng, last = null) {
  if (ids.length < 2) return null;
  const fit = ratings(ids, wins);
  const best = (list, score) => list.map((id) => [score(id), id]).reduce((a, b) => (b[0] > a[0] ? b : a))[1];
  const first = best(ids, (id) => -fit[id].votes + rng() * 0.9);
  const met = (id) => (wins[`${first}>${id}`] ?? 0) + (wins[`${id}>${first}`] ?? 0);
  let rivals = ids.filter((id) => id !== first);
  if (rivals.length > 1 && last?.includes(first)) rivals = rivals.filter((id) => !last.includes(id));
  const second = best(rivals, (id) => {
    const p = sigmoid(fit[first].theta - fit[id].theta);
    return ((p * (1 - p)) / (1 + met(id))) * (0.8 + 0.4 * rng());
  });
  return rng() < 0.5 ? [first, second] : [second, first];
}
