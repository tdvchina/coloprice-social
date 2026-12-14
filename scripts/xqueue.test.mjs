import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderCard } from './lib/xcards.mjs';
import { readFileSync } from 'node:fs';
import { pickDue, itemErrors, queueErrors, tweetBody, dueAt } from './lib/xqueue.mjs';

const it = (id, date, slot, extra = {}) => ({ id, date, slot, text: `Post ${id}`, src: ['x'], ...extra });
const at = (s) => new Date(`${s}+07:00`);

test('dueAt reads the slot as Asia/Bangkok', () => {
  assert.equal(new Date(dueAt(it('a', '2026-12-14', '20:30'))).toISOString(), '2026-12-14T13:30:00.000Z');
});

test('nothing goes out until the queue is approved', () => {
  const q = { approved: false, items: [it('a', '2026-12-14', '07:30')] };
  const r = pickDue(q, {}, at('2026-12-14T08:00:00'));
  assert.equal(r.item, undefined);
  assert.match(r.idle, /await approval/);
  assert.equal(pickDue({ ...q, approved: true }, {}, at('2026-12-14T08:00:00')).item.id, 'a');
  // per-item override wins
  q.items[0].approved = true;
  assert.equal(pickDue(q, {}, at('2026-12-14T08:00:00')).item.id, 'a');
});

test('picks the earliest due, never a future one, accepts 10 min early', () => {
  const q = { approved: true, items: [it('b', '2026-12-14', '20:30'), it('a', '2026-12-14', '07:30')] };
  assert.equal(pickDue(q, {}, at('2026-12-14T07:21:00')).item.id, 'a');
  assert.equal(pickDue(q, {}, at('2026-12-14T07:00:00')).item, undefined);
  assert.equal(pickDue(q, { a: { postedAt: '2026-12-14T00:31:00Z', bangkokDate: '2026-12-14' } }, at('2026-12-14T12:00:00')).item, undefined);
});

test('too-late items are skipped, not posted', () => {
  const q = { approved: true, items: [it('old', '2026-12-13', '07:30'), it('now', '2026-12-14', '20:30')] };
  const r = pickDue(q, {}, at('2026-12-14T20:31:00'));
  assert.deepEqual(r.skip.map((s) => s[0]), ['old']);
  assert.equal(r.item.id, 'now');
});

test('daily cap and minimum gap', () => {
  const q = { approved: true, items: [it('d', '2026-12-14', '23:30')] };
  const posted = (n) => Object.fromEntries([...Array(n)].map((_, i) => [`p${i}`, { postedAt: `2026-12-14T0${i}:00:00Z`, bangkokDate: '2026-12-14' }]));
  assert.match(pickDue(q, posted(3), at('2026-12-14T23:31:00')).blocked, /perDay 3/);
  assert.match(pickDue(q, { p: { postedAt: '2026-12-14T16:00:00Z', bangkokDate: '2026-12-14' } }, at('2026-12-14T23:31:00')).blocked, /minHoursBetween/);
});

test('item checks: length, links, sources, polls, safety', () => {
  assert.deepEqual(itemErrors(it('ok', '2026-12-14', '07:30')), []);
  assert.match(itemErrors(it('l', '2026-12-14', '07:30', { text: 'see coloprice.com' })).join(), /no links/);
  assert.match(itemErrors(it('s', '2026-12-14', '07:30', { src: [] })).join(), /src/);
  assert.match(itemErrors(it('n', '2026-12-14', '07:30', { text: 'x'.repeat(281) })).join(), /281\/280/);
  assert.match(itemErrors(it('p', '2026-12-14', '07:30', { poll: { options: ['only one'] } })).join(), /2–4 options/);
  assert.match(itemErrors(it('i', '2026-12-14', '07:30', { text: 'Strong buy on this REIT' })).join(), /investment advice/);
});

test('quote posts and @mentions are refused (X API tier, automation rules)', () => {
  assert.match(itemErrors(it('q', '2026-12-14', '10:30', { quote: '2115753065588400427' })).join(), /not available on our X API tier/);
  assert.match(itemErrors(it('m', '2026-12-14', '10:30', { text: 'What is the price, @elonmusk?' })).join(), /no @mentions/);
});

test('poll body', () => {
  assert.deepEqual(tweetBody(it('p', '2026-12-14', '07:30', { poll: { options: ['A', 'B'] } })), { text: 'Post p', poll: { options: ['A', 'B'], duration_minutes: 1440 } });
});

test('content/x-queue.json passes every check', () => {
  const q = JSON.parse(readFileSync(new URL('../content/x-queue.json', import.meta.url), 'utf8'));
  assert.deepEqual(queueErrors(q, { env: {} }), []);
});

test('every card in the queue renders without overflow', () => {
  const q = JSON.parse(readFileSync(new URL('../content/x-queue.json', import.meta.url), 'utf8'));
  for (const i of q.items.filter((x) => x.card)) assert.deepEqual(renderCard(i.card).issues, [], i.id);
  assert.match(renderCard({ type: 'stat', figure: '1', label: 'x' }).issues.join(), /source/);
});
