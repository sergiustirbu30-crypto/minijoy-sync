// Logica de sincronizare MiniJoy: funcții pure, fără acces la rețea.
// Același cod rulează în GitHub Actions (sync.mjs) și poate fi testat în browser.

export const MONTHS = ['Ianuarie', 'Februarie', 'Martie', 'Aprilie', 'Mai', 'Iunie', 'Iulie', 'August', 'Septembrie', 'Octombrie', 'Noiembrie', 'Decembrie'];
export const WEEKDAYS = ['Duminică', 'Luni', 'Marți', 'Miercuri', 'Joi', 'Vineri', 'Sâmbătă'];
export const SLOTS = [['10:00', '13:00'], ['14:00', '17:00'], ['18:00', '21:00']];
export const WINDOW_MONTHS = 13;
const WEEK_HEADERS = ['L', 'Ma', 'Mi', 'J', 'V', 'S', 'D'];

// ---------- date ----------

const pad = n => String(n).padStart(2, '0');
const utc = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const fromUtc = t => ({ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() });
export const daysInMonth = (y, m) => utc(y, m + 1, 0).getUTCDate();
const mondayIndex = (y, m, d) => (utc(y, m, d).getUTCDay() + 6) % 7; // 0 = luni
export const dayTypeOf = (y, m, d) => (mondayIndex(y, m, d) <= 3 ? 'lj' : 'vd');
export const addDays = ({ y, m, d }, n) => fromUtc(utc(y, m, d + n));
export const dateKey = ({ y, m, d }) => y * 10000 + m * 100 + d;
const isoDate = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const roDate = (y, m, d) => `${pad(d)}.${pad(m)}.${y}`;
const monthId = ({ y, m }) => `${y}-${pad(m)}`;
const monthName = ({ y, m }) => `${MONTHS[m - 1]} ${y}`;

export function todayInBucharest(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Bucharest', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(now);
  const get = type => Number(parts.find(p => p.type === type).value);
  return { y: get('year'), m: get('month'), d: get('day') };
}

export function windowMonths(today, count = WINDOW_MONTHS) {
  return Array.from({ length: count }, (_, i) => {
    const t = utc(today.y, today.m + i, 1);
    return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1 };
  });
}

// ---------- intervale ----------

// Valoarea exactă folosită în lista „Data și ora” din formular, ex. „14.12.2026 10:00-13:00”.
export const slotValue = (y, m, d, i) => `${roDate(y, m, d)} ${SLOTS[i][0]}-${SLOTS[i][1]}`;
const slotLabel = i => `${SLOTS[i][0]}–${SLOTS[i][1]}`;
const slotQuery = (y, m, d, i) => `${roDate(y, m, d)}+${SLOTS[i][0].replace(':', '%3A')}-${SLOTS[i][1].replace(':', '%3A')}`;

function normalizeSlot(d, m, y, h1, mi1, h2, mi2) {
  const from = `${pad(+h1)}:${mi1}`;
  const to = `${pad(+h2)}:${mi2}`;
  const i = SLOTS.findIndex(([a, b]) => a === from && b === to);
  return i < 0 ? null : slotValue(+y, +m, +d, i);
}

const SLOT_RE = /(\d{1,2})\.(\d{1,2})\.(\d{4})\D+?(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})/;
const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Intervalele ocupate de cererile din Jetpack (doar cele din Inbox; Trash și Spam nu se transmit aici).
// Acceptă și formatul vechi al formularului, cu câmpuri separate „Data” și „Intervalul orar”.
export function slotsFromFeedback(items) {
  const out = new Set();
  for (const item of items) {
    let combined = null;
    let date = null;
    let interval = null;
    for (const [k, v] of Object.entries(item.fields || {})) {
      const name = fold(k).replace(/^\d+_/, '').trim();
      const val = typeof v === 'string' ? v : (v && typeof v === 'object' && 'value' in v ? String(v.value) : '');
      if (name.startsWith('data') && name.includes('ora')) combined = val;
      else if (name === 'data') date = val;
      else if (name.includes('interval')) interval = val;
    }
    const text = combined || (date && interval ? `${date} ${interval}` : null);
    const m = text && text.match(SLOT_RE);
    const slot = m && normalizeSlot(m[1], m[2], m[3], m[4], m[5], m[6], m[7]);
    if (slot) out.add(slot);
  }
  return out;
}

