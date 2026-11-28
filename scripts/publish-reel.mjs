// Publishes the next DUE Reel (video) to Instagram (Graph API, REELS flow):
//   REELS container (video_url) -> wait until FINISHED -> media_publish.
// Reels take the same daily slot as carousels: they share content/state.json → published
// and config/limits.json perDay, so on a reel day the carousel publisher finds the limit reached.
//
//   node scripts/publish-reel.mjs --dry-run      # full check, prints URL + caption, no API writes
//   node scripts/publish-reel.mjs                # publish the next due reel (date <= today, lowest order)
//   node scripts/publish-reel.mjs --wait         # poll the video URL up to 10 min (fresh push)
//   node scripts/publish-reel.mjs --slug=<slug>  # publish a specific one (still respects the daily limit)
//   node scripts/publish-reel.mjs --no-notify
//
// Queue: content/reels/*.json — { slug, order, date (Asia/Bangkok YYYY-MM-DD, earliest day to post),
//   status: "ready", video: "reels/<file>.mp4" (repo path), topic, caption, hashtags[3..5], thumbOffsetMs? }
// Series rule: reels go out strictly by "order" — an earlier unpublished reel always goes first,
// so an episode never airs before the one that announces it.
// Video hosting: jsDelivr pinned to the commit that added the file (immutable, served as video/mp4):
//   https://cdn.jsdelivr.net/gh/tdvchina/coloprice-social@<sha>/<video>   (override: REELS_BASE_URL)
// In GitHub Actions writes published=true|false to $GITHUB_OUTPUT.
import { readFile, readdir, writeFile, appendFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, STATE_FILE, loadEnv, parseArgs, bangkokDate } from './lib/env.mjs';
import { loadState } from './validate-carousel.mjs';
import { notify as tg } from './lib/telegram.mjs';

loadEnv();
const args = parseArgs();
const DRY = Boolean(args['dry-run']);
const notify = args['no-notify'] || DRY ? async (m) => console.log(`  (telegram skipped) ${m}`) : tg;
const today = bangkokDate();
const REELS_DIR = resolve(ROOT, 'content/reels');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const output = async (published) => {
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `published=${published}\n`);
};
async function fail(msg, { alert } = {}) {
  console.error(`✗ ${msg}`);
  if (alert) await notify(alert);
  await output(false);
  process.exit(1);
}

