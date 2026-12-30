// One hue. Rank is contrast against the ground: S stands out most, D least.
// style.css repeats these values; test/theme.test.js keeps the two in step.
export const THEMES = {
  light: {
    ground: '#f2f6f1', card: '#fbfdfa', ink: '#10231b', muted: '#4c6157', line: '#c3d1c7',
    S: '#0f3d2e', A: '#2f6e54', B: '#74a68a', C: '#b0cebb', D: '#d5e4d8',
    letterS: '#e4f36b', letterA: '#f2f6f1', letterB: '#10231b', letterC: '#10231b', letterD: '#10231b',
    pick: '#e4f36b', onPick: '#10231b', up: '#c8261b', down: '#1b57c4', dock: '#10231b', onDock: '#f2f6f1',
  },
  dark: {
    ground: '#0b1411', card: '#14211c', ink: '#eaf3ec', muted: '#9db3a6', line: '#2b3d34',
    S: '#e4f36b', A: '#8fc3a4', B: '#578d70', C: '#2c5341', D: '#1a3329',
    letterS: '#0b1411', letterA: '#0b1411', letterB: '#0b1411', letterC: '#eaf3ec', letterD: '#eaf3ec',
    pick: '#e4f36b', onPick: '#10231b', up: '#ff8378', down: '#8ab4ff', dock: '#eaf3ec', onDock: '#0b1411',
  },
};
