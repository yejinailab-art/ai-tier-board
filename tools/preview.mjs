// Writes the README pictures from the sample board.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { renderBoard } from '../src/render.js';
import { sampleState } from '../src/sample.js';
import { registerFonts } from './fonts.mjs';

registerFonts();
const dir = new URL('../docs/', import.meta.url);
mkdirSync(dir, { recursive: true });
const state = sampleState(new Date(2026, 11, 25, 9).getTime());
for (const theme of ['light', 'dark']) {
  writeFileSync(new URL(`board-${theme}.png`, dir), renderBoard(createCanvas, state, { width: 810, theme }).toBuffer('image/png'));
}
