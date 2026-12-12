// Sincronizarea rezervărilor MiniJoy, rulată periodic de GitHub Actions.
// Citește cererile din Jetpack (doar Inbox) și blocările manuale, apoi rescrie calendarul de pe
// pagina Rezervare și paginile de formular afectate. Nu afișează niciodată date personale în loguri.

import fs from 'node:fs';
import * as core from './core.mjs';

const SITE = process.env.WPCOM_SITE || 'minijoy8.wordpress.com';
const TOKEN = process.env.WPCOM_TOKEN;
const FORCE_FULL = process.env.FORCE_FULL === 'true';
const API = `https://public-api.wordpress.com/wp/v2/sites/${SITE}`;
const STATE_FILE = new URL('./state.json', import.meta.url);
const CONCURRENCY = 3;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function api(path, { method = 'GET', body } = {}) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(API + path, {
      method,
      headers: { Authorization: `Bearer ${TOKEN}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.ok) return { data: await res.json(), headers: res.headers };
    const retriable = res.status === 429 || res.status >= 500;
    if (!retriable || attempt >= 4) {
      throw new Error(`${method} ${path.split('?')[0]} → HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
    }
    await sleep(3000 * attempt);
  }
}

async function listAll(path) {
  const out = [];
  for (let page = 1; ; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const { data, headers } = await api(`${path}${sep}per_page=100&page=${page}`);
    out.push(...data);
    if (page >= Number(headers.get('x-wp-totalpages') || 1)) return out;
  }
}

async function pageBySlug(slug, extra = '') {
  const { data } = await api(`/pages?slug=${slug}&status=publish,private&context=edit&_fields=id,slug,parent,content${extra}`);
  return data.find(p => p.parent === 0) || data[0] || null;
}

function readState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; }
}

const iso = ({ y, m, d }) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const slotDate = s => { const [d, m, y] = s.slice(0, 10).split('.').map(Number); return { y, m, d }; };

// Ziua de luni a săptămânii curente: refacem toate paginile o dată pe săptămână, ca zilele trecute să devină gri.
function mondayOf(today) {
  const wd = (new Date(Date.UTC(today.y, today.m - 1, today.d)).getUTCDay() + 6) % 7;
  return iso(core.addDays(today, -wd));
}

async function main() {
  if (!TOKEN) {
    // Încă neconfigurat: avertizare vizibilă în GitHub, fără e-mailuri de eroare la fiecare 15 minute.
    console.log('::warning::Lipsește secretul WPCOM_TOKEN – sincronizarea nu a rulat. Vezi README, pașii 2–3.');
    return;
  }
  const today = core.todayInBucharest();
  const firstBookable = core.dateKey(core.addDays(today, 1));
  const state = readState();

  const feedback = await listAll('/feedback?status=publish&context=edit&_fields=id,fields');
  const manualPage = await pageBySlug('blocari-manuale');
  const booked = new Set([...core.slotsFromFeedback(feedback), ...(manualPage ? core.slotsFromManualPage(manualPage.content.raw) : [])]);
  const future = [...booked].filter(s => core.dateKey(slotDate(s)) >= firstBookable).sort();
  console.log(`Azi: ${iso(today)} · cereri în Inbox: ${feedback.length} · intervale ocupate de azi încolo: ${future.length}`);
  future.forEach(s => console.log(`  ocupat: ${s}`));

  // Ce s-a schimbat față de ultima rulare (ignorăm intervalele care doar au trecut în trecut).
  const previous = new Set((state.booked || []).filter(s => core.dateKey(slotDate(s)) >= firstBookable));
  const changedSlots = [...new Set([...future.filter(s => !previous.has(s)), ...[...previous].filter(s => !future.includes(s))])];
  const changedTypes = new Set(changedSlots.map(s => { const { y, m, d } = slotDate(s); return core.dayTypeOf(y, m, d); }));
  const weekStart = mondayOf(today);
  const month = iso(today).slice(0, 7);
  const full = FORCE_FULL || !state.lastFull || state.lastFull < weekStart || state.month !== month;
  const types = full ? new Set(['lj', 'vd']) : changedTypes;

  if (!types.size) {
    console.log('Nicio schimbare. Nu e nimic de actualizat.');
    return;
  }
  console.log(full ? 'Actualizare completă (săptămânală / lună nouă / la cerere).' : `Schimbări: ${changedSlots.join(', ')} → actualizez paginile ${[...types].join(', ')}.`);

  // 1. Pagina Rezervare (calendarul informativ).
  const rez = await pageBySlug('rezervare');
  const rezNew = core.transformRezervarePage(rez.content.raw, { booked, today });
  if (rezNew !== rez.content.raw) await api(`/pages/${rez.id}?_fields=id`, { method: 'POST', body: { content: rezNew } });
  console.log('Pagina Rezervare: actualizată.');

  // 2. Paginile de formular (de bază și „ales”) pentru tipurile de zile afectate.
  const root = await pageBySlug('formulare-rezervare');
  const all = await listAll('/pages?status=publish&_fields=id,slug,parent');
  const byId = new Map(all.map(p => [p.id, p]));
  const jobs = all
    .filter(p => p.parent === root.id || byId.get(p.parent)?.parent === root.id)
    .map(p => ({ id: p.id, dayType: core.dayTypeFromSlug(p.parent === root.id ? p.slug : byId.get(p.parent).slug) }))
    .filter(j => types.has(j.dayType));

  let changed = 0;
  let failed = 0;
  let done = 0;
  const worker = async () => {
    while (jobs.length) {
      const job = jobs.shift();
      try {
        const { data } = await api(`/pages/${job.id}?context=edit&_fields=id,content`);
        const next = core.transformFormPage(data.content.raw, { booked, today, dayType: job.dayType });
        if (next !== data.content.raw) {
          await api(`/pages/${job.id}?_fields=id`, { method: 'POST', body: { content: next } });
          changed++;
        }
      } catch (e) {
        failed++;
        console.error(`  eroare la pagina ${job.id}: ${e.message}`);
      }
      if (++done % 50 === 0) console.log(`  ${done} pagini verificate…`);
    }
  };
  const total = jobs.length;
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  console.log(`Formulare: ${total} verificate, ${changed} actualizate, ${failed} erori.`);
  if (failed) throw new Error(`${failed} pagini nu au putut fi actualizate; încerc din nou la următoarea rulare.`);

  const nextState = { booked: future, lastFull: full ? iso(today) : state.lastFull, month: full ? month : state.month, updated: new Date().toISOString() };
  fs.writeFileSync(STATE_FILE, JSON.stringify(nextState, null, 2) + '\n');
}

main().catch(e => { console.error(e.message); process.exit(1); });
