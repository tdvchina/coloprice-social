// Square 1080×1080 data cards for native X posts (item.card in content/x-queue.json).
// Same fonts, colours and "outlined SVG → sharp" approach as the Instagram slides; no network.
//
// card = { type, theme?: 'dark'|'paper'|'lime', kicker, title?, source, ... }
//   bars    rows: [{ label, value (number), display, hi? }]            2–6 rows, linear scale from zero
//   stat    figure, label, note?                                       one huge number
//   split   left/right: { label, figure, sub? , hi? }, note?           two numbers against each other
//   steps   rows: [{ key, text, hi? }]                                 2–6 rows (timeline, ledger)
//   quote   quote ("**word**" = highlight), author, role?, note?
//   grid    n (icons), figureLeft, labelLeft, figureRight, labelRight  1 big thing = n small things
// renderCard() returns { svg, issues }; issues = overflowing text, the renderer refuses the card.
import { THEMES, LOGO_BARS, SITE, COLORS as C } from '../../config/brand.mjs';
import { FONTS, fitText, textPath, textBlock, measure, unsupportedChars } from './text.mjs';

const S = 1080;
const PAD = 72;
const CW = S - PAD * 2;
const TOP = 196;
const BOTTOM = 964;
const MONO = FONTS.monoMedium;
const SANS = FONTS.sansMedium;
export const CARD_TYPES = ['bars', 'stat', 'split', 'steps', 'quote', 'grid'];

