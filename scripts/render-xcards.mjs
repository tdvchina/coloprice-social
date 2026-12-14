// Renders item.card of content/x-queue.json → assets/x-cards/<id>.jpg and sets item.image + item.alt.
//   node scripts/render-xcards.mjs             # queue items that have a card but no image file yet
//   node scripts/render-xcards.mjs --all       # re-render every card
//   node scripts/render-xcards.mjs --id=<id>   # one
// Exits 1 (and leaves that item without an image) when text does not fit. Card spec: scripts/lib/xcards.mjs
import sharp from 'sharp';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderCard, cardAlt } from './lib/xcards.mjs';
import { parseArgs } from './lib/env.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = resolve(ROOT, 'content/x-queue.json');
const args = parseArgs();
const q = JSON.parse(await readFile(FILE, 'utf8'));
let n = 0;
let bad = 0;
for (const it of q.items || []) {
  if (!it.card || (args.id && it.id !== args.id)) continue;
  const rel = `assets/x-cards/${it.id}.jpg`;
  if (!args.all && !args.id && it.image && existsSync(resolve(ROOT, it.image))) continue;
  const { svg, issues } = renderCard(it.card);
  if (issues.length) {
    bad++;
    console.error(`✗ ${it.id}: ${issues.join('; ')}`);
    continue;
  }
  await sharp(Buffer.from(svg)).jpeg({ quality: 92, mozjpeg: true, chromaSubsampling: '4:4:4' }).toFile(resolve(ROOT, rel));
  it.image = rel;
  it.alt = cardAlt(it.card);
  n++;
}
await writeFile(FILE, JSON.stringify(q, null, 2) + '\n');
console.log(`✓ ${n} card(s) rendered${bad ? `, ${bad} failed` : ''}`);
if (bad) process.exit(1);