// Blocări manuale: fiecare element de listă (<li>) cu „zz.ll.aaaa” (toată ziua) sau „zz.ll.aaaa hh:mm-hh:mm”.
export function slotsFromManualPage(raw) {
  const out = new Set();
  for (const [, li] of String(raw).matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
    const line = li.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\u00a0/g, ' ');
    const d = line.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
    if (!d) continue;
    const t = line.slice(d.index + d[0].length).match(/(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})/);
    if (t) {
      const slot = normalizeSlot(d[1], d[2], d[3], t[1], t[2], t[3], t[4]);
      if (slot) out.add(slot);
    } else {
      SLOTS.forEach((_, i) => out.add(slotValue(+d[3], +d[2], +d[1], i)));
    }
  }
  return out;
}

const takenOn = (booked, y, m, d) => SLOTS.map((_, i) => booked.has(slotValue(y, m, d, i)));

// ---------- calendarul din paginile de formular ----------

const F = {
  track: 'display:flex;flex-wrap:nowrap;align-items:flex-start;gap:24px;overflow:hidden;pointer-events:none;margin-top:-128px;padding-top:142px',
  month: 'min-width:100%;margin-top:-128px;padding-top:128px',
  head: 'display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;pointer-events:auto',
  nav: 'font-size:22px;line-height:1.2;font-weight:800;padding:3px 17px 7px;border-radius:12px;text-decoration:none;',
  navOn: 'background:#07545a;color:#ffffff',
  navOff: 'background:#eef1ef;color:#c3cac6',
  title: 'color:#07545a;font-size:17px;line-height:1.3',
  grid: 'display:grid;grid-template-columns:1fr 1fr 1fr 1fr 1fr 1fr 1fr;gap:5px;font-size:14px;font-weight:800;line-height:1;text-align:center;pointer-events:auto',
  week: 'color:#4d6b6c;font-size:11.5px;padding:2px 0 4px',
  cell: 'border-radius:9px;padding:11px 0;',
  past: 'background:#f3f3f1;color:#b3b3b3',
  other: 'background:#f3f3f1;color:#b3b3b3;text-decoration:line-through',
  free: 'background:#dcf5e6;color:#07545a',
  partial: 'background:#fff1c2;color:#7c5800',
  full: 'background:#dc2626;color:#ffffff;text-decoration:line-through',
  oreTrack: 'display:flex;flex-wrap:nowrap;align-items:flex-start;gap:24px;overflow:hidden;pointer-events:none;margin-top:-440px;padding-top:454px',
  oreItem: 'min-width:100%;margin-top:-440px;padding-top:440px',
  oreHint: 'background:#f1f5ef;border-radius:14px;padding:12px 14px;min-height:92px;pointer-events:auto;display:flex;align-items:center;color:#193f42;font-size:15px;line-height:1.45',
  oreBox: 'background:#f1f5ef;border-radius:14px;padding:12px 14px;min-height:92px;pointer-events:auto',
  oreDay: 'font-size:16px;font-weight:800;color:#193f42;line-height:1.3',
  oreSub: 'font-size:13px;color:#4d6b6c;line-height:1.4;margin:2px 0 10px',
  oreGrid: 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;font-size:14px;font-weight:800;line-height:1.2;text-align:center',
  slotFree: 'display:block;padding:12px 2px;border-radius:12px;text-decoration:none;background:#07545a;color:#ffffff',
  slotTaken: 'display:block;padding:12px 2px;border-radius:12px;background:#f3f3f1;color:#b3b3b3;text-decoration:line-through',
};

function navButton(months, i, dir, base) {
  const j = i + dir;
  const glyph = dir < 0 ? '‹' : '›';
  if (j < 0 || j >= months.length) return `<span aria-hidden="true" style="${base}${F.navOff}">${glyph}</span>`;
  const label = dir < 0 ? 'Luna anterioară' : 'Luna următoare';
  return `<a href="#luna-${monthId(months[j])}" aria-label="${label}: ${monthName(months[j])}" style="${base}${F.navOn}">${glyph}</a>`;
}

