// Native X posts from content/x-queue.json (not carousel cross-posts). Pure functions, no network.
// publish-x.mjs --queue posts what pickDue() returns; tests: scripts/xqueue.test.mjs.
//
// content/x-queue.json:
//   { "approved": false,            ← file-level gate: nothing goes out until Artem approves the queue
//     "items": [ { "id": "cp-d01-2030",
//                  "date": "2026-12-14", "slot": "20:30",   ← Asia/Bangkok
//                  "text": "…", "series": "musk"|"core", "format": "…",
//                  "poll": { "options": ["A","B"], "minutes": 1440 }   (optional, 2–4 options ≤25 chars)
//                  "image": "assets/x-cards/….jpg", "alt": "…"         (optional, ≤5 MB jpg)
//                  "quote": "2115753065588400427"                      (optional: quote-post a viral original,
//                                                                       credits the author; no re-uploading their media)
//                  "approved": true|false                              (optional per-item override)
//                  "src": [ "https://…", … ], "note": "how an estimate was computed" } ] }
// state.json → xq[id] = { id, url, postedAt, bangkokDate } | { skipped, at }
// config/limits.json → x.queue = { perDay, minHoursBetween, maxLateHours }
import { tweetLength, hasLink, X_MAX } from './xpost.mjs';
import { safetyErrors } from './rules.mjs';
import { bangkokDate } from './env.mjs';

export const QUEUE_DEFAULTS = { perDay: 3, minHoursBetween: 2, maxLateHours: 12 };

/** Due time (ms) of a queue item: date + slot in Asia/Bangkok (UTC+7, no DST). */
export const dueAt = (it) => Date.parse(`${it.date}T${it.slot}:00+07:00`);

export function itemErrors(it, { env = process.env } = {}) {
  const e = [];
  const p = `${it.id || '(no id)'}: `;
  if (!it.id) e.push(`${p}missing id`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(it.date || '')) e.push(`${p}date must be YYYY-MM-DD`);
  if (!/^\d{2}:\d{2}$/.test(it.slot || '')) e.push(`${p}slot must be HH:MM (Asia/Bangkok)`);
  const t = String(it.text || '').trim();
  if (!t) e.push(`${p}empty text`);
  if (tweetLength(t) > X_MAX) e.push(`${p}text is ${tweetLength(t)}/${X_MAX} weighted chars`);
  if (hasLink(t)) e.push(`${p}no links or bare domains in the post (reach + cost); put sources in "src"`);
  if (!Array.isArray(it.src) || !it.src.filter(Boolean).length) e.push(`${p}"src" must list where every number comes from`);
  if (it.poll) {
    const o = it.poll.options || [];
    if (o.length < 2 || o.length > 4) e.push(`${p}poll needs 2–4 options`);
    o.forEach((x) => String(x).length > 25 && e.push(`${p}poll option "${x}" > 25 chars`));
    if (it.image) e.push(`${p}a post can't have both a poll and an image`);
    if (it.quote) e.push(`${p}a post can't have both a poll and a quote`);
  }
  // docs.x.com (checked 14.12.2026): quote_tweet_id needs an Enterprise plan; unsolicited @mentions break the automation rules
  if (it.quote) e.push(`${p}quote posts are not available on our X API tier — use a card and credit the source on it`);
  if (/(^|[^\w.])@[A-Za-z0-9_]{2,15}\b/.test(t)) e.push(`${p}no @mentions in automated posts — write the name without @`);
  if (it.image && !/\.jpe?g$/i.test(it.image)) e.push(`${p}image must be a .jpg`);
  e.push(...safetyErrors(t, env, { prefix: p }));
  return e;
}

export function queueErrors(q, opts) {
  const e = [];
  const ids = new Set();
  for (const it of q.items || []) {
    if (ids.has(it.id)) e.push(`${it.id}: duplicate id`);
    ids.add(it.id);
    e.push(...itemErrors(it, opts));
  }
  return e;
}

const isApproved = (q, it) => (typeof it.approved === 'boolean' ? it.approved : Boolean(q.approved));

/**
 * What the run should do now.
 * → { item }                    post this one
 * → { skip: [[id, reason]…] }   items to mark skipped (too late), may come together with item
 * → { blocked: reason }         daily cap / gap
 * → { idle: reason }            nothing due
 */
export function pickDue(q, xq = {}, now = new Date(), limits = {}) {
  const L = { ...QUEUE_DEFAULTS, ...limits };
  const t = now.getTime();
  const today = bangkokDate(now);
  const done = Object.values(xq).filter((p) => p.postedAt);
  const count = done.filter((p) => p.bangkokDate === today).length;
  const lastAt = Math.max(0, ...done.map((p) => Date.parse(p.postedAt) || 0));
  const skip = [];
  const open = (q.items || [])
    .filter((it) => !xq[it.id] && isApproved(q, it))
    .map((it) => ({ it, due: dueAt(it) }))
    .filter(({ due }) => due <= t + 10 * 60e3) // cron jitter: up to 10 min early counts
    .sort((a, b) => a.due - b.due);
  let item = null;
  for (const { it, due } of open) {
    if (t - due > L.maxLateHours * 3600e3) skip.push([it.id, `missed its slot by ${((t - due) / 3600e3).toFixed(1)}h > x.queue.maxLateHours ${L.maxLateHours}`]);
    else if (!item) item = it;
  }
  if (!item) return { skip, idle: (q.items || []).some((it) => !xq[it.id] && !isApproved(q, it)) ? 'nothing due among approved items (some items await approval)' : 'nothing due' };
  if (count >= L.perDay) return { skip, blocked: `already ${count} queue post(s) today (${today}, Asia/Bangkok) — x.queue.perDay ${L.perDay}` };
  if (L.minHoursBetween && t - lastAt < L.minHoursBetween * 3600e3) return { skip, blocked: `last queue post ${((t - lastAt) / 3600e3).toFixed(1)}h ago — x.queue.minHoursBetween ${L.minHoursBetween}` };
  return { skip, item };
}

/** POST /2/tweets body for an item (media ids are added by the caller). */
export function tweetBody(it, mediaIds = []) {
  const body = { text: String(it.text).trim() };
  if (it.poll) body.poll = { options: it.poll.options.map(String), duration_minutes: it.poll.minutes || 1440 };
  if (mediaIds.length) body.media = { media_ids: mediaIds };
  if (it.quote) body.quote_tweet_id = String(it.quote);
  return body;
}
