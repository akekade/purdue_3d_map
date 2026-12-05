import type { Bld } from './data';
import { title } from './ui';
/** One class meeting pattern. Times are minutes after midnight; dates are local 'YYYY-MM-DD'. */
export interface Cls {
  id: string; title: string; loc: string;
  days: number;            // bitmask, bit 0 = Sunday … bit 6 = Saturday
  start: number; end: number;
  from?: string; until?: string; // first and last day the pattern runs
  dates?: string[];        // when set, the class meets only on these dates
  ex?: string[];           // dates skipped (holidays)
  src: 'ics' | 'typed';
}
const KEY = 'pc3d.schedule.v1';
export function load(): Cls[] { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
export function save(c: Cls[]) { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* private mode: keep in memory only */ } if (c.length) keep(); }
/** Ask the browser to treat this site's storage as persistent, so it is not cleared when the device runs low on space.
 *  Asked only after the student saves classes (a user action, which Firefox requires for its prompt), once per page load.
 *  Chrome grants or refuses silently (usually grants for sites added to the home screen); refusal just means normal storage. */
let asked = false;
function keep() { if (asked || !navigator.storage?.persist) return; asked = true; navigator.storage.persisted().then(p => p || navigator.storage.persist()).catch(() => {}); }
export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const hm = (m: number) => { const h = Math.floor(m / 60), n = m % 60; return `${(h + 11) % 12 + 1}:${String(n).padStart(2, '0')}${h < 12 ? ' am' : ' pm'}`; };
export const DAYS = 'UMTWRFS';     // Purdue's letters: R = Thursday, U = Sunday
export const dayStr = (m: number) => [...DAYS].filter((_, i) => m >> i & 1).join('');
const uid = () => Math.random().toString(36).slice(2, 10);
/** Classes meeting on a date, in time order. */
export function onDay(all: Cls[], d: Date) {
  const s = iso(d), bit = 1 << d.getDay();
  return all.filter(c => c.dates ? c.dates.includes(s) : (c.days & bit) && (!c.from || s >= c.from) && (!c.until || s <= c.until) && !c.ex?.includes(s)).sort((a, b) => a.start - b.start || a.end - b.end);
}
// --- matching a location string to a building ------------------------------------------
/** Codes used by the timetable that differ from the 2025 building list. */
export const ALIAS: Record<string, string> = { EE: 'BHEE', REC: 'CREC', HICKS: 'HIKS', SCHL: 'SCHM', COREC: 'CREC' };
/** Common names the building list spells differently. */
const NAMES: [string, string][] = [['electrical engineering building', 'BHEE'], ['electrical engineering bldg', 'BHEE'], ['corec', 'CREC'], ['co rec', 'CREC'], ['lawson computer science building', 'LWSN'], ['union', 'PMU']];
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export interface Place { b: Bld; code: string; room?: string }
/** Index of the best building-code token. Course subjects can also be building codes (PHYS 17200 in PHYS 112),
 *  so a code followed by a five-digit course number loses to one followed by a room. Ties go to the later token. */
