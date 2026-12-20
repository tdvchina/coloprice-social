// Runway of content/x-queue.json for the auto-writer (x-queue-writer.yml) and humans.
//   node scripts/xqueue-status.mjs            # prints runway, last dates per slot, last 12 texts
//   node scripts/xqueue-status.mjs --check    # + queueErrors → exit 1 on any error
// GitHub output (when $GITHUB_OUTPUT is set): runway_days, last_date, next_date, errors, approved
import { readFileSync, appendFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { queueErrors } from './lib/xqueue.mjs';
import { bangkokDate } from './lib/env.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const q = JSON.parse(readFileSync(resolve(ROOT, 'content/x-queue.json'), 'utf8'));
const SLOTS = ['07:30', '10:30', '20:30', '23:30'];
const today = bangkokDate();
const items = q.items || [];

// first (date, slot) without an item, looking 14 days ahead → the queue's real runway
const has = new Set(items.map((i) => `${i.date} ${i.slot}`));
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
// start at tomorrow, or at the queue's first date if it starts later (a deliberate launch date)
const firstItem = items.map((i) => i.date).sort()[0] || today;
const start = firstItem > addDays(today, 1) ? firstItem : addDays(today, 1);
const missing = [];
for (let n = 0; n < 14; n++) for (const s of SLOTS) if (!has.has(`${addDays(start, n)} ${s}`)) missing.push(`${addDays(start, n)} ${s}`);
const firstGap = missing[0]?.slice(0, 10) || addDays(start, 14);
const days = Math.round((Date.parse(firstGap) - Date.parse(today)) / 864e5) - 1;
const lastDate = addDays(firstGap, -1);
const next = firstGap;
const bySlot = Object.fromEntries(SLOTS.map((s) => [s, items.filter((i) => i.slot === s).map((i) => i.date).sort().at(-1) || '—']));
console.log(`today ${today} · queue ${items.length} items · approved=${q.approved}`);
console.log(`last date per slot: ${SLOTS.map((s) => `${s} → ${bySlot[s]}`).join(', ')}`);
console.log(`runway: ${days} day(s), all 4 slots filled through ${lastDate}`);
console.log(`empty slots in the next 14 days (${missing.length}): ${missing.slice(0, 16).join(', ')}${missing.length > 16 ? ' …' : ''}`);
const series = {};
items.filter((i) => i.date >= today).forEach((i) => (series[i.series] = (series[i.series] || 0) + 1));
console.log('upcoming by series:', JSON.stringify(series));
console.log('\nlast 12 items (do not repeat these angles):');
items.slice(-12).forEach((i) => console.log(`- ${i.id} [${i.series}/${i.format}] ${String(i.text).replace(/\n+/g, ' ').slice(0, 120)}`));

const errs = process.argv.includes('--check') ? queueErrors(q) : [];
errs.forEach((e) => console.error('✗ ' + e));
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `runway_days=${days}\nlast_date=${lastDate}\nnext_date=${next}\nerrors=${errs.length}\napproved=${q.approved === true}\n`);
}
if (errs.length) process.exit(1);
