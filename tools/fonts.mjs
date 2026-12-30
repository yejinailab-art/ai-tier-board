// Register Pretendard (OFL) from the npm package for Node rendering.
import { fileURLToPath } from 'node:url';
import { GlobalFonts } from '@napi-rs/canvas';

export function registerFonts() {
  for (const w of ['Medium', 'SemiBold', 'Bold', 'ExtraBold', 'Black']) {
    const file = fileURLToPath(import.meta.resolve(`pretendard/dist/public/static/Pretendard-${w}.otf`));
    if (!GlobalFonts.registerFromPath(file, 'Pretendard')) throw new Error(`Font not loaded: ${w}`);
  }
}
