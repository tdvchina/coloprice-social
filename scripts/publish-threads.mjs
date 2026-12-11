// Threads @coloprice: publishes the next item of content/threads-queue.json (2 a day, threads-post.yml).
// Adapted from dreamview-site/scripts/social/publish-thread.mjs (the working @tdv.china publisher).
//
// content/threads-queue.json:
//   { "approved": true|false,                       ← file-level gate (Artem)
//     "items": [ { "id", "format", "text",           ← ≤500 chars, EN, no links
//                  "poll"?: ["A","B"],                  native poll, 2–4 options ≤25 chars, text posts only
//                  "image"?: "https://…jpg",            public URL
//                  "thread"?: [{ "text", "image"? }],   chain of self-replies (instead of text)
//                  "src": ["…"], "approved"?: bool } ] }
// State: content/threads-state.json — { [id]: { threadsId, partIds?, publishedAt, text } }
// Secrets: THREADS_ACCESS_TOKEN (required), THREADS_USER_ID (optional: read from /me).
// Guard: refuses to post unless the token belongs to THREADS_EXPECT_USERNAME (default "coloprice"),
// so a copied @tdv.china token can never post Coloprice content (or vice versa).
//
//   node scripts/publish-threads.mjs             # post the next unpublished approved item
//   node scripts/publish-threads.mjs --dry-run   # print it, send nothing (works without a token)
//   node scripts/publish-threads.mjs --check     # validate the queue only
//   node scripts/publish-threads.mjs --id=<id>
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT, loadEnv, parseArgs } from './lib/env.mjs';
import { safetyErrors } from './lib/rules.mjs';
import { notify } from './lib/telegram.mjs';

loadEnv();
const args = parseArgs();
const QUEUE_FILE = resolve(ROOT, 'content/threads-queue.json');
const STATE_FILE = resolve(ROOT, 'content/threads-state.json');
const API = 'https://graph.threads.net/v1.0';
const EXPECT = (process.env.THREADS_EXPECT_USERNAME || 'coloprice').toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function threadsItemErrors(it) {
  const e = [];
  const p = `${it.id || '(no id)'}: `;
  const parts = it.thread || [{ text: it.text, image: it.image }];
  if (!it.id) e.push(`${p}missing id`);
  for (const part of parts) {
    const t = String(part.text || '').trim();
    if (!t) e.push(`${p}empty text`);
    if (t.length > 500) e.push(`${p}text is ${t.length}/500 chars`);
    if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io)\b/i.test(t)) e.push(`${p}no links or bare domains (reach); sources go in "src"`);
    e.push(...safetyErrors(t, process.env, { prefix: p }));
    if (part.image && !/^https:\/\/.+\.jpe?g$/i.test(part.image)) e.push(`${p}image must be a public https .jpg URL`);
  }
  if (it.poll) {
    if (!Array.isArray(it.poll) || it.poll.length < 2 || it.poll.length > 4) e.push(`${p}poll needs 2–4 options`);
    else it.poll.forEach((o) => String(o).length > 25 && e.push(`${p}poll option "${o}" > 25 chars`));
    if (it.image || it.thread) e.push(`${p}poll only on a single text post`);
  }
  if (!Array.isArray(it.src) || !it.src.length) e.push(`${p}"src" must list where the numbers come from`);
  return e;
}

const q = JSON.parse(readFileSync(QUEUE_FILE, 'utf8'));
const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {};
const ids = new Set();
const errors = (q.items || []).flatMap((it) => {
  const e = threadsItemErrors(it);
  if (ids.has(it.id)) e.push(`${it.id}: duplicate id`);
  ids.add(it.id);
  return e;
});
const approved = (it) => (typeof it.approved === 'boolean' ? it.approved : Boolean(q.approved));
const left = (q.items || []).filter((it) => !state[it.id]);
console.log(`threads queue: ${q.items.length} items, ${left.length} unpublished, approved=${q.approved}`);
if (errors.length) {
  errors.forEach((e) => console.error('✗ ' + e));
  if (!args['dry-run']) await notify(`⚠️ Coloprice Threads: очередь не прошла проверки (${errors.length}) — ничего не опубликовано`).catch(() => {});
  process.exit(1);
}
if (args.check) process.exit(0);

const post = (q.items || []).find((it) => (args.id ? it.id === args.id : !state[it.id] && approved(it)));
if (!post) {
  console.log(args.id ? `✗ no item "${args.id}"` : '✓ nothing approved and unpublished');
  process.exit(args.id ? 1 : 0);
}
const parts = post.thread || [{ text: post.text, image: post.image, poll: post.poll }];
console.log(`→ ${post.id} (${post.format || '—'}), ${parts.length} part(s)`);
if (args['dry-run']) {
  parts.forEach((p, i) => console.log(`\n[${i + 1}/${parts.length}]${p.image ? ` 🖼 ${p.image}` : ''}\n${p.text}${p.poll ? `\n📊 ${p.poll.join(' | ')}` : ''}`));
  process.exit(0);
}
if (!approved(post)) {
  console.error(`✗ "${post.id}" is not approved`);
  process.exit(1);
}