// ── state + daily guard (same rule as publish.mjs) ──
const state = await loadState();
state.published ||= {};
const saveState = () => writeFile(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
const limits = JSON.parse(await readFile(new URL('../config/limits.json', import.meta.url), 'utf8'));
const inBurst = Boolean(limits.burst?.until && today <= limits.burst.until);
const maxToday = inBurst ? limits.burst.perDay : limits.perDay;
const todays = Object.values(state.published).filter((p) => p.bangkokDate === today).length;
if (todays >= maxToday) {
  console.log(`✓ daily limit reached (${todays}/${maxToday} on ${today}), no reel today`);
  await output(false);
  process.exit(0);
}

// ── pick: lowest order among unpublished ready reels; it must be due ──
if (!existsSync(REELS_DIR)) {
  console.log('✓ no content/reels/ — nothing to do');
  await output(false);
  process.exit(0);
}
const reels = [];
for (const f of (await readdir(REELS_DIR)).filter((x) => x.endsWith('.json')).sort()) {
  reels.push({ file: f, def: JSON.parse(await readFile(resolve(REELS_DIR, f), 'utf8')) });
}
const pending = reels
  .filter(({ def }) => def.status === 'ready' && !state.published[def.slug])
  .sort((a, b) => (a.def.order ?? 999) - (b.def.order ?? 999));
let pick = args.slug ? reels.find((r) => r.def.slug === args.slug) : pending[0];
if (args.slug && !pick) await fail(`no reel with slug "${args.slug}"`);
if (!pick) {
  console.log('✓ no unpublished reels');
  await output(false);
  process.exit(0);
}
const def = pick.def;
if (state.published[def.slug]) await fail(`"${def.slug}" already published (${state.published[def.slug].permalink || state.published[def.slug].id})`);
if (!args.slug && def.date && def.date > today) {
  console.log(`✓ next reel "${def.slug}" is due ${def.date} (today ${today}) — carousel day`);
  await output(false);
  process.exit(0);
}
if (args.slug && pending[0] && pending[0].def.slug !== def.slug && (pending[0].def.order ?? 999) < (def.order ?? 999)) {
  await fail(`"${pending[0].def.slug}" (order ${pending[0].def.order}) must go out before "${def.slug}" — series order`);
}

// ── validate ──
const errs = [];
const caption = [def.caption, (def.hashtags || []).join(' ')].filter(Boolean).join('\n\n');
if (!def.slug || !/^[a-z0-9-]+$/.test(def.slug)) errs.push('slug: lowercase a-z0-9-');
if (!def.video || !/\.mp4$/i.test(def.video)) errs.push('video: repo path to an .mp4');
if (!def.caption || def.caption.length < 40) errs.push('caption: missing or too short');
if (caption.length > 2200) errs.push(`caption: ${caption.length} chars > 2200`);
const tags = def.hashtags || [];
if (tags.length < 3 || tags.length > 5) errs.push(`hashtags: 3–5, got ${tags.length}`);
if (/google\.com\/url/i.test(caption)) errs.push('caption contains a google.com/url redirect');
const deny = String(process.env.CONTENT_DENYLIST || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
for (const w of deny) if (caption.toLowerCase().includes(w)) errs.push(`caption contains a denylisted term`);
const local = def.video ? resolve(ROOT, def.video) : '';
if (def.video && !existsSync(local)) errs.push(`${def.video} not found in the repo`);
else if (def.video) {
  const mb = (await stat(local)).size / 1048576;
  if (mb > 95) errs.push(`${def.video} is ${mb.toFixed(0)} MB — keep reels under 95 MB (jsDelivr/GitHub limits)`);
}
if (errs.length) {
  errs.forEach((e) => console.error('  - ' + e));
  await fail(`reel "${def.slug}" fails validation (${errs.length})`, { alert: `⚠️ Coloprice IG: Reel ${def.slug} не прошёл проверку (${errs.length}) — публикация отменена` });
}

// ── public URL ──
let url;
if (process.env.REELS_BASE_URL) url = `${process.env.REELS_BASE_URL.replace(/\/$/, '')}/${def.video}`;
else {
  let sha = '';
  try {
    sha = execFileSync('git', ['log', '-1', '--format=%H', '--', def.video], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {}
  if (!sha) await fail(`${def.video} is not committed yet — commit and push it first`);
  url = `https://cdn.jsdelivr.net/gh/tdvchina/coloprice-social@${sha}/${def.video}`;
}
async function probe(u) {
  try {
    const r = await fetch(u, { method: 'HEAD' });
    const ct = r.headers.get('content-type') || '';
    if (!r.ok) return `HTTP ${r.status}`;
    if (!/video\/mp4/i.test(ct)) return `content-type ${ct || 'none'}`;
    return null;
  } catch (e) {
    return e.message;
  }
}
const deadline = Date.now() + (args.wait ? 10 * 60_000 : 0);
for (;;) {
  const problem = await probe(url);
  if (!problem) break;
  if (Date.now() >= deadline) await fail(`video not publicly fetchable: ${url} — ${problem}`, { alert: `⚠️ Coloprice IG: видео ${def.slug} недоступно по ссылке (${problem}) — публикация отменена` });
  console.log(`  … waiting for ${url} (${problem})`);
  await sleep(20_000);
}
console.log(`→ Reel "${def.slug}" (order ${def.order}, due ${def.date || 'now'})\n  ${url}`);

if (DRY) {
  console.log('\n— DRY RUN —\nCaption:\n' + caption);
  await output(false);
  process.exit(0);
}

// ── Graph API ──
const HOST = process.env.IG_GRAPH_HOST || 'graph.facebook.com';
const GRAPH = `https://${HOST}/${process.env.GRAPH_API_VERSION || 'v23.0'}`;
const igUser = process.env.IG_USER_ID;
const token = process.env.IG_ACCESS_TOKEN;
if (!igUser || !token) await fail('missing IG_USER_ID / IG_ACCESS_TOKEN — see SETUP.md', { alert: '⚠️ Coloprice IG: не заданы IG_USER_ID/IG_ACCESS_TOKEN — Reel не опубликован' });

class GraphError extends Error {}
async function api(path, { method = 'GET', params = {} } = {}) {
  const u = new URL(`${GRAPH}/${path}`);
  const all = { ...params, access_token: token };
  let res;
  if (method === 'GET') {
    for (const [k, v] of Object.entries(all)) u.searchParams.set(k, v);
    res = await fetch(u);
  } else {
    res = await fetch(u, { method, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(all) });
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    const e = json.error || {};
    const err = new GraphError(`${method} /${path}: ${e.message || res.status} (code ${e.code ?? '?'}${e.error_subcode ? `/${e.error_subcode}` : ''})`);
    err.code = e.code;
    throw err;
  }
  return json;
}
const firstLine = (s) => String(s || '').split('\n')[0].trim();
async function findExisting() {
  const j = await api(`${igUser}/media`, { params: { fields: 'id,caption,permalink,timestamp', limit: '10' } }).catch(() => ({ data: [] }));
  return (j.data || []).find((m) => firstLine(m.caption) === firstLine(caption) && Date.now() - Date.parse(m.timestamp) < 36 * 3600_000);
}
function record(id, permalink) {
  state.published[def.slug] = {
    id,
    permalink: permalink || null,
    format: 'reel',
    topic: def.topic,
    publishedAt: new Date().toISOString(),
    bangkokDate: today,
    mentionsDomain: /coloprice\.com/i.test(def.caption),
  };
  return saveState();
}

try {
  const existing = await findExisting();
  if (existing) {
    await record(existing.id, existing.permalink);
    console.log(`✓ already on Instagram (${existing.permalink}) — state repaired, not re-posting`);
    await output(true);
    process.exit(0);
  }
  const params = { media_type: 'REELS', video_url: url, caption, share_to_feed: 'true' };
  if (def.thumbOffsetMs != null) params.thumb_offset = String(def.thumbOffsetMs);
  const c = await api(`${igUser}/media`, { method: 'POST', params });
  console.log(`  container ${c.id} — waiting for Instagram to process the video`);
  let ok = false;
  for (let i = 0; i < 72; i++) {
    const j = await api(c.id, { params: { fields: 'status_code,status' } });
    if (j.status_code === 'FINISHED') { ok = true; break; }
    if (j.status_code === 'ERROR' || j.status_code === 'EXPIRED') throw new GraphError(`container ${c.id}: ${j.status_code} ${j.status || ''}`);
    await sleep(10_000);
  }
  if (!ok) throw new GraphError(`container ${c.id} not ready after 12 min`);
  const pub = await api(`${igUser}/media_publish`, { method: 'POST', params: { creation_id: c.id } });
  await record(pub.id, null);
  const info = await api(pub.id, { params: { fields: 'permalink' } }).catch(() => ({}));
  if (info.permalink) await record(pub.id, info.permalink);
  console.log(`✓ published: ${info.permalink || pub.id}`);
  await notify(`🎬 Coloprice IG: опубликован Reel «${def.topic}» — ${info.permalink || pub.id}`);
  await output(true);
} catch (e) {
  let alert = `⚠️ Coloprice IG: ошибка публикации Reel ${def.slug}: ${e.message}`;
  if (e.code === 190) alert = '⚠️ Coloprice IG: IG_ACCESS_TOKEN недействителен (code 190). Выпустить новый токен System User и обновить секрет: gh secret set IG_ACCESS_TOKEN -R tdvchina/coloprice-social';
  else if (e.code === 200 || e.code === 10) alert = `⛔ Coloprice IG: Meta отказала в доступе (code ${e.code}) — проверить права токена (нужен instagram_content_publish)`;
  await fail(e.message, { alert });
}