// prefix = începutul linkului spre pagina „ales”, până la „dataiora=” inclusiv (se ia din pagina existentă).
export function buildFormCalendar({ prefix, dayType, booked, today }) {
  const months = windowMonths(today);
  const firstBookable = dateKey(addDays(today, 1));
  const options = [];
  let cal = `<div class="mj-cal-track" style="${F.track}">`;
  let ore = `<div class="mj-ore-track" style="${F.oreTrack}"><div style="${F.oreItem}"><div style="${F.oreHint}">👆 Apasă pe o zi verde sau galbenă din calendar. Aici îți apar orele libere din ziua aleasă.</div></div>`;

  months.forEach((mo, i) => {
    cal += `<div id="luna-${monthId(mo)}" style="${F.month}"><div style="${F.head}">`;
    cal += navButton(months, i, -1, F.nav);
    cal += `<strong style="${F.title}">${monthName(mo)}</strong>`;
    cal += navButton(months, i, +1, F.nav);
    cal += `</div><div style="${F.grid}">`;
    cal += WEEK_HEADERS.map(h => `<span style="${F.week}">${h}</span>`).join('');
    cal += '<span></span>'.repeat(mondayIndex(mo.y, mo.m, 1));

    for (let d = 1; d <= daysInMonth(mo.y, mo.m); d++) {
      const k = dateKey({ y: mo.y, m: mo.m, d });
      if (k < firstBookable) { cal += `<span style="${F.cell}${F.past}">${d}</span>`; continue; }
      if (dayTypeOf(mo.y, mo.m, d) !== dayType) { cal += `<span style="${F.cell}${F.other}">${d}</span>`; continue; }
      const taken = takenOn(booked, mo.y, mo.m, d);
      const count = taken.filter(Boolean).length;
      if (count === SLOTS.length) { cal += `<span style="${F.cell}${F.full}">${d}</span>`; continue; }
      const id = `zi-${isoDate(mo.y, mo.m, d)}`;
      cal += `<a href="#${id}" style="${F.cell}${count ? F.partial : F.free}">${d}</a>`;

      const wd = WEEKDAYS[utc(mo.y, mo.m, d).getUTCDay()];
      ore += `<div id="${id}" style="${F.oreItem}"><div style="${F.oreBox}"><div style="${F.oreDay}">${wd} ${roDate(mo.y, mo.m, d)}</div><div style="${F.oreSub}">Alege intervalul orar:</div><div style="${F.oreGrid}">`;
      SLOTS.forEach((_, s) => {
        if (taken[s]) {
          ore += `<span style="${F.slotTaken}">${slotLabel(s)}</span>`;
        } else {
          ore += `<a href="${prefix}${slotQuery(mo.y, mo.m, d, s)}#formular" style="${F.slotFree}">${slotLabel(s)}</a>`;
          options.push(slotValue(mo.y, mo.m, d, s));
        }
      });
      ore += '</div></div></div>';
    }
    cal += '</div></div>';
  });

  return { html: cal + '</div>' + ore + '</div>', options };
}

const CAL_BLOCK_RE = /(<!-- wp:html -->\n)(<div class="mj-cal-track"[\s\S]*?)(\n<!-- \/wp:html -->)/;
const SELECT_RE = /<!-- wp:jetpack\/field-select \{[^\n]*?\} \/?-->/g;
const DATE_OPTIONS_RE = /"options":\[(?:"\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}-\d{2}:\d{2}"(?:,"\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}-\d{2}:\d{2}")*)?\]/;

export function dayTypeFromSlug(slug) {
  const m = String(slug).match(/^rezervare-[a-z]+-(lj|vd)-/);
  return m ? m[1] : null;
}

// Rescrie calendarul și lista „Data și ora” dintr-o pagină de formular (de bază sau „ales”).
export function transformFormPage(raw, { booked, today, dayType }) {
  const block = raw.match(CAL_BLOCK_RE);
  if (!block) throw new Error('nu găsesc blocul cu calendarul');
  const link = block[2].match(/<a href="(\/formulare-rezervare\/[^"]*?dataiora=)[^"]*"/);
  const prefix = link ? link[1] : (block[2].match(/data-mj-prefix="([^"]*)"/) || [])[1];
  if (!prefix) throw new Error('nu găsesc linkul de precompletare');

  const { html, options } = buildFormCalendar({ prefix, dayType, booked, today });
  let out = raw.replace(CAL_BLOCK_RE, (_, open, _old, close) => open + html + close);

  let replaced = 0;
  out = out.replace(SELECT_RE, comment => {
    if (!DATE_OPTIONS_RE.test(comment)) return comment;
    replaced++;
    return comment.replace(DATE_OPTIONS_RE, `"options":${JSON.stringify(options)}`);
  });
  if (replaced !== 1) throw new Error(`am găsit ${replaced} liste „Data și ora” în loc de 1`);
  return out;
}

// ---------- calendarul informativ de pe pagina Rezervare ----------

