// Pure helpers of scripts/x-replies.mjs (tests: scripts/xreplies.test.mjs).
import { numbersIn, missingNumbers, safetyErrors } from './rules.mjs';
import { tweetLength, hasLink, X_MAX } from './xpost.mjs';

export const ACCOUNTS = ['elonmusk', 'xai', 'SawyerMerritt', 'XFreeze', 'cb_doge', 'muskonomy', 'SemiAnalysis_', 'dylan522p', 'EpochAIResearch', 'DeItaone', 'nvidia', 'sama', 'rohanpaul_ai'];
export const TOPICS = ['"data center"', '"data centers"', 'datacenter', 'Colossus', 'GPUs', 'H100', 'GB200', 'gigawatt', 'gigawatts', 'colocation', 'Stargate', '"AI compute"', '"AI chips"'];
export const GROUP_RU = { client: 'возможный клиент', partner: 'возможный партнёр' };
const BASE = 'lang:en -is:retweet -is:reply';
// X refuses queries over 512 characters on our tier
/** X_TARGETS is a secret: { group: [handles] }. This repo is public, so the list never goes into code, logs or errors. */
export function parseTargets(raw) {
  if (!raw?.trim()) return {};
  let j;
  try { j = JSON.parse(raw); } catch { throw new Error('X_TARGETS is not valid JSON'); }
  const out = {};
  for (const g of Object.keys(GROUP_RU)) {
    const list = (Array.isArray(j?.[g]) ? j[g] : []).map((a) => String(a).replace(/^@/, ''));
    if (list.some((a) => !/^[A-Za-z0-9_]{1,15}$/.test(a))) throw new Error(`X_TARGETS.${g}: bad handle`);
    if (list.length) out[g] = list;
  }
  return out;
}
export const groupOf = (targets, author) => Object.keys(targets).find((g) => targets[g].some((a) => a.toLowerCase() === String(author).toLowerCase())) || null;
/** Searches of the day. X returns at least 10 posts per search, so watched groups take 10 each from the same daily budget. */
export const queries = (targets = {}) => [
  ...Object.values(targets).map((list) => ({ watched: true, query: `(${list.map((a) => `from:${a}`).join(' OR ')}) ${BASE}` })),
  { query: `(${ACCOUNTS.map((a) => `from:${a}`).join(' OR ')}) (${TOPICS.join(' OR ')}) ${BASE}` },
  { query: `(${TOPICS.join(' OR ')}) -Trump -Democrats -Republicans min_likes:80 ${BASE}` },
];

const POLITICS = /\b(trump|biden|harris|newsom|democrats?|dems|republicans?|gop|maga|congress|senat(e|or|ors)|white house|election|midterms?|progressives?|socialis[tm]|communis[tm]|liberals?|conservatives?|governor|bernie|aoc|tariffs?|abortion|israel|gaza|ukraine|putin|immigra\w+|climate change|politician\w*|presidential|charlie kirk|price target|moratorium|nimby|lawsuit|protest\w*)\b/i;
export const isPolitical = (t) => POLITICS.test(t);

const CONST_FACTS = [
  'Average US home draws about 1.2 kW (EIA, 10,500 kWh a year)',
  'One NVIDIA GB200 NVL72 rack draws about 130 kW and holds 72 GPUs',
  'China tender average for a 4-hour grid battery: $83/kWh (CNESA, Aug 2026)',
  'Epoch AI estimate for a 1 GW AI data center: $38 billion to build, $8.5 billion a year all-in, $0.6 billion of it energy',
  'Northern Virginia data center vacancy: 0.2% (CBRE H1 2026)',
];
export function factsFrom(data) {
  const d = data.datasets || {};
  return [...(d.gpu?.facts || []).map((f) => `GPU rental, Coloprice tracker ${d.gpu.asOf}: ${f}`), ...(d.colo?.facts || []).map((f) => `Colocation: ${f}`), ...CONST_FACTS];
}

const all = (s) => numbersIn(s, { skipLetterPrefixed: false, stripDates: false });
// time and unit conversions a calculation may use besides the facts and the post
const UNITS = [1, 2, 12, 24, 30, 60, 100, 365, 730, 1000, 8760, 1e6, 1e9, 1e12];