const TOKEN = process.env.THREADS_ACCESS_TOKEN;
if (!TOKEN) {
  console.log('ℹ️ THREADS_ACCESS_TOKEN not set — account not connected yet, nothing posted');
  process.exit(0);
}

async function call(method, path, params) {
  const url = new URL(`${API}/${path}`);
  const init = { method };
  if (method === 'GET') {
    for (const [k, v] of Object.entries({ ...params, access_token: TOKEN })) url.searchParams.set(k, v);
  } else {
    init.headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
    init.body = new URLSearchParams({ ...params, access_token: TOKEN });
  }
  const res = await fetch(url, init);
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw new Error(`${path}: ${JSON.stringify(json.error || json)}`);
  return json;
}

let me;
try {
  me = await call('GET', 'me', { fields: 'id,username' });
} catch (e) {
  const expired = /"code":\s*190/.test(e.message);
  console.error('✗ token check failed: ' + e.message);
  await notify(expired
    ? '⚠️ Coloprice Threads: токен THREADS_ACCESS_TOKEN истёк. Новый: developers.facebook.com → приложение Threads → User Token Generator → @coloprice, затем gh secret set THREADS_ACCESS_TOKEN -R tdvchina/coloprice-social'
    : `⚠️ Coloprice Threads: проверка токена не прошла — ${e.message.slice(0, 300)}`).catch(() => {});
  process.exit(1);
}
if (String(me.username).toLowerCase() !== EXPECT) {
  console.error(`✗ token belongs to @${me.username}, expected @${EXPECT} — refusing to post`);
  await notify(`⛔ Coloprice Threads: токен от @${me.username}, а не @${EXPECT} — публикация остановлена`).catch(() => {});
  process.exit(1);
}
const USER = process.env.THREADS_USER_ID || me.id;

// Reconcile: never repost if the publish succeeded but the state commit didn't.
const recent = await call('GET', `${USER}/threads`, { fields: 'id,text,timestamp', limit: '30' });
const norm = (t) => String(t || '').slice(0, 500).replace(/\s+/g, ' ').trim();
const dupe = (recent.data || []).find((r) => norm(r.text) === norm(parts[0].text) && Date.now() - Date.parse(r.timestamp) < 72 * 36e5);
if (dupe) {
  state[post.id] = { threadsId: dupe.id, publishedAt: dupe.timestamp, text: norm(parts[0].text) };
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
  console.log(`✓ already published (${dupe.id}) — state recovered, no duplicate`);
  process.exit(0);
}

async function publishPart({ text, image, poll }, replyTo) {
  const params = image ? { media_type: 'IMAGE', image_url: image, text } : { media_type: 'TEXT', text };
  if (replyTo) params.reply_to_id = replyTo;
  let container;
  if (poll?.length >= 2 && !image) {
    const keys = ['option_a', 'option_b', 'option_c', 'option_d'];
    try {
      container = await call('POST', `${USER}/threads`, { ...params, poll_attachment: JSON.stringify(Object.fromEntries(poll.map((o, i) => [keys[i], o]))) });
    } catch (e) {
      console.log(`  ⚠️ poll rejected (${e.message.slice(0, 160)}) — posting options as text`);
      params.text = `${text}\n\n${poll.map((o, i) => `${'ABCD'[i]}) ${o}`).join('\n')}`.slice(0, 500);
    }
  }
  container ??= await call('POST', `${USER}/threads`, params);
  await sleep(image ? 15000 : 4000);
  return (await call('POST', `${USER}/threads_publish`, { creation_id: container.id })).id;
}

const partIds = [];
try {
  for (let i = 0; i < parts.length; i++) {
    partIds.push(await publishPart(parts[i], partIds.at(-1)));
    console.log(`  ✓ part ${i + 1}/${parts.length}: ${partIds.at(-1)}`);
    if (i < parts.length - 1) await sleep(6000);
  }
} finally {
  if (partIds.length) {
    state[post.id] = {
      threadsId: partIds[0],
      ...(partIds.length > 1 ? { partIds } : {}),
      publishedAt: new Date().toISOString(),
      format: post.format,
      text: parts.map((p) => p.text).join(' ').slice(0, 600),
    };
    writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
    console.log(`✓ Published ${post.id} (${partIds.length}/${parts.length} parts)`);
  }
}
let link = '';
try {
  link = (await call('GET', partIds[0], { fields: 'permalink' })).permalink || '';
} catch {}
await notify(`🧵 Coloprice Threads: ${norm(parts[0].text).slice(0, 140)}${link ? `\n${link}` : ''}`).catch(() => {});
