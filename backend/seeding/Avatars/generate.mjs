// Generates the demo-seed avatars: 48 DiceBear "Open Peeps" (Pablo Stanley, CC0 1.0)
// rasterized to 256x256 PNG. Usage: node gen.mjs <output directory>
import { createAvatar } from '@dicebear/core';
import { openPeeps } from '@dicebear/open-peeps';
import { Resvg } from '@resvg/resvg-js';
import { writeFileSync } from 'node:fs';

const out = process.argv[2];
const backgrounds = ['dbeafe', 'fde68a', 'bbf7d0', 'fecaca', 'e9d5ff', 'fed7aa', 'cffafe', 'fbcfe8'];
const N = 48;
for (let i = 0; i < N; i++) {
  const svg = createAvatar(openPeeps, {
    seed: `orkyo-peep-${i}`,
    size: 256,
    backgroundColor: [backgrounds[i % backgrounds.length]],
  }).toString();
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: 256 } }).render().asPng();
  writeFileSync(`${out}/peep-${String(i).padStart(2, '0')}.png`, png);
}
console.log(`wrote ${N}`);
