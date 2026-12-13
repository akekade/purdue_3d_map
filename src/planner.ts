import type * as THREE from 'three';
import type { Bld } from './data';
import type { Leg, RouteLayer, Router } from './route';
import { Cls, Locator, Place, dayStr, hm, load, onDay, parseICS, parseLine, placeName, save } from './schedule';
import { esc } from './ui';
const $ = <T extends HTMLElement>(s: string) => document.querySelector(s) as T;
interface Hooks {
  find: Locator; router: Router; layer: RouteLayer;
  go: (b: Bld) => void;                         // select + fly to a building
  fit: (pts: THREE.Vector3[], stops: Bld[]) => void;  // frame a route and the pins of the classes it joins
  walk: (pts: THREE.Vector3[]) => void;         // start walk mode at the route start
  mark: (ids: Set<number>) => void;             // highlight today's buildings
  need: () => void;
}
/** "My classes": import or type a schedule, see a day's classes in order, and walking routes between them. */
export function planner(h: Hooks) {
  const box = $('#sched'), btn = $<HTMLButtonElement>('#b-classes'), small = matchMedia('(max-width:720px)');
  let all = load(), view: 'day' | 'edit' = all.length ? 'day' : 'edit', day = new Date(), msg = '', run = 0;
  let pins: { b: Bld; n: string }[] = [], legs: (Leg | null)[] = [], stops: (Bld | undefined)[] = [], shown = -2;   // -2 none, -1 whole day, k leg k
  const today = () => { const d = new Date(); d.setHours(12, 0, 0, 0); return d; }; day = today();
  const place = (c: Cls): Place | null => h.find(c.loc);
  /** Sit just under the search box and chips, whose height depends on how the chips wrap. */
  const dock = () => { if (small.matches) { box.style.top = box.style.maxHeight = ''; return; } const t = $('#top').getBoundingClientRect().bottom + 8; box.style.top = t + 'px'; box.style.maxHeight = `calc(100vh - ${t + 100}px)`; };
  addEventListener('resize', () => { if (!box.hidden) dock(); });
  const open = (on: boolean) => {
    if (on) dock();
    box.hidden = !on; btn.setAttribute('aria-expanded', String(on)); document.body.classList.toggle('sched', on);
    if (on) render(); else { h.layer.clear(); shown = -2; pins = []; h.mark(new Set()); h.need(); }
  };
  btn.onclick = () => open(box.hidden);
  const show = (k: number) => {
    h.layer.clear(); shown = k; const ls = k === -1 ? legs : [legs[k]], pts = ls.flatMap(l => l?.pts ?? []), bs = (k === -1 ? stops : [stops[k], stops[k + 1]]).filter((b): b is Bld => !!b);
    for (const l of ls) if (l) h.layer.add(l.pts);
    box.querySelectorAll<HTMLElement>('.leg').forEach(e => e.classList.toggle('on', k === -1 || +e.dataset.leg! === k));
    if (small.matches) box.classList.add('min'); if (pts.length) h.fit(pts, bs); h.need(); // collapse the sheet first: fit measures what it leaves free
  };
  function render() {
    const my = ++run, list = onDay(all, day), ps = list.map(place); legs = []; stops = ps.map(p => p?.b);
    // highlight and number today's buildings
    const ids = new Set<number>(), nums = new Map<Bld, number[]>(); ps.forEach((p, i) => { if (p) { ids.add(p.b.i); nums.set(p.b, [...nums.get(p.b) ?? [], i + 1]); } });
    if (view === 'day') { h.mark(ids); pins = [...nums].map(([b, n]) => ({ b, n: n.join('·') })); } else { h.mark(new Set()); pins = []; }
    h.layer.clear(); shown = -2; h.need();
    const head = `<header><h3>My classes</h3><button class="x" aria-label="Close">×</button></header>
      <div class="tabs" role="tablist"><button role="tab" data-v="day" aria-selected="${view === 'day'}">Day</button><button role="tab" data-v="edit" aria-selected="${view === 'edit'}">Edit classes${all.length ? ` <small>${all.length}</small>` : ''}</button></div>`;
    if (view === 'day') {
      const isToday = day.toDateString() === new Date().toDateString();
      let body = `<div class="daynav"><button data-nav="-1" aria-label="Previous day">‹</button><b>${isToday ? 'Today, ' : ''}${day.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</b><button data-nav="1" aria-label="Next day">›</button>${isToday ? '' : '<button data-nav="0">Today</button>'}</div>`;
      if (!all.length) body += '<p class="empty">No classes yet. Add them under <b>Edit classes</b>.</p>';
      else if (!list.length) body += '<p class="empty">No classes this day.</p>';
      else {
        body += '<ol class="day">' + list.map((c, i) => {
          const p = ps[i], cls = `<li class="cls${p ? '' : ' bad'}" ${p ? `data-b="${i}" tabindex="0"` : ''}><span class="pin">${i + 1}</span><div><time>${hm(c.start)} – ${hm(c.end)}</time><strong>${esc(c.title)}</strong><small>${p ? esc(placeName(p)) : `Building not found: “${esc(c.loc || 'no location')}”`}</small></div></li>`;
          return cls + (i < list.length - 1 ? `<li class="leg" data-leg="${i}"><span>…</span></li>` : '');
        }).join('') + '</ol>';
        if (list.length > 1) body += '<button class="wide" data-all>Show the whole day’s route</button>';
      }
      box.innerHTML = head + body;
      // walking legs, filled in as they are computed
      list.slice(1).forEach(async (c, i) => {
        const a = ps[i], b = ps[i + 1], li = box.querySelector<HTMLElement>(`.leg[data-leg="${i}"]`)!, gap = c.start - list[i].end; let t = '';
        if (!a || !b) t = '<span class="mute">No route: a building is missing</span>';
        else if (a.b === b.b) { legs[i] = null; t = `<span class="mute">Same building${gap > 0 ? ` · ${gap} min break` : ''}</span>`; }
        else {
          const l = await h.router.route(a.b.i, b.b.i).catch(() => null); if (my !== run) return; legs[i] = l;
          if (!l) t = '<span class="mute">No walking route found</span>';
          else { const m = Math.max(1, Math.round(l.min)), tight = m > gap; t = `<span class="${tight ? 'warn' : ''}"><b>${m} min walk</b> · ${l.len < 1000 ? Math.round(l.len / 10) * 10 + ' m' : (l.len / 1000).toFixed(1) + ' km'}${tight ? ` · only ${Math.max(gap, 0)} min between` : ''}</span><button data-show="${i}">Show</button><button data-walk="${i}">Walk it</button>`; }
        }
        li.innerHTML = t;
      });
    } else {
      box.innerHTML = head + `<div class="edit">
        <p>Add classes from a calendar file or type them in. They are saved in this browser only and never leave your device.</p>
        <label class="file wide">Import a calendar file (.ics)<input type="file" accept=".ics,text/calendar"></label>
        <label for="sched-add">Or type one class per line: course, building and room, days, time</label>
        <textarea id="sched-add" rows="3" spellcheck="false" placeholder="CS 18000  WALC 1055  MWF 9:30-10:20&#10;MA 16100  MATH 175  TR 1:30-2:45"></textarea>
        <button class="wide" data-add>Add classes</button>
        <div class="msg" role="status">${msg}</div>
        ${all.length ? `<ul class="list">${[...all].sort((a, b) => (a.days & -a.days) - (b.days & -b.days) || a.start - b.start).map(c => { const p = place(c); return `<li><div><strong>${esc(c.title)}</strong><small>${dayStr(c.days)} ${hm(c.start)} – ${hm(c.end)}${p ? ' · ' + esc(placeName(p)) : ''}${c.from || c.dates ? ` · ${esc(span(c))}` : ''}</small>${p ? '' : `<input data-loc="${c.id}" value="${esc(c.loc)}" aria-label="Building for ${esc(c.title)}" placeholder="Building code and room, e.g. WALC 1055"><small class="warn">Building not found. Type a code like WALC.</small>`}</div><button data-del="${c.id}" aria-label="Remove ${esc(c.title)}">×</button></li>`; }).join('')}</ul><button class="link" data-clear>Remove all classes</button>` : ''}
      </div>`;
    }
    msg = '';
  }
  const span = (c: Cls) => { const f = (s: string) => new Date(s + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); return c.dates ? (c.dates.length === 1 ? f(c.dates[0]) : `${c.dates.length} dates`) : `${f(c.from!)}${c.until ? ' – ' + f(c.until) : ' on'}`; };
  const commit = () => { save(all); render(); };
  box.onclick = e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button,li.cls,header'); if (!t) return;
    if (t.tagName === 'HEADER') { if (small.matches) box.classList.toggle('min'); return; }
    const ds = t.dataset;
    if (t.classList.contains('x')) open(false);
    else if (ds.v) { view = ds.v as 'day' | 'edit'; render(); }
    else if (ds.nav) { if (ds.nav === '0') day = today(); else day.setDate(day.getDate() + +ds.nav); render(); }
    else if (ds.b) { const p = place(onDay(all, day)[+ds.b]); if (p) { h.go(p.b); if (small.matches) box.classList.add('min'); } }
    else if (ds.show) show(+ds.show);
    else if (ds.all !== undefined) show(-1);
    else if (ds.walk) { const l = legs[+ds.walk]; if (l) { show(+ds.walk); h.walk(l.pts); } }
    else if (ds.del) { all = all.filter(c => c.id !== ds.del); commit(); }
    else if (ds.clear !== undefined) { if (confirm('Remove all your classes from this browser?')) { all = []; commit(); } }
    else if (ds.add !== undefined) {
      const ta = box.querySelector<HTMLTextAreaElement>('textarea')!, ok: Cls[] = [], bad: string[] = [], keep: string[] = [];
      for (const l of ta.value.split('\n')) { const r = parseLine(l, h.find); if (r === 'empty') continue; if (typeof r === 'string') { bad.push(r); keep.push(l); } else ok.push(r); }
      all.push(...ok); msg = (ok.length ? `Added ${ok.length} class${ok.length > 1 ? 'es' : ''}.` : '') + bad.map(b => `<span class="warn">${esc(b)}</span>`).join(''); commit();
      if (keep.length) box.querySelector<HTMLTextAreaElement>('textarea')!.value = keep.join('\n');
    }
  };
  box.onkeydown = e => { const li = (e.target as HTMLElement).closest('li.cls'); if (li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); (li as HTMLElement).click(); } e.stopPropagation(); };
  box.onchange = async e => {
    const t = e.target as HTMLInputElement;
    if (t.type === 'file' && t.files?.[0]) {
      try {
        const { classes, skipped } = parseICS(await t.files[0].text()), keep = classes.filter(c => c.loc && c.end > c.start), drop = classes.length - keep.length + skipped;
        all.push(...keep); msg = keep.length ? `Added ${keep.length} class${keep.length > 1 ? 'es' : ''} from ${esc(t.files[0].name)}.` : 'No classes with a time and place were found in that file.';
        if (drop) msg += ` Skipped ${drop} other event${drop > 1 ? 's' : ''} (all-day, no location or not weekly).`;
        const miss = keep.filter(c => !place(c)).length; if (miss) msg += ` <span class="warn">${miss} need a building: fix them below.</span>`;
      } catch { msg = '<span class="warn">Could not read that file.</span>'; }
      commit();
    } else if (t.dataset.loc) { const c = all.find(x => x.id === t.dataset.loc); if (c) { c.loc = t.value.trim(); commit(); } }
  };
  addEventListener('keydown', e => { if (e.key === 'Escape' && !box.hidden && !document.body.classList.contains('walking') && !document.body.classList.contains('open')) open(false); });
  return { pins: () => pins, open };
}