/** "550000 * 10.58 / 1e6" → number, or null when it is anything but plain arithmetic. */
export function evalCalc(expr) {
  const s = String(expr).replace(/(\d),(?=\d{3}\b)/g, '$1');
  if (s.length > 120 || !/^[\d.+\-*/()\s]+$/.test(s.replace(/(\d)e\+?(\d+)/gi, '$1$2'))) return null;
  try {
    const v = Function(`"use strict"; return (${s});`)();
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/** Post numbers incl. "550k" / "1.2 GW"-style scales, so calculations can use 550000. */
function postNumbers(t) {
  const out = all(t);
  for (const m of String(t).matchAll(/(\d[\d,]*(?:\.\d+)?)\s?(k|m|b|t|thousand|million|billion|trillion|gw|mw|gigawatts?|megawatts?)\b/gi)) {
    const v = Number(m[1].replace(/,/g, ''));
    const u = m[2].toLowerCase();
    const mult = /^(k|thousand|mw|megawatts?)$/.test(u) ? 1e3 : /^(m|million|gw|gigawatts?)$/.test(u) ? 1e6 : /^(b|billion)$/.test(u) ? 1e9 : 1e12;
    out.push(v * mult);
  }
  return out;
}

export function replyErrors(r, post, facts, env = process.env) {
  const e = [];
  const t = String(r.reply || '').trim();
  if (!t) return ['empty reply'];
  if (!r.about_ru || !r.reply_ru) e.push('about_ru / reply_ru missing');
  if (tweetLength(t) > X_MAX) e.push(`${tweetLength(t)}/${X_MAX} chars`);
  if (hasLink(t)) e.push('link in reply');
  if (/@\w/.test(t)) e.push('@mention in reply');
  if (/#\w/.test(t)) e.push('hashtag in reply');
  if (isPolitical(t)) e.push('politics in reply');
  e.push(...safetyErrors(t, env));
  const known = [...facts.flatMap(all), ...postNumbers(post.text), ...UNITS];
  const derived = [];
  for (const c of r.calc || []) {
    const v = evalCalc(c.expr);
    if (v == null) { e.push(`calc not arithmetic: ${c.expr}`); continue; }
    const ops = String(c.expr).replace(/(\d),(?=\d{3}\b)/g, '$1').match(/\d+(?:\.\d+)?(?:e\+?\d+)?/gi) || [];
    const odd = ops.map(Number).filter((n) => !known.some((k) => Math.abs(k - n) <= Math.abs(k) * 1e-6));
    if (odd.length) e.push(`calc uses unsourced ${odd.join(', ')}`);
    if (Math.abs(v - Number(c.value)) > Math.abs(v) * 0.04) e.push(`calc ${c.expr} = ${v}, not ${c.value}`);
    derived.push(Number(c.value));
  }
  const miss = missingNumbers(t, [...facts.flatMap(all), ...postNumbers(post.text), 1, ...derived]);
  if (miss.length) e.push(`numbers without a source: ${miss.join(', ')}`);
  if (!numbersIn(t).length) e.push('no number in reply');
  return e;
}

/** Claude's answer: a JSON array, maybe inside a code fence. */
export function parseAnswer(s) {
  const a = s.indexOf('[');
  const b = s.lastIndexOf(']');
  if (a < 0 || b < a) throw new Error('answer has no JSON array');
  const j = JSON.parse(s.slice(a, b + 1));
  if (!Array.isArray(j)) throw new Error('answer is not an array');
  return j;
}

/** Opens X's own composer with the reply typed in; the person presses Reply. */
export const intentUrl = (id, text) => `https://x.com/intent/post?in_reply_to=${id}&text=${encodeURIComponent(text)}`;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} млн` : n >= 1e3 ? `${Math.round(n / 1e3)} тыс.` : String(n));

/** Telegram HTML messages, five replies each. */
export function digest(items) {
  const out = [];
  for (let i = 0; i < items.length; i += 5) {
    const head = i === 0 ? `💬 <b>X @coloprice: ответы на сегодня, ${items.length} шт.</b>\nНажми «Ответить»: откроется X с готовым текстом, останется отправить. Проверь, что выбран @coloprice.\n\n` : '';
    out.push(head + items.slice(i, i + 5).map((r, k) =>
      `<b>${i + k + 1}. ${esc(r.post.author ? '@' + r.post.author : 'автор')}</b>${r.post.group ? ` · ${GROUP_RU[r.post.group]}` : ''} · ${short(r.post.views)} просмотров\n${esc(r.about_ru)}\n<code>${esc(r.reply.trim())}</code>\n<i>${esc(r.reply_ru)}</i>\n<a href="${esc(intentUrl(r.post.id, r.reply.trim()))}">Ответить</a> · <a href="https://x.com/i/status/${r.post.id}">Пост</a>`).join('\n\n'));
  }
  return out;
}
