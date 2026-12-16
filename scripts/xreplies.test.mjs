import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queries, parseTargets, groupOf, replyErrors, evalCalc, parseAnswer, digest, intentUrl, isPolitical } from './lib/xreplies.mjs';

const facts = ['NVIDIA GB200: on-demand median $13.25/GPU-hr, 1-year contract $10.58'];
const post = { id: '1', author: 'a', views: 120000, text: 'First batch of 550k GB200s goes online' };
const ok = { id: '1', about_ru: 'x', reply_ru: 'y', reply: 'At a 1-year rate of $10.58 per GPU-hour, that batch would rent for about $5.8M an hour.', calc: [{ value: 5.8, expr: '550000 * 10.58 / 1e6' }] };

test('sourced and calculated numbers pass', () => assert.deepEqual(replyErrors(ok, post, facts, {}), []));
test('invented numbers, wrong maths, links, mentions and politics are refused', () => {
  const bad = (p) => replyErrors({ ...ok, ...p }, post, facts, {}).join();
  assert.match(bad({ reply: 'That is $99 an hour.', calc: [] }), /without a source: 99/);
  assert.match(bad({ calc: [{ value: 9, expr: '550000 * 10.58 / 1e6' }] }), /not 9/);
  assert.match(bad({ calc: [{ value: 5.8, expr: '777 * 10.58' }] }), /unsourced 777/);
  assert.match(bad({ reply: 'See coloprice.com: $10.58' }), /link/);
  assert.match(bad({ reply: '@elonmusk $10.58' }), /@mention/);
  assert.match(bad({ reply: 'Trump would pay $10.58' }), /politics/);
});
test('calc accepts arithmetic only', () => {
  assert.equal(evalCalc('2 * 3'), 6);
  assert.equal(evalCalc('process.exit(1)'), null);
});
test('answer parsing, politics filter, digest', () => {
  assert.equal(parseAnswer('```json\n[{"id":"1"}]\n```').length, 1);
  assert.ok(isPolitical('Democrats want a ban') && !isPolitical('New H100 cluster'));
  assert.match(intentUrl('1', 'a & b'), /in_reply_to=1&text=a%20%26%20b/);
  const m = digest(Array(10).fill({ ...ok, post }));
  assert.equal(m.length, 2);
  m.forEach((t) => assert.ok(t.replace(/<[^>]+>/g, '').length < 4000));
});
test('search queries fit the 512-character limit', () => queries().forEach((x) => assert.ok(x.query.length <= 512, String(x.query.length))));
test('watched accounts come from the secret, bad input never echoes it', () => {
  const t = parseTargets('{"client":["@Acme_1"],"partner":["Beta"],"other":["zzz"]}');
  assert.deepEqual(t, { client: ['Acme_1'], partner: ['Beta'] });
  assert.equal(queries(t).length, 4);
  assert.match(queries(t)[0].query, /^\(from:Acme_1\) lang:en/);
  assert.equal(groupOf(t, 'acme_1'), 'client');
  assert.equal(groupOf(t, 'nobody'), null);
  assert.deepEqual(parseTargets(''), {});
  assert.throws(() => parseTargets('{"client":["bad handle"]}'), (e) => !e.message.includes('bad handle"'));
  assert.throws(() => parseTargets('{secret'), /^Error: X_TARGETS is not valid JSON$/);
  assert.match(digest([{ ...ok, post: { ...post, group: 'client' } }])[0], /возможный клиент/);
});
