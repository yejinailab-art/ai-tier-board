// Placeholder board. Names, reviews and ranks are invented for the demo and
// say nothing about any real model.
import { emptyState, reduce } from './state.js';

const DAY = 86_400_000;

const CARDS = [
  ['모델 가', '예시 의견: 긴 글을 차분하게 정리한다.', 'A'],
  ['모델 나', '예시 의견: 답이 빠르지만 가끔 건너뛴다.', 'S'],
  ['모델 다', '예시 의견: 표와 숫자를 잘 다룬다.', 'B'],
  ['모델 라', '예시 의견: 설명이 친절한 편이다.', 'B'],
  ['모델 마', '예시 의견: 짧은 메모에 알맞다.', 'C'],
  ['모델 바', '예시 의견: 말투가 들쭉날쭉하다.', 'D'],
  ['모델 사', '예시 의견: 아직 써 보는 중.', 'review'],
  ['모델 아', '예시 의견: 아직 써 보는 중.', 'review'],
  ['모델 자', '예시 의견: 아직 써 보는 중.', 'review'],
  ['모델 차', '예시 의견: 이제 쓰지 않는다.', 'retired'],
];

/** `now` in ms; the invented history covers the days before it. */
export function sampleState(now) {
  let s = emptyState();
  for (const [name, review, to] of CARDS) s = reduce(s, { type: 'add', name, review, to, sample: true, at: now - 6 * DAY });
  s = reduce(s, { type: 'move', id: 'k3', to: 'A', at: now - 4 * DAY });
  s = reduce(s, { type: 'move', id: 'k5', to: 'D', at: now - 3 * DAY });
  s = reduce(s, { type: 'move', id: 'k6', to: 'C', at: now - 2 * DAY });
  return s;
}

export const hasSample = (state) => Object.values(state.cards).some((c) => c.sample);