const R = {
  track: `position:relative;display:grid;grid-template-columns:${Array(WINDOW_MONTHS).fill('100%').join(' ')};align-items:start;overflow:hidden`,
  anchor: i => `position:absolute;top:-128px;left:${i * 100}%;width:100%;height:1px;pointer-events:none`,
  head: 'display:flex;justify-content:space-between;align-items:center;gap:8px;margin:0 0 12px',
  nav: 'border-radius:12px;padding:3px 17px 7px;font-size:22px;font-weight:800;line-height:1.2;text-decoration:none;',
  title: 'color:#07545a;font-size:17px;line-height:1.3;text-align:center',
  grid: 'display:grid;grid-template-columns:1fr 1fr 1fr 1fr 1fr 1fr 1fr;gap:6px',
  week: 'text-align:center;color:#4d6b6c;padding:4px 0;font-size:12px;font-weight:800;line-height:1.2',
  cell: (bd, tx, bg) => `text-align:center;border:1px solid ${bd};border-radius:10px;color:${tx};background:${bg};padding:13px 2px;font-size:15px;font-weight:800;line-height:1`,
  past: ['#f2f2f0', '#a3a3a3', '#f2f2f0'],
  free: ['#b7e4c7', '#14532d', '#dcf5e6'],
  partial: ['#f5d97a', '#7c5800', '#fff1c2'],
  full: ['#dc2626', '#ffffff', '#dc2626'],
  oreTitle: 'color:#4d6b6c;margin:16px 0 4px;font-size:14px;line-height:1.4',
  list: 'color:#193f42;margin:0;font-size:15px;line-height:1.6',
};

export function buildRezervareCalendar({ booked, today }) {
  const months = windowMonths(today);
  const firstBookable = dateKey(addDays(today, 1));
  let html = `<div class="mj-cal-track" style="${R.track}">`;
  months.forEach((mo, i) => { html += `<div id="luna-${monthId(mo)}" style="${R.anchor(i)}"></div>`; });

  months.forEach((mo, i) => {
    const busy = [];
    html += `<div><div style="${R.head}">`;
    html += navButton(months, i, -1, R.nav);
    html += `<strong style="${R.title}">${monthName(mo)}</strong>`;
    html += navButton(months, i, +1, R.nav);
    html += `</div><div style="${R.grid}">`;
    html += WEEK_HEADERS.map(h => `<span style="${R.week}">${h}</span>`).join('');
    html += '<span></span>'.repeat(mondayIndex(mo.y, mo.m, 1));
    for (let d = 1; d <= daysInMonth(mo.y, mo.m); d++) {
      if (dateKey({ y: mo.y, m: mo.m, d }) < firstBookable) { html += `<span style="${R.cell(...R.past)}">${d}</span>`; continue; }
      const taken = takenOn(booked, mo.y, mo.m, d);
      const count = taken.filter(Boolean).length;
      const colors = count === 0 ? R.free : count === SLOTS.length ? R.full : R.partial;
      html += `<span style="${R.cell(...colors)}">${d}</span>`;
      if (count === SLOTS.length) busy.push(`${d} – toată ziua`);
      else if (count) busy.push(`${d} – ${SLOTS.map((_, s) => taken[s] && slotLabel(s)).filter(Boolean).join(', ')}`);
    }
    html += `</div><p style="${R.oreTitle}">🕒 <strong>Ore ocupate în ${MONTHS[mo.m - 1].toLowerCase()} ${mo.y}:</strong></p>`;
    html += `<ul style="${R.list}">${(busy.length ? busy : ['—']).map(b => `<li>${b}</li>`).join('')}</ul></div>`;
  });
  return html + '</div>';
}

// Înlocuiește calendarul de pe pagina Rezervare cu unul generat (un singur bloc HTML, blocat la mutare/ștergere).
export function transformRezervarePage(raw, { booked, today }) {
  const at = raw.indexOf('class="mj-cal-track"');
  if (at < 0) throw new Error('nu găsesc calendarul pe pagina Rezervare');
  const start = raw.lastIndexOf('<!-- wp:html', at);
  const close = '<!-- /wp:html -->';
  let end = raw.indexOf(close, at);
  const first = raw.slice(start, end);
  const opened = (first.match(/<div[\s>]/g) || []).length;
  const closed = (first.match(/<\/div>/g) || []).length;
  if (opened !== closed) {
    // Varianta inițială: calendarul era împărțit între două blocuri HTML, cu lunile ca blocuri între ele.
    const nextStart = raw.indexOf('<!-- wp:html', end);
    end = raw.indexOf(close, nextStart);
  }
  if (start < 0 || end < 0) throw new Error('structură neașteptată a calendarului de pe Rezervare');
  const block = `<!-- wp:html {"lock":{"move":true,"remove":true}} -->\n${buildRezervareCalendar({ booked, today })}\n${close}`;
  return raw.slice(0, start) + block + raw.slice(end + close.length);
}