function codeAt(toks: string[], get: (t: string) => string | null) {
  let best = -1, bs = -1;
  for (let i = 0; i < toks.length; i++) { if (!get(toks[i])) continue; const n = toks[i + 1] ?? '', sc = /^\d{5}$/.test(n) ? 0 : /\d/.test(n) ? 2 : 1; if (sc >= bs) { best = i; bs = sc; } }
  return best;
}
export function locator(blds: Bld[], byCode: Map<string, Bld>) {
  const names: [string, string][] = [];
  for (const b of blds) for (const o of b.off ?? []) { if (byCode.get(o.c) === b) { names.push([norm(o.t), o.c]); if (b.osm) names.push([norm(b.osm), o.c]); } }
  for (const [t, c] of NAMES) if (byCode.has(c)) names.push([t, c]);
  names.sort((a, b) => b[0].length - a[0].length);
  // fallback for spellings that differ ("Lawson Computer Science Bldg" vs "Richard & Patricia Lawson Cmptr Sci Bldg"):
  // score each building by the rarity of its name words found in the text, so a surname like Lawson decides it
  const words = new Map<string, Set<string>>(); for (const [t, c] of names) for (const w of t.split(' ')) if (w.length > 2 && !/\d/.test(w)) { let s = words.get(w); if (!s) words.set(w, s = new Set()); s.add(c); }
  const byWords = (n: string) => {
    const sc = new Map<string, number>(); let rare = new Set<string>();
    for (const w of new Set(n.split(' '))) { const cs = words.get(w); if (!cs) continue; for (const c of cs) sc.set(c, (sc.get(c) ?? 0) + Math.log(400 / cs.size)); if (cs.size <= 2 && w.length >= 4) rare = new Set([...rare, ...cs]); }
    const best = [...sc].filter(([c]) => rare.has(c)).sort((a, b) => b[1] - a[1]); return best.length && (best.length < 2 || best[0][1] > best[1][1]) ? best[0][0] : null;
  };
  const get = (t: string) => { const c = ALIAS[t] ?? t; return byCode.has(c) ? c : null; };
  const find = (loc: string): Place | null => {
    const toks = loc.toUpperCase().split(/[^A-Z0-9-]+/).filter(Boolean), i = codeAt(toks, get);
    const isRoom = (r?: string) => !!r && /\d/.test(r) && !/^\d{5}$/.test(r);
    if (i >= 0) return { b: byCode.get(get(toks[i])!)!, code: get(toks[i])!, room: isRoom(toks[i + 1]) ? toks[i + 1] : toks.slice(i + 1).reverse().find(isRoom) };
    const n = ' ' + norm(loc) + ' ';
    const room = n.trim().split(' ').reverse().find(w => /\d/.test(w) && !/^\d{5}$/.test(w))?.toUpperCase();
    for (const [t, c] of names) if (t.length > 4 && n.includes(' ' + t + ' ')) return { b: byCode.get(c)!, code: c, room };
    const c = byWords(n); return c ? { b: byCode.get(c)!, code: c, room } : null;
  };
  return Object.assign(find, { codeAt: (toks: string[]) => codeAt(toks.map(t => t.toUpperCase().replace(/[^A-Z0-9-]/g, '')), get) });
}
export type Locator = ReturnType<typeof locator>;
export const placeName = (p: Place) => `${p.code}${p.room ? ' ' + p.room : ''} · ${title(p.b)}`;
// --- typed lines --------------------------------------------------------------------
const DAYTOK = /^(?:M|MO|MON|T|TU|TUE|TUES|W|WE|WED|R|TH|THU|THUR|THURS|F|FR|FRI|S|SA|SAT|U|SU|SUN)+$/i;
function parseDays(t: string) {
  let m = 0; const map: Record<string, number> = { M: 1, T: 2, W: 3, R: 4, F: 5, S: 6, U: 0 };
  // longest names first so TTH and TR both read as Tuesday + Thursday
  for (const x of t.toUpperCase().match(/THURS|THUR|THU|TH|TUES|TUE|TU|MON|MO|WED|WE|FRI|FR|SAT|SA|SUN|SU|[MTWRFSU]/g) ?? [])
    m |= 1 << (x.startsWith('TH') ? 4 : x.startsWith('TU') ? 2 : x.startsWith('SU') ? 0 : x.startsWith('SA') ? 6 : map[x[0]]);
  return m;
}
const TIME = /(\d{1,2})(?::?(\d{2}))?\s*([ap])?\.?m?\.?\s*(?:-|–|—|to)\s*(\d{1,2})(?::?(\d{2}))?\s*([ap])?\.?m?\.?/i;
const TIME1 = /\b(\d{1,2}):(\d{2})\s*([ap])?\.?m?\.?/i;
/** 12-hour times without am/pm: 7–11 are morning, 12–6 afternoon. */
const h24 = (h: number, ap?: string) => ap ? (h % 12) + (ap.toLowerCase() === 'p' ? 12 : 0) : h >= 7 && h <= 11 ? h : h === 12 ? 12 : h + 12;
/** "CS 18000 WALC 1055 MWF 9:30-10:20" in any order; course first if you like. */
export function parseLine(line: string, find: Locator): Cls | string {
  let s = line.replace(/\s+/g, ' ').trim(); if (!s) return 'empty';
  let start = -1, end = -1, m = s.match(TIME);
  if (m) { const ap2 = m[6], ap1 = m[3] ?? (ap2 && +m[1] <= +m[4] && +m[1] !== 12 ? ap2 : undefined); start = h24(+m[1], ap1) * 60 + +(m[2] ?? 0); end = h24(+m[4], ap2 ?? ap1) * 60 + +(m[5] ?? 0); if (end <= start) end += 12 * 60; s = s.replace(m[0], ' '); }
  else if ((m = s.match(TIME1))) { start = h24(+m[1], m[3]) * 60 + +m[2]; end = start + 50; s = s.replace(m[0], ' '); }
  if (start < 0) return `No time in "${line}". Add one like 9:30-10:20.`;
  if (end > 1439) return `The time in "${line}" runs past midnight.`;
  let days = 0; const rest: string[] = [];
  for (const t of s.split(/[\s,|·;]+/).filter(Boolean)) { if (DAYTOK.test(t) && find.codeAt([t]) < 0) days |= parseDays(t); else rest.push(t); }
  if (!days) return `No days in "${line}". Add them like MWF or TR.`;
  const i = find.codeAt(rest);
  if (i >= 0) { const p = find(rest.slice(i, i + 2).join(' '))!, n = p.room ? 2 : 1, loc = rest.slice(i, i + n).join(' '), course = [...rest.slice(0, i), ...rest.slice(i + n)].join(' '); return { id: uid(), title: course || loc, loc, days, start, end, src: 'typed' }; }
  const txt = rest.join(' ');
  if (!find(txt)) return `No building in "${line}". Use a code like WALC or LWSN.`;
  const k = rest.findIndex(t => /^\d{5}$/.test(t));   // "CHM 11500 Wetherill Lab 200": the course ends at its number
  return { id: uid(), title: k >= 0 ? rest.slice(0, k + 1).join(' ') : txt, loc: k >= 0 ? rest.slice(k + 1).join(' ') : txt, days, start, end, src: 'typed' };
}
// --- iCalendar ------------------------------------------------------------------------
const BYDAY: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
/** Local date + minutes from an iCalendar DATE-TIME. UTC ('Z') is converted to this browser's time zone. */
function dt(v: string): { d: string; m: number } | null {
  const x = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/); if (!x) return null;
  if (x[7]) { const t = new Date(Date.UTC(+x[1], +x[2] - 1, +x[3], +x[4], +x[5])); return { d: iso(t), m: t.getHours() * 60 + t.getMinutes() }; }
  return { d: `${x[1]}-${x[2]}-${x[3]}`, m: x[4] ? +x[4] * 60 + +x[5] : -1 };
}
const dayOf = (s: string) => new Date(s + 'T12:00').getDay();
const unesc = (s: string) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
export function parseICS(text: string): { classes: Cls[]; skipped: number } {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/); const ev: Record<string, string[]>[] = []; let cur: Record<string, string[]> | null = null;
  for (const l of lines) {
    if (l === 'BEGIN:VEVENT') cur = {}; else if (l === 'END:VEVENT') { if (cur) ev.push(cur); cur = null; }
    else if (cur) { const i = l.indexOf(':'); if (i < 0) continue; const k = l.slice(0, i).split(';')[0].toUpperCase(); (cur[k] ??= []).push(l.slice(i + 1)); }
  }
  const out: Cls[] = [], one = new Map<string, Cls>(); let skipped = 0;
  for (const e of ev) {
    const a = dt(e.DTSTART?.[0] ?? ''), b = dt(e.DTEND?.[0] ?? ''); if (!a || a.m < 0) { skipped++; continue; }   // all-day events are not classes
    const t = unesc(e.SUMMARY?.[0] ?? 'Class'), loc = unesc(e.LOCATION?.[0] ?? ''), end = b && b.m >= 0 ? b.m + (b.d > a.d ? 1440 : 0) : a.m + 50;
    const ex = (e.EXDATE ?? []).flatMap(v => v.split(',')).map(v => dt(v)?.d).filter(Boolean) as string[];
    const rr = e.RRULE?.[0]; if (e.STATUS?.[0] === 'CANCELLED') { skipped++; continue; }
    if (rr) {
      const r = Object.fromEntries(rr.split(';').map(p => p.split('=') as [string, string]));
      if (r.FREQ !== 'WEEKLY' && r.FREQ !== 'DAILY') { skipped++; continue; }
      let days = r.FREQ === 'DAILY' ? 127 : 0; if (!days) for (const x of (r.BYDAY ?? '').split(',')) { const k = BYDAY[x.slice(-2)]; if (k !== undefined) days |= 1 << k; }
      if (!days) days = 1 << dayOf(a.d);
      let until = r.UNTIL ? dt(r.UNTIL)?.d : undefined;
      if (!until && r.COUNT) { let n = +r.COUNT; const d = new Date(a.d + 'T12:00'); while (n > 0) { if (days >> d.getDay() & 1) n--; if (n > 0) d.setDate(d.getDate() + 1); } until = iso(d); }
      out.push({ id: uid(), title: t, loc, days, start: a.m, end: Math.min(end, 1439), from: a.d, until, ex: ex.length ? ex : undefined, src: 'ics' });
    } else {
      // calendars that list every meeting separately: fold the same class at the same time into one entry
      const k = [t, loc, a.m, end].join('|'), c = one.get(k);
      if (c) { c.dates!.push(a.d); c.days |= 1 << dayOf(a.d); } else one.set(k, { id: uid(), title: t, loc, days: 1 << dayOf(a.d), start: a.m, end: Math.min(end, 1439), dates: [a.d], src: 'ics' });
    }
  }
  for (const c of one.values()) { c.dates!.sort(); out.push(c); }
  return { classes: out, skipped };
}
