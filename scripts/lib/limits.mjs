// Daily Instagram budget shared by publish.mjs, publish-reel.mjs and the workflow guard (no deps).
// config/limits.json:
//   perDay          hard cap of feed posts (reels + carousels) per Asia/Bangkok day
//   slots           ["HH:MM", …] Asia/Bangkok — the day's budget opens slot by slot: at 15:00 with
//                   slots ["10:07","15:07","20:07"] only 1 post is allowed. Cron runs at every slot time;
//                   with fewer slots configured the extra runs are no-ops. Ramp = add slots + raise perDay.
//   minHoursBetween minimum gap between two posts (any day)
//   burst           { until, perDay, minHoursBetween } — dated override (launch), ignores slots
import { readFileSync } from 'node:fs';
import { bangkokDate } from './env.mjs';

const EARLY_MIN = 15; // a run up to 15 min before a slot counts for it (cron/dispatch jitter)

export function loadLimits() {
  return JSON.parse(readFileSync(new URL('../../config/limits.json', import.meta.url), 'utf8'));
}

function bangkokMinutes(d) {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d).split(':').map(Number);
  return h * 60 + m;
}

/** { today, max, count, blocked } — blocked is a reason string or null. */
export function dailyBudget(published = {}, now = new Date(), limits = loadLimits()) {
  const today = bangkokDate(now);
  const posts = Object.values(published);
  const count = posts.filter((p) => p.bangkokDate === today).length;
  const lastAt = Math.max(0, ...posts.map((p) => Date.parse(p.publishedAt) || 0));
  const burst = limits.burst?.until && today <= limits.burst.until ? limits.burst : null;
  let max;
  let gapH;
  if (burst) {
    max = burst.perDay;
    gapH = burst.minHoursBetween || 0;
  } else {
    max = limits.perDay ?? 1;
    if (Array.isArray(limits.slots) && limits.slots.length) {
      const nowMin = bangkokMinutes(now);
      const open = limits.slots.filter((t) => { const [h, m] = t.split(':').map(Number); return nowMin >= h * 60 + m - EARLY_MIN; }).length;
      max = Math.min(max, open);
    }
    gapH = limits.minHoursBetween || 0;
  }
  let blocked = null;
  if (count >= max) blocked = max === 0 ? `no posting slot open yet today (${today}, slots ${limits.slots?.join(', ')} Asia/Bangkok)` : `already posted ${count} today (${today}, Asia/Bangkok) — ${max} allowed so far`;
  else if (gapH && now.getTime() - lastAt < gapH * 3600e3) blocked = `last post was ${((now.getTime() - lastAt) / 3600e3).toFixed(1)}h ago — ${gapH}h between posts`;
  return { today, max, count, blocked };
}