export function renderCard(raw) {
  const card = JSON.parse(JSON.stringify(raw).replace(/(\w)'(\w)/g, '$1’$2')); // typographic apostrophes
  const issues = [];
  const T = THEMES[card.theme || 'dark'];
  if (!T) return { svg: null, issues: [`unknown theme "${card.theme}"`] };
  if (!CARD_TYPES.includes(card.type)) return { svg: null, issues: [`unknown card type "${card.type}"`] };
  if (!card.source) issues.push('card.source is required (printed on the card)');
  for (const ch of unsupportedChars(JSON.stringify(Object.values(card)).replace(/\\n/g, ''), FONTS.mono)) issues.push(`font has no glyph for "${ch}"`);

  const block = (text, o, what) => {
    const { font = SANS, maxSize, minSize, maxLines = 1, maxWidth = CW, x = PAD, top, fill = T.ink, lineHeight = 1.14, tracking = -0.02, anchor = 'start' } = o;
    const fit = fitText(text, { font, maxSize, minSize, maxWidth, maxLines, tracking });
    if (!fit.ok) issues.push(`${what}: too long ("${String(text).slice(0, 40)}…")`);
    const b = textBlock(fit.lines, { font, size: fit.size, x, top, lineHeight, fill, tracking, anchor });
    return { svg: b.svg, h: b.height, size: fit.size };
  };
  // key figure: lime on dark, lime marker under black digits on paper, black on lime
  const figure = (value, { top, maxSize, minSize = 60, x = PAD, maxWidth = CW, hi = true }) => {
    const fit = fitText(value, { font: MONO, maxSize, minSize, maxWidth, maxLines: 1, tracking: -0.05 });
    if (!fit.ok) issues.push(`figure "${value}" too long`);
    const s = fit.size;
    const w = measure(value, { font: MONO, size: s, tracking: -0.05 });
    const mark = hi && T.marker ? `<rect x="${x - s * 0.04}" y="${top + s * 0.42}" width="${w + s * 0.08}" height="${s * 0.44}" fill="${T.marker}"/>` : '';
    return { svg: mark + textPath(value, { font: MONO, size: s, x, y: top + s * 0.8, fill: hi ? T.figure : T.ink, tracking: -0.05 }).svg, h: s * 0.86, size: s };
  };

  let body = '';
  let y = TOP;
  if (card.title) {
    const t = block(card.title, { maxSize: 62, minSize: 44, maxLines: 3, top: y }, 'title');
    body += t.svg;
    y += t.h + 48;
  }
  const room = BOTTOM - y;

  if (card.type === 'bars') {
    const n = card.rows.length;
    const max = Math.max(...card.rows.map((r) => r.value));
    const step = Math.min(room / n, 190);
    const size = Math.min(40, step * 0.34);
    const barH = Math.min(74, step * 0.42);
    const y0 = y + Math.max(0, (room - step * n) / 2);
    card.rows.forEach((r, i) => {
      const top = y0 + i * step;
      const v = textPath(r.display, { font: MONO, size: size * 1.12, x: S - PAD, y: top + size * 0.86, fill: r.hi && !T.marker ? T.figure : T.ink, anchor: 'end', tracking: -0.02 });
      body += block(r.label, { font: FONTS.sans, maxSize: size, minSize: 24, top, maxWidth: CW - v.width - 30, fill: r.hi ? T.ink : T.body, tracking: -0.01 }, 'row label').svg + v.svg;
      const bt = top + size * 1.3;
      body += `<rect x="${PAD}" y="${bt}" width="${CW}" height="${barH}" fill="${T.track}"/>`;
      body += `<rect x="${PAD}" y="${bt}" width="${Math.max(6, (CW * r.value) / max).toFixed(1)}" height="${barH}" fill="${r.hi ? (T.name === 'paper' ? C.void : T.barHi) : T.barLo}"/>`;
    });
  }

  if (card.type === 'stat') {
    const parts = (top) => {
      const f = figure(card.figure, { top, maxSize: 300, minSize: 110 });
      const l = block(card.label, { maxSize: 56, minSize: 36, maxLines: 3, top: top + f.h + 44 }, 'label');
      const n = card.note ? block(card.note, { font: FONTS.sans, maxSize: 36, minSize: 28, maxLines: 4, top: top + f.h + 44 + l.h + 34, fill: T.muted, lineHeight: 1.3, tracking: -0.01 }, 'note') : { svg: '', h: -34 };
      return { svg: f.svg + l.svg + n.svg, h: f.h + 44 + l.h + 34 + n.h };
    };
    const k = issues.length;
    const h = parts(y).h;
    issues.length = k;
    body += parts(y + Math.max(0, (room - h) / 2)).svg;
  }

  if (card.type === 'split') {
    const gap = 24;
    const noteH = card.note ? 130 : 0;
    const ph = (room - gap - noteH) / 2;
    [card.left, card.right].forEach((p, i) => {
      const top = y + i * (ph + gap);
      const fill = p.hi ? C.lime : T.card;
      const ink = p.hi ? C.void : T.ink;
      const sub = p.hi ? '#2f3300' : T.muted;
      body += `<rect x="${PAD}" y="${top}" width="${CW}" height="${ph}" rx="20" fill="${fill}" stroke="${p.hi ? fill : T.cardStroke}" stroke-width="1.5"/>`;
      const fs = fitText(p.figure, { font: MONO, maxSize: Math.min(150, ph * 0.52), minSize: 70, maxWidth: CW - 80, maxLines: 1, tracking: -0.05 });
      if (!fs.ok) issues.push(`split figure "${p.figure}" too long`);
      const innerH = 40 + 22 + fs.size * 0.8 + (p.sub ? 24 + 30 : 0);
      let t = top + (ph - innerH) / 2;
      body += block(p.label, { maxSize: 38, minSize: 26, top: t, x: PAD + 40, maxWidth: CW - 80, fill: ink, tracking: -0.01 }, 'split label').svg;
      t += 62;
      body += textPath(p.figure, { font: MONO, size: fs.size, x: PAD + 36, y: t + fs.size * 0.76, fill: ink, tracking: -0.05 }).svg;
      if (p.sub) body += block(p.sub, { font: FONTS.sans, maxSize: 30, minSize: 24, top: t + fs.size * 0.8 + 24, x: PAD + 40, maxWidth: CW - 80, fill: sub, tracking: -0.01 }, 'split sub').svg;
    });
    if (card.note) body += block(card.note, { font: FONTS.sans, maxSize: 34, minSize: 26, maxLines: 2, top: BOTTOM - noteH + 36, fill: T.body, lineHeight: 1.25, tracking: -0.01 }, 'note').svg;
  }

  if (card.type === 'steps') {
    const n = card.rows.length;
    const widest = (size) => Math.max(...card.rows.map((r) => measure(r.key, { font: MONO, size, tracking: -0.04 })));
    let ks = n <= 3 ? 84 : n === 4 ? 60 : 46;
    while (ks > 46 && widest(ks) > CW * 0.4) ks -= 2;
    const keyW = widest(ks);
    const step = Math.min(room / n, n <= 3 ? 220 : 180);
    const y0 = y + Math.max(0, (room - step * n) / 2);
    const tx = PAD + keyW + 44;
    if (S - PAD - tx < 300) issues.push('steps: keys too wide');
    card.rows.forEach((r, i) => {
      const top = y0 + i * step;
      body += `<line x1="${PAD}" y1="${top}" x2="${S - PAD}" y2="${top}" stroke="${T.hair}" stroke-width="1.5"/>`;
      const mid = top + step / 2;
      if (r.hi && T.marker) body += `<rect x="${PAD - 6}" y="${mid - ks * 0.16}" width="${measure(r.key, { font: MONO, size: ks, tracking: -0.04 }) + 12}" height="${ks * 0.6}" fill="${T.marker}"/>`;
      body += textPath(r.key, { font: MONO, size: ks, x: PAD, y: mid + ks * 0.35, fill: r.hi ? T.figure : T.ink, tracking: -0.04 }).svg;
      const o = { font: FONTS.sans, maxSize: n <= 3 ? 42 : 36, minSize: 26, maxLines: 2, maxWidth: S - PAD - tx, x: tx, fill: T.body, lineHeight: 1.2, tracking: -0.01 };
      const k = issues.length;
      const h = block(r.text, { ...o, top: 0 }, 'step').h;
      issues.length = k;
      body += block(r.text, { ...o, top: mid - h / 2 }, 'step').svg;
    });
  }

  if (card.type === 'quote') {
    const plain = card.quote.replace(/\*\*/g, '');
    const authorH = 118 + (card.note ? 120 : 0);
    let fit;
    for (let size = 92; size >= 46; size -= 2) {
      const maxLines = Math.floor((room - authorH) / (size * 1.14));
      fit = fitText(plain, { font: SANS, maxSize: size, minSize: size, maxWidth: CW, maxLines, tracking: -0.025 });
      if (fit.ok) break;
    }
    if (!fit.ok) issues.push('quote: too long');
    // highlighted words (markers may wrap several words)
    const marks = [];
    let on = false;
    for (const w of card.quote.split(/\s+/)) {
      const n = w.split('**').length - 1; // a word may open, close or do both
      marks.push(on || n > 0);
      if (n % 2) on = !on;
    }
    const lh = fit.size * 1.14;
    const total = fit.lines.length * lh + authorH;
    let top = y + Math.max(0, (room - total) / 2);
    const space = measure('a a', { font: SANS, size: fit.size, tracking: -0.025 }) - measure('aa', { font: SANS, size: fit.size, tracking: -0.025 });
    let wi = 0;
    for (const line of fit.lines) {
      let x = PAD;
      const words = line.split(' ');
      words.forEach((w, i) => {
        const width = measure(w, { font: SANS, size: fit.size, tracking: -0.025 });
        const hl = marks[wi];
        if (hl && T.hlMode === 'marker') body += `<rect x="${x - 6}" y="${top + fit.size * 0.06}" width="${width + 12 + (marks[wi + 1] && i < words.length - 1 ? space : 0)}" height="${fit.size * 0.98}" fill="${T.hlFill}"/>`;
        body += textPath(w, { font: SANS, size: fit.size, x, y: top + fit.size * 0.8, fill: hl ? T.hlText : T.ink, tracking: -0.025 }).svg;
        x += width + space;
        wi++;
      });
      top += lh;
    }
    top += 36;
    body += `<rect x="${PAD}" y="${top + 6}" width="6" height="66" fill="${T.name === 'dark' ? C.lime : C.void}"/>`;
    body += block(card.author, { maxSize: 36, minSize: 28, top, x: PAD + 28, maxWidth: CW - 28, tracking: -0.01 }, 'author').svg;
    if (card.role) body += block(card.role, { font: FONTS.sans, maxSize: 28, minSize: 22, top: top + 46, x: PAD + 28, maxWidth: CW - 28, fill: T.muted, tracking: -0.01 }, 'role').svg;
    if (card.note) body += block(card.note, { font: FONTS.sans, maxSize: 34, minSize: 26, maxLines: 2, top: top + 112, fill: T.body, lineHeight: 1.25, tracking: -0.01 }, 'note').svg;
  }

  if (card.type === 'grid') {
    const cols = card.cols || 20;
    const rows = Math.ceil(card.n / cols);
    y += Math.max(0, (room - 180 - 150 - rows * Math.min(CW / cols, (room - 350) / rows)) / 2);
    const f = figure(card.figureLeft, { top: y, maxSize: 110 });
    body += f.svg + block(card.labelLeft, { font: FONTS.sans, maxSize: 34, minSize: 26, top: y + 108, fill: T.body }, 'labelLeft').svg;
    const gy = y + 180;
    const foot = 170;
    const cell = Math.min(CW / cols, (BOTTOM - gy - foot) / rows);
    const k = cell * 0.66;
    for (let i = 0; i < card.n; i++) {
      const gx = PAD + (i % cols) * cell;
      const t = gy + Math.floor(i / cols) * cell;
      body += `<path d="M${gx.toFixed(1)} ${(t + k * 0.5).toFixed(1)}L${(gx + k / 2).toFixed(1)} ${t.toFixed(1)}L${(gx + k).toFixed(1)} ${(t + k * 0.5).toFixed(1)}V${(t + k).toFixed(1)}H${gx.toFixed(1)}Z" fill="${T.barHi}"/>`;
    }
    const t2 = gy + rows * cell + 26;
    body += figure(card.figureRight, { top: t2, maxSize: 84, hi: false }).svg + block(card.labelRight, { font: FONTS.sans, maxSize: 34, minSize: 26, top: t2 + 84, fill: T.body }, 'labelRight').svg;
  }

  // chrome
  const base = 112;
  const tile = T.logo === 'badge';
  const k = tile ? 1.7 : 2.6;
  const lx = tile ? PAD + 12 : PAD;
  const ly = tile ? base - 10 : base;
  const logo = (tile ? `<rect x="${PAD}" y="${base - 54}" width="54" height="54" rx="12" fill="${C.void}"/>` : '') + LOGO_BARS.map((b) => `<rect x="${lx + b.x * k}" y="${ly - b.h * k}" width="${b.w * k}" height="${b.h * k}" fill="${b.fill}"/>`).join('');
  const word = textPath('Coloprice', { font: SANS, size: 34, x: PAD + 70, y: base - 8, fill: T.ink, tracking: -0.02 }).svg;
  const kick = textPath(String(card.kicker || '').toUpperCase(), { font: MONO, size: 22, x: S - PAD, y: base - 10, fill: T.muted, anchor: 'end', tracking: 0.08 });
  if (kick.width > 560) issues.push('kicker: too long');
  const site = textPath(SITE, { font: SANS, size: 26, x: PAD, y: 1034, fill: T.body });
  const src = fitText(card.source || '', { font: FONTS.mono, maxSize: 20, minSize: 17, maxWidth: CW - site.width - 40, maxLines: 2 });
  if (!src.ok) issues.push('source: too long');
  if (src.lines.length === 2 && card.source.includes(' · ')) {
    const parts = card.source.split(' · ');
    const two = [parts.slice(0, -1).join(' · '), parts.at(-1)];
    if (two.every((l) => measure(l, { font: FONTS.mono, size: src.size }) <= CW - site.width - 40)) src.lines = two;
  }
  const srcSvg = src.lines.map((l, i) => textPath(l, { font: FONTS.mono, size: src.size, x: S - PAD, y: 1034 + (i - (src.lines.length - 1) / 2) * 26, fill: T.muted, anchor: 'end' }).svg).join('');
  const hair = (yy) => `<line x1="${PAD}" y1="${yy}" x2="${S - PAD}" y2="${yy}" stroke="${T.hair}" stroke-width="1.5"/>`;
  return {
    svg: `<svg width="${S}" height="${S}" viewBox="0 0 ${S} ${S}" xmlns="http://www.w3.org/2000/svg"><rect width="${S}" height="${S}" fill="${T.bg}"/>${hair(148)}${hair(990)}${logo}${word}${kick.svg}${body}${site.svg}${srcSvg}</svg>`,
    issues,
  };
}

/** Alt text from the card's own content (X allows 1000 chars). */
export function cardAlt(card) {
  const b = [card.title];
  if (card.rows) b.push(card.rows.map((r) => (r.display ? `${r.label}: ${r.display}` : `${r.key}: ${r.text}`)).join('; '));
  if (card.type === 'stat') b.push(`${card.figure}. ${card.label}`);
  if (card.type === 'split') b.push([card.left, card.right].map((p) => `${p.label}: ${p.figure}${p.sub ? ` (${p.sub})` : ''}`).join('; '));
  if (card.type === 'quote') b.push(`“${card.quote.replace(/\*\*/g, '').replace(/^[“"]|[”"]$/g, '')}” — ${card.author}${card.role ? `, ${card.role}` : ''}`);
  if (card.type === 'grid') b.push(`${card.figureLeft}, ${card.labelLeft} = ${card.figureRight}, ${card.labelRight}`);
  if (card.note) b.push(card.note);
  if (card.source) b.push(`Source: ${card.source}`);
  return b.filter(Boolean).map((t) => String(t).trim().replace(/[.]$/, '')).join('. ').slice(0, 990) + '.';
}
