'use strict';
/* =========================================================
   Kalorien – Defizit-Tracker · alle Daten bleiben auf dem Gerät
   ========================================================= */
const KEY = 'kcal-app-v1';
const defaults = {
  settings: { tdee: 2400, goal: 1900, p: 140, c: 190, f: 65, water: 8 },
  auto: false,
  body: null,
  products: {},  // id -> {id,name,brand,code,kcal,p,c,f,sugar,fiber,salt,portion,fav,recipe?,last,lastGrams}
  days: {},      // 'YYYY-MM-DD' -> {entries:[], burned, water, goal, tdee}
  weights: {}    // 'YYYY-MM-DD' -> kg
};
const NUTR = ['kcal', 'p', 'c', 'f', 'sugar', 'fiber', 'salt'];
const MEALS = ['Frühstück', 'Mittagessen', 'Abendessen', 'Snacks'];
const MEALS_SHORT = ['Früh', 'Mittag', 'Abend', 'Snack'];

let db = load();
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d) { const m = Object.assign(structuredClone(defaults), d); m.settings = Object.assign({}, defaults.settings, d.settings); return m; }
  } catch (e) {}
  return structuredClone(defaults);
}
function save() { localStorage.setItem(KEY, JSON.stringify(db)); }
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

/* ---------- Hilfen ---------- */
const $ = s => document.querySelector(s);
const r1 = n => Math.round(n * 10) / 10;
const r0 = n => Math.round(n);
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : 0; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => r0(n).toLocaleString('de-DE');
const fmt1 = n => r1(n).toLocaleString('de-DE');
const fmtL = n => (Math.round(n * 100) / 100).toLocaleString('de-DE');
function iso(d) { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 10); }
const todayIso = () => iso(new Date());
const dateOf = k => new Date(k + 'T12:00');
function addDays(k, n) { const d = dateOf(k); d.setDate(d.getDate() + n); return iso(d); }
let curDay = todayIso();
function day(k = curDay) { return db.days[k] || (db.days[k] = { entries: [], burned: 0 }); }
function snapshot(k = curDay) { const d = day(k); if (!d.goal) { d.goal = db.settings.goal; d.tdee = db.settings.tdee; } }
function goalsFor(k) { const d = db.days[k] || {}; return { goal: d.goal || db.settings.goal, tdee: d.tdee || db.settings.tdee }; }
function defaultMeal(d = new Date()) { const h = d.getHours() + d.getMinutes() / 60; return h < 10.5 ? 0 : h < 14.5 ? 1 : h < 17 ? 3 : h < 21.5 ? 2 : 3; }
const mealOf = e => e.meal ?? (e.t ? defaultMeal(new Date(e.t)) : 3);

function toast(msg, undo) {
  const t = $('#toast'), b = $('#toastBtn');
  $('#toastMsg').textContent = msg; b.hidden = !undo;
  b.onclick = () => { undo(); t.classList.remove('show'); };
  t.classList.add('show'); clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), undo ? 4500 : 2200);
}
function open(id) { $(id).hidden = false; }
function close(id) { $(id).hidden = true; }
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('.sheet').hidden = true);
document.querySelectorAll('.sheet:not(.full)').forEach(s => s.addEventListener('click', e => { if (e.target === s) s.hidden = true; }));

function mealSeg(el, val) {
  el.dataset.val = val;
  el.innerHTML = MEALS_SHORT.map((m, i) => `<button data-m="${i}" class="${i === val ? 'on' : ''}">${m}</button>`).join('');
  el.querySelectorAll('button').forEach(b => b.onclick = () => {
    el.dataset.val = b.dataset.m; el.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  });
}
const segVal = el => +el.dataset.val;

/* ---------- Online-Status ---------- */
function netState() { const n = $('#netState'); n.textContent = navigator.onLine ? '' : 'offline'; n.className = 'net' + (navigator.onLine ? '' : ' off'); }
addEventListener('online', netState); addEventListener('offline', netState); netState();

/* ---------- Navigation ---------- */
let curView = 'today';
function show(view) {
  curView = view;
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  document.querySelectorAll('.tabs [data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $('#fab').style.display = view === 'today' ? '' : 'none';
  scrollTo(0, 0);
  render();
}
document.querySelectorAll('.tabs [data-view]').forEach(b => b.onclick = () => show(b.dataset.view));
$('#prevDay').onclick = () => { curDay = addDays(curDay, -1); render(); };
$('#nextDay').onclick = () => { curDay = addDays(curDay, 1); render(); };
$('#dayTitle').onclick = () => { if (curView === 'today') { curDay = todayIso(); render(); } };

/* ---------- Berechnung ---------- */
function zero() { return Object.fromEntries(NUTR.map(k => [k, 0])); }
function totals(k = curDay) {
  const t = zero();
  (db.days[k]?.entries || []).forEach(e => NUTR.forEach(n => t[n] += e[n] || 0));
  return t;
}
function calc(prod, grams) {
  const m = grams / 100, r = {};
  NUTR.forEach(n => r[n] = (prod[n] || 0) * m);
  return r;
}
const hasMicro = p => ['sugar', 'fiber', 'salt'].some(n => p[n] != null && p[n] !== '');
const microTxt = v => `Zucker ${fmt1(v.sugar || 0)} g · Ballaststoffe ${fmt1(v.fiber || 0)} g · Salz ${fmt1(v.salt || 0)} g`;
function dayOk(k) {
  const d = db.days[k];
  if (!d || !d.entries.length) return false;
  return totals(k).kcal <= goalsFor(k).goal + (d.burned || 0);
}
function streak() {
  let k = todayIso(), n = 0;
  if (!dayOk(k)) k = addDays(k, -1);      // heute zählt erst, wenn im Ziel – bricht die Serie aber nicht
  while (dayOk(k)) { n++; k = addDays(k, -1); }
  return n;
}
function weekInfo(k) {
  const dow = (dateOf(k).getDay() + 6) % 7;   // Mo = 0
  let budget = 0, eaten = 0, budgetBefore = 0, eatenBefore = 0;
  for (let i = 0; i < 7; i++) {
    const dk = addDays(k, i - dow);
    const g = goalsFor(dk).goal + (db.days[dk]?.burned || 0), e = totals(dk).kcal;
    budget += g; eaten += e;
    if (i < dow) { budgetBefore += g; eatenBefore += e; }
  }
  const left = 7 - dow;
  return { budget, eaten, left, perDay: (budget - eatenBefore) / left, dow };
}

/* ---------- Rendering ---------- */
function render() {
  const t = todayIso();
  const titles = { products: 'Lebensmittel', history: 'Verlauf', settings: 'Ziele & Daten' };
  const onToday = curView === 'today';
  $('#dayTitle').textContent = !onToday ? titles[curView] : curDay === t ? 'Heute' : curDay === addDays(t, -1) ? 'Gestern'
    : dateOf(curDay).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
  $('#prevDay').style.visibility = onToday ? 'visible' : 'hidden';
  $('#nextDay').style.visibility = onToday && curDay < t ? 'visible' : 'hidden';
  ({ today: renderToday, products: renderProducts, history: renderHistory, settings: renderSettings })[curView]();
}

function entryLi(e, i) {
  return `<li data-i="${i}">
    <div class="main"><div class="name">${esc(e.name)}</div>
    <div class="meta">${e.grams ? fmt1(e.grams) + ' g · ' : ''}E ${fmt1(e.p)} · KH ${fmt1(e.c)} · F ${fmt1(e.f)}</div></div>
    <div class="kc">${fmt(e.kcal)} kcal</div>
    <button class="del" data-del="${i}" aria-label="Löschen">×</button></li>`;
}

function renderToday() {
  const s = { ...db.settings, ...goalsFor(curDay) }, tot = totals(), d = db.days[curDay] || { entries: [], burned: 0 };
  const burned = d.burned || 0, goal = s.goal + burned, rem = goal - tot.kcal;
  // Ring
  $('#remaining').textContent = fmt(Math.abs(rem));
  $('#remainingLabel').textContent = rem >= 0 ? 'kcal übrig' : 'kcal drüber';
  $('#remaining').className = 'big' + (rem < 0 ? ' neg' : '');
  $('#ringFg').style.strokeDashoffset = 326.7 * (1 - Math.min(tot.kcal / Math.max(goal, 1), 1));
  $('#ringFg').classList.toggle('over', rem < 0);
  $('#eaten').textContent = fmt(tot.kcal);
  $('#goalVal').textContent = fmt(goal);
  $('#tdeeVal').textContent = fmt(s.tdee + burned);
  const def = s.tdee + burned - tot.kcal;
  $('#deficit').textContent = def >= 0 ? fmt(def) : '+' + fmt(-def);
  $('#deficit').className = 'val ' + (def >= 0 ? 'accent' : 'neg');
  // Woche & Serie
  const w = weekInfo(curDay);
  $('#weekTxt').textContent = `${fmt(w.eaten)} / ${fmt(w.budget)} kcal`;
  $('#weekLeft').textContent = w.budget - w.eaten >= 0 ? `noch ${fmt(w.budget - w.eaten)}` : `${fmt(w.eaten - w.budget)} drüber`;
  $('#weekBar').style.width = Math.min(100, w.eaten / Math.max(w.budget, 1) * 100) + '%';
  $('#weekBar').classList.toggle('over', w.eaten > w.budget);
  const diff = r0(w.perDay - s.goal);
  $('#weekHint').textContent = w.left <= 1 ? (w.budget - w.eaten >= 0 ? `Letzter Tag der Woche – heute bleiben dir noch ${fmt(w.budget - w.eaten)} kcal im Wochenbudget.` : `Letzter Tag der Woche – das Wochenbudget ist um ${fmt(w.eaten - w.budget)} kcal überschritten.`)
    : Math.abs(diff) < 25 ? `Du liegst im Plan – weiter mit ca. ${fmt(s.goal)} kcal pro Tag.`
    : diff > 0 ? `Du hast Puffer: Ø ${fmt(w.perDay)} kcal/Tag für die restlichen ${w.left} Tage (${fmt(diff)} mehr als normal).`
    : `Zum Ausgleich: Ø ${fmt(w.perDay)} kcal/Tag für die restlichen ${w.left} Tage (${fmt(-diff)} weniger als normal).`;
  const st = streak();
  $('#streakBadge').textContent = st ? `${st} ${st === 1 ? 'Tag' : 'Tage'} in Folge im Ziel` : '';
  // Makros
  ['p', 'c', 'f'].forEach(k => {
    $('#' + k + 'Txt').textContent = `${r0(tot[k])} / ${s[k]} g`;
    $('#' + k + 'Bar').style.width = Math.min(100, tot[k] / Math.max(s[k], 1) * 100) + '%';
  });
  $('#microTxt').textContent = microTxt(tot);
  // Wasser
  const wg = Math.max(1, r0(db.settings.water || 8)), wc = d.water || 0;
  $('#glasses').innerHTML = Array.from({ length: Math.max(wg, wc) }, (_, i) => `<i class="${i < wc ? 'on' : ''}"></i>`).join('');
  $('#waterTxt').textContent = `${fmtL(wc * 0.25)} / ${fmtL(wg * 0.25)} l`;
  // Mahlzeiten
  const prev = db.days[addDays(curDay, -1)]?.entries || [];
  const all = d.entries.map((e, i) => ({ e, i }));
  $('#meals').innerHTML = MEALS.map((m, mi) => {
    const list = all.filter(x => mealOf(x.e) === mi);
    const sum = list.reduce((a, x) => a + x.e.kcal, 0);
    const canCopy = !list.length && prev.some(e => mealOf(e) === mi);
    return `<div class="card meal"><div class="mealhead"><h3>${m}</h3>
      ${canCopy ? `<button class="chipbtn" data-copy="${mi}">↺ wie gestern</button>` : ''}
      <span class="msum">${sum ? fmt(sum) + ' kcal' : ''}</span>
      <button class="addm" data-add="${mi}" aria-label="Zu ${m} hinzufügen">＋</button></div>
      <ul class="list">${list.map(x => entryLi(x.e, x.i)).join('')}</ul></div>`;
  }).join('');
  $('#repeatDay').hidden = !(d.entries.length === 0 && prev.length);
  $('#burned').value = burned || '';
}
$('#meals').onclick = ev => {
  const add = ev.target.closest('[data-add]'), cp = ev.target.closest('[data-copy]'), li = ev.target.closest('li[data-i]');
  if (add) return openAdd(+add.dataset.add);
  if (cp) return copyFrom(addDays(curDay, -1), +cp.dataset.copy);
  if (!li) return;
  const i = +li.dataset.i;
  if (ev.target.dataset.del !== undefined) {
    const k = curDay, [gone] = day().entries.splice(i, 1); save(); render();
    toast(`„${gone.name}“ gelöscht`, () => { day(k).entries.splice(i, 0, gone); save(); render(); });
    return;
  }
  const e = day().entries[i], prod = e.pid && db.products[e.pid];
  if (prod) openAmount(prod, i); else openQuick(i);
};
function copyFrom(fromKey, meal = null) {
  const src = (db.days[fromKey]?.entries || []).filter(e => meal === null || mealOf(e) === meal);
  if (!src.length) return;
  const k = curDay, d = day(k), before = d.entries.length;
  src.forEach(e => d.entries.push({ ...e, meal: mealOf(e), t: Date.now() }));
  snapshot(k); save(); render();
  toast(`${src.length} ${src.length === 1 ? 'Eintrag' : 'Einträge'} übernommen`, () => { day(k).entries.splice(before); save(); render(); });
}
$('#repeatDay').onclick = () => copyFrom(addDays(curDay, -1));
$('#burned').onchange = e => { day().burned = num(e.target.value); snapshot(); save(); render(); };
$('#waterPlus').onclick = () => { day().water = (day().water || 0) + 1; save(); render(); };
$('#waterMinus').onclick = () => { day().water = Math.max(0, (day().water || 0) - 1); save(); render(); };

/* ---------- Lebensmittel-Liste ---------- */
function productLi(p) {
  return `<li data-id="${esc(p.id)}"><div class="main"><div class="name">${p.fav ? '<span class="fav">★</span> ' : ''}${esc(p.name)}</div>
    <div class="meta">${p.recipe ? 'Rezept · ' : p.brand ? esc(p.brand) + ' · ' : ''}${r0(p.kcal)} kcal · E ${fmt1(p.p)} · KH ${fmt1(p.c)} · F ${fmt1(p.f)} /100 g</div></div></li>`;
}
function sortedProducts(q, filter) {
  q = (q || '').toLowerCase().trim();
  return Object.values(db.products)
    .filter(p => !filter || filter(p))
    .filter(p => !q || (p.name + ' ' + (p.brand || '') + ' ' + (p.code || '')).toLowerCase().includes(q))
    .sort((a, b) => (!!b.fav - !!a.fav) || (b.last || 0) - (a.last || 0));
}
function renderProducts() {
  const ul = $('#productList');
  ul.innerHTML = sortedProducts($('#prodSearch').value).map(productLi).join('')
    || '<li class="empty">Noch keine Lebensmittel gespeichert. Gescannte Produkte landen automatisch hier und sind danach offline verfügbar.</li>';
}
$('#productList').onclick = ev => { const li = ev.target.closest('li[data-id]'); if (li) editProduct(db.products[li.dataset.id]); };
$('#prodSearch').oninput = renderProducts;
$('#newProductBtn').onclick = () => openProductForm(null);
$('#newRecipeBtn').onclick = () => openRecipe(null);
function editProduct(p) { if (p.recipe) openRecipe(p); else openProductForm(p); }

/* ---------- Verlauf ---------- */
let range = 7;
document.querySelectorAll('#rangeSeg button').forEach(b => b.onclick = () => {
  range = +b.dataset.r; document.querySelectorAll('#rangeSeg button').forEach(x => x.classList.toggle('on', x === b)); renderHistory();
});
function barChart(items) {
  const max = Math.max(...items.map(v => Math.max(v.val, v.goal * 1.2)), 1);
  return items.map(v => `<div class="col"><div class="bw"><i class="gl" style="bottom:${v.goal / max * 100}%"></i>
    <div class="b ${!v.val ? 'none' : v.val > v.goal ? 'over' : ''}" style="height:${v.val / max * 100}%"></div></div>
    <div class="d">${v.label}</div></div>`).join('');
}
function renderHistory() {
  const t = todayIso(), keys = [];
  for (let i = range - 1; i >= 0; i--) keys.push(addDays(t, -i));
  const info = k => { const d = db.days[k], g = goalsFor(k), b = d?.burned || 0, kcal = totals(k).kcal; return { k, kcal, goal: g.goal + b, tdee: g.tdee + b, logged: !!d?.entries.length }; };
  const vals = keys.map(info), logged = vals.filter(v => v.logged);
  let items;
  if (range === 365) {
    items = [];
    for (let m = 11; m >= 0; m--) {
      const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - m);
      const pre = iso(d).slice(0, 7), mv = logged.filter(v => v.k.startsWith(pre));
      const avg = f => mv.length ? mv.reduce((a, v) => a + v[f], 0) / mv.length : 0;
      items.push({ label: d.toLocaleDateString('de-DE', { month: 'short' }).slice(0, 3), val: avg('kcal'), goal: mv.length ? avg('goal') : db.settings.goal });
    }
    $('#chartTitle').textContent = 'Ø Kalorien pro Monat';
  } else {
    items = vals.map((v, i) => ({
      label: range === 7 ? dateOf(v.k).toLocaleDateString('de-DE', { weekday: 'short' }).slice(0, 2) : (i % 5 === 4 || i === vals.length - 1 ? dateOf(v.k).getDate() + '.' : ''),
      val: v.kcal, goal: v.goal }));
    $('#chartTitle').textContent = `Kalorien · letzte ${range} Tage`;
  }
  $('#chart').innerHTML = barChart(items);
  const sumDef = logged.reduce((a, v) => a + (v.tdee - v.kcal), 0);
  $('#avgEaten').textContent = logged.length ? fmt(logged.reduce((a, v) => a + v.kcal, 0) / logged.length) + ' kcal' : '–';
  $('#sumDeficit').textContent = logged.length ? fmt(sumDef) + ' kcal' : '–';
  $('#sumDeficit').className = 'val ' + (sumDef >= 0 ? 'accent' : 'neg');
  $('#daysOk').textContent = logged.length ? `${logged.filter(v => v.kcal <= v.goal).length} / ${logged.length}` : '–';
  const st = streak(); $('#streakVal').textContent = st ? `${st} ${st === 1 ? 'Tag' : 'Tage'}` : '–';
  $('#fatHint').textContent = logged.length && sumDef > 0 ? `≈ ${fmt1(sumDef / 7700)} kg Körperfett laut Kalorienbilanz (7.700 kcal ≈ 1 kg)` : '';
  renderWeight(keys[0]);
  const all = Object.keys(db.days).filter(k => db.days[k].entries.length).sort().reverse().slice(0, 90);
  $('#historyList').innerHTML = all.map(k => {
    const tt = totals(k), def = goalsFor(k).tdee + (db.days[k].burned || 0) - tt.kcal;
    return `<li data-k="${k}"><div class="main"><div class="name">${dateOf(k).toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}</div>
      <div class="meta">E ${r0(tt.p)} g · KH ${r0(tt.c)} g · F ${r0(tt.f)} g${db.weights[k] ? ' · ' + fmt1(db.weights[k]) + ' kg' : ''}</div></div>
      <div style="text-align:right"><div class="kc">${fmt(tt.kcal)} kcal</div><div class="meta ${def >= 0 ? 'accent' : 'neg'}">${def >= 0 ? 'Defizit ' + fmt(def) : 'Überschuss ' + fmt(-def)}</div></div></li>`;
  }).join('') || '<li class="empty">Noch kein Verlauf.</li>';
}
$('#historyList').onclick = ev => { const li = ev.target.closest('li[data-k]'); if (li) { curDay = li.dataset.k; show('today'); } };

/* ---------- Gewicht ---------- */
function renderWeight(fromKey) {
  const all = Object.entries(db.weights).sort(([a], [b]) => a < b ? -1 : 1);
  const pts = all.filter(([k]) => k >= fromKey);
  const last = all[all.length - 1];
  $('#weightInput').value = db.weights[todayIso()] ? fmt1(db.weights[todayIso()]) : '';
  $('#weightInput').placeholder = last ? `Gewicht heute (zuletzt ${fmt1(last[1])} kg)` : 'Gewicht heute in kg';
  const box = $('#weightChart');
  if (pts.length >= 2) {
    const W = 320, H = 130, P = 44;
    const ws = pts.map(p => p[1]), mn = Math.min(...ws) - 0.5, mx = Math.max(...ws) + 0.5;
    const t0 = dateOf(pts[0][0]).getTime(), t1 = dateOf(pts[pts.length - 1][0]).getTime() || t0 + 1;
    const x = k => P + (dateOf(k).getTime() - t0) / Math.max(t1 - t0, 1) * (W - 2 * P);
    const y = v => 8 + (mx - v) / (mx - mn) * (H - 30);
    const line = pts.map(([k, v]) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <polygon class="ar" points="${x(pts[0][0])},${H - 22} ${line} ${x(pts[pts.length - 1][0])},${H - 22}"/>
      <polyline class="ln" points="${line}"/>
      ${pts.length <= 40 ? pts.map(([k, v]) => `<circle cx="${x(k)}" cy="${y(v)}" r="3"/>`).join('') : ''}
      <text x="2" y="12">${fmt1(mx - 0.5)} kg</text><text x="2" y="${H - 26}">${fmt1(mn + 0.5)} kg</text>
      <text x="${P}" y="${H - 6}">${dateOf(pts[0][0]).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}</text>
      <text x="${W - P}" y="${H - 6}" text-anchor="end">${dateOf(pts[pts.length - 1][0]).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}</text>
    </svg>`;
    const change = pts[pts.length - 1][1] - pts[0][1];
    $('#weightTxt').textContent = `Aktuell ${fmt1(pts[pts.length - 1][1])} kg · ${change <= 0 ? '−' : '+'}${fmt1(Math.abs(change))} kg im Zeitraum`;
    // Vergleich: erwartet laut Defizit vs. tatsächlich
    let sumDef = 0, n = 0;
    for (let k = pts[0][0]; k < pts[pts.length - 1][0]; k = addDays(k, 1)) {
      const d = db.days[k]; if (!d?.entries.length) continue;
      sumDef += goalsFor(k).tdee + (d.burned || 0) - totals(k).kcal; n++;
    }
    $('#weightCompare').textContent = n >= 3
      ? `Laut Kalorienbilanz erwartet: ${sumDef >= 0 ? '−' : '+'}${fmt1(Math.abs(sumDef) / 7700)} kg · tatsächlich: ${change <= 0 ? '−' : '+'}${fmt1(Math.abs(change))} kg. Größere Abweichungen über mehrere Wochen? Dann den Verbrauch unter „Ziele“ anpassen. (Kurzfristig schwankt das Gewicht durch Wasser um 1–2 kg.)`
      : '';
  } else {
    box.innerHTML = '';
    $('#weightTxt').textContent = pts.length === 1 ? `Aktuell ${fmt1(pts[0][1])} kg – ab dem zweiten Eintrag siehst du hier eine Kurve.` : 'Trag regelmäßig dein Gewicht ein (am besten morgens nüchtern), dann siehst du hier deine Kurve.';
    $('#weightCompare').textContent = '';
  }
  $('#weightList').innerHTML = all.slice(-5).reverse().map(([k, v]) =>
    `<li data-w="${k}"><div class="main"><div class="name">${dateOf(k).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })}</div></div>
     <div class="kc">${fmt1(v)} kg</div><button class="del" data-wdel="${k}" aria-label="Löschen">×</button></li>`).join('');
}
$('#weightList').onclick = ev => {
  const k = ev.target.dataset.wdel; if (!k) return;
  const v = db.weights[k]; delete db.weights[k]; save(); renderHistory();
  toast('Gewicht gelöscht', () => { db.weights[k] = v; save(); renderHistory(); });
};
$('#weightSave').onclick = () => {
  const kg = num($('#weightInput').value);
  if (kg < 30 || kg > 350) return toast('Bitte ein gültiges Gewicht eingeben');
  db.weights[todayIso()] = r1(kg);
  if (db.body) db.body.w = r1(kg);
  let msg = 'Gewicht gespeichert';
  if (db.auto && db.body && db.body.h && db.body.a) {
    const old = db.settings.goal;
    applyGoals(computeGoals(db.body));
    if (db.settings.goal !== old) msg = `Gespeichert · Ziel angepasst: ${fmt(old)} → ${fmt(db.settings.goal)} kcal`;
  }
  save(); renderHistory(); toast(msg);
};
$('#weightInput').onkeydown = e => { if (e.key === 'Enter') $('#weightSave').click(); };

/* ---------- Einstellungen ---------- */
function renderSettings() {
  const s = db.settings;
  $('#sTdee').value = s.tdee; $('#sGoal').value = s.goal; $('#sP').value = s.p; $('#sC').value = s.c; $('#sF').value = s.f; $('#sWater').value = s.water;
  const b = db.body || {};
  const lastW = Object.entries(db.weights).sort(([a], [c]) => a < c ? -1 : 1).pop();
  $('#cW').value = b.w || (lastW ? lastW[1] : ''); $('#cH').value = b.h || ''; $('#cA').value = b.a || '';
  if (b.s) $('#cS').value = b.s; if (b.act) $('#cAct').value = b.act; if (b.def) $('#cDef').value = b.def;
  $('#cAuto').checked = !!db.auto;
  $('#lastBackup').textContent = db.lastBackup ? 'Letztes Backup: ' + new Date(db.lastBackup).toLocaleDateString('de-DE') : 'Noch kein Backup erstellt.';
}
function applyGoals(g) {
  db.settings = { ...db.settings, ...g };
  const td = db.days[todayIso()]; if (td) { td.goal = db.settings.goal; td.tdee = db.settings.tdee; }
}
$('#saveSettings').onclick = () => {
  applyGoals({ tdee: num($('#sTdee').value), goal: num($('#sGoal').value), p: num($('#sP').value), c: num($('#sC').value), f: num($('#sF').value), water: num($('#sWater').value) || 8 });
  save(); toast('Gespeichert'); render();
};
function computeGoals(b) {
  const bmr = 10 * b.w + 6.25 * b.h - 5 * b.a + (b.s === 'm' ? 5 : -161); // Mifflin-St Jeor
  const tdee = r0(bmr * b.act / 10) * 10, goal = tdee - b.def;
  const p = r0(b.w * 2), f = r0(b.w * 0.8), c = Math.max(0, r0((goal - p * 4 - f * 9) / 4));
  return { tdee, goal, p, c, f, bmr };
}
function readBody() {
  const b = { w: num($('#cW').value), h: num($('#cH').value), a: num($('#cA').value), s: $('#cS').value, act: num($('#cAct').value), def: num($('#cDef').value) };
  return b.w && b.h && b.a ? b : null;
}
$('#calcBtn').onclick = () => {
  const b = readBody();
  if (!b) return toast('Bitte Gewicht, Größe und Alter eingeben');
  db.body = b;
  const g = computeGoals(b); const { bmr, ...goals } = g;
  applyGoals(goals); save(); renderSettings();
  $('#calcOut').textContent = `Grundumsatz ≈ ${fmt(bmr)} kcal · Gesamtumsatz ≈ ${fmt(g.tdee)} kcal · Ziel ${fmt(g.goal)} kcal. Werte übernommen – du kannst sie oben noch anpassen.`;
};
$('#cAuto').onchange = e => {
  if (e.target.checked) {
    const b = readBody();
    if (!b) { e.target.checked = false; return toast('Bitte erst Gewicht, Größe und Alter eingeben'); }
    db.body = b;
  }
  db.auto = e.target.checked; save();
  toast(db.auto ? 'Ziele passen sich jetzt an dein Gewicht an' : 'Automatische Anpassung aus');
};

/* ---------- Backup ---------- */
$('#exportBtn').onclick = async () => {
  const name = `kalorien-backup-${todayIso()}.json`;
  const blob = new Blob([JSON.stringify(db, null, 1)], { type: 'application/json' });
  db.lastBackup = Date.now(); save(); renderSettings();
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Kalorien-Backup' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$('#importBtn').onclick = () => $('#importFile').click();
$('#importFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!d.days || !d.products) throw 0;
    if (!confirm('Backup einspielen? Aktuelle Daten werden ersetzt.')) return;
    localStorage.setItem(KEY, JSON.stringify(d)); db = load(); toast('Backup geladen'); render();
  } catch (_) { toast('Ungültige Backup-Datei'); }
  e.target.value = '';
};

/* ---------- Hinzufügen ---------- */
let addMeal = null;  // gewählte Mahlzeit für den nächsten Eintrag
function openAdd(meal) {
  addMeal = meal ?? defaultMeal();
  mealSeg($('#addMealSeg'), addMeal);
  $('#quickSearch').value = ''; renderQuick(); open('#addSheet');
}
$('#fab').onclick = () => openAdd(null);
function renderQuick() {
  $('#quickList').innerHTML = sortedProducts($('#quickSearch').value).slice(0, 30).map(productLi).join('')
    || '<li class="empty">Noch nichts gespeichert – scanne dein erstes Produkt.</li>';
}
$('#quickList').onclick = ev => { const li = ev.target.closest('li[data-id]'); if (!li) return; addMeal = segVal($('#addMealSeg')); close('#addSheet'); openAmount(db.products[li.dataset.id]); };
$('#quickSearch').oninput = renderQuick;
$('#addScan').onclick = () => { addMeal = segVal($('#addMealSeg')); close('#addSheet'); startScan('log'); };
$('#tabScan').onclick = () => { addMeal = null; startScan('log'); };
$('#addNewProd').onclick = () => { addMeal = segVal($('#addMealSeg')); close('#addSheet'); openProductForm(null); };
$('#addRecipe').onclick = () => { addMeal = segVal($('#addMealSeg')); close('#addSheet'); openRecipe(null); };
$('#addQuick').onclick = () => { addMeal = segVal($('#addMealSeg')); close('#addSheet'); openQuick(); };

/* Schnelleintrag */
let quickEdit = null;
function openQuick(i = null) {
  quickEdit = i; const e = i !== null ? day().entries[i] : {};
  mealSeg($('#qMeal'), i !== null ? mealOf(e) : (addMeal ?? defaultMeal()));
  $('#qName').value = e.name || ''; $('#qK').value = e.kcal ? r0(e.kcal) : '';
  $('#qP').value = e.p ? r1(e.p) : ''; $('#qC').value = e.c ? r1(e.c) : ''; $('#qF').value = e.f ? r1(e.f) : '';
  $('#qSave').textContent = i !== null ? 'Änderung speichern' : 'Eintragen';
  open('#quickSheet');
}
$('#qSave').onclick = () => {
  const k = num($('#qK').value);
  if (!k) return toast('Bitte Kalorien eingeben');
  const entry = { ...zero(), name: $('#qName').value.trim() || 'Schnelleintrag', kcal: k, p: num($('#qP').value), c: num($('#qC').value), f: num($('#qF').value), meal: segVal($('#qMeal')), t: Date.now() };
  if (quickEdit !== null) day().entries[quickEdit] = entry; else day().entries.push(entry);
  snapshot(); save(); close('#quickSheet'); addMeal = null; show('today'); toast('Eingetragen');
};

/* ---------- Menge / Makros ---------- */
let amountProd = null, amountEdit = null;
function openAmount(prod, editIndex = null) {
  amountProd = prod; amountEdit = editIndex;
  const e = editIndex !== null ? day().entries[editIndex] : null;
  $('#aName').textContent = prod.name;
  $('#aSub').textContent = prod.recipe ? `Rezept · ${prod.recipe.items.length} Zutaten` : [prod.brand, prod.code].filter(Boolean).join(' · ');
  $('#aFav').textContent = prod.fav ? '★' : '☆';
  mealSeg($('#aMeal'), e ? mealOf(e) : (addMeal ?? defaultMeal()));
  $('#aGrams').value = e ? fmt1(e.grams) : fmt1(prod.lastGrams || prod.portion || 100);
  const chips = [50, 100, 150, 200, 250];
  if (prod.portion && !chips.includes(prod.portion)) chips.unshift(prod.portion);
  $('#aChips').innerHTML = chips.map(g => `<button data-g="${g}">${g === prod.portion ? 'Portion ' : ''}${fmt1(g)} g</button>`).join('');
  $('#aPer100').textContent = `pro 100 g: ${r0(prod.kcal)} kcal · E ${fmt1(prod.p)} g · KH ${fmt1(prod.c)} g · F ${fmt1(prod.f)} g`;
  $('#aSave').textContent = e ? 'Änderung speichern' : 'Eintragen';
  updateAmount(); open('#amountSheet');
  setTimeout(() => { $('#aGrams').focus(); $('#aGrams').select(); }, 250);
}
$('#aChips').onclick = ev => { const b = ev.target.closest('[data-g]'); if (b) { $('#aGrams').value = fmt1(+b.dataset.g); updateAmount(); } };
function updateAmount() {
  const v = calc(amountProd, num($('#aGrams').value));
  $('#rK').textContent = fmt(v.kcal); $('#rP').textContent = fmt1(v.p); $('#rC').textContent = fmt1(v.c); $('#rF').textContent = fmt1(v.f);
  $('#aMicro').textContent = hasMicro(amountProd) ? microTxt(v) : '';
}
$('#aGrams').oninput = updateAmount;
$('#aGrams').onkeydown = e => { if (e.key === 'Enter') $('#aSave').click(); };
$('#aFav').onclick = () => {
  amountProd.fav = !amountProd.fav; save();
  $('#aFav').textContent = amountProd.fav ? '★' : '☆';
  toast(amountProd.fav ? 'Zu Favoriten hinzugefügt' : 'Aus Favoriten entfernt');
};
$('#aSave').onclick = () => {
  const g = num($('#aGrams').value);
  if (g <= 0) return toast('Bitte Grammzahl eingeben');
  const v = calc(amountProd, g);
  const entry = { pid: amountProd.id, name: amountProd.name, grams: g, ...v, meal: segVal($('#aMeal')), t: Date.now() };
  if (amountEdit !== null) day().entries[amountEdit] = entry; else day().entries.push(entry);
  amountProd.last = Date.now(); amountProd.lastGrams = g;
  snapshot(); save(); close('#amountSheet'); addMeal = null; show('today');
  toast(`${fmt(v.kcal)} kcal · ${MEALS[entry.meal]}`);
};
$('#aEdit').onclick = () => { close('#amountSheet'); editProduct(amountProd); };

/* ---------- Lebensmittel anlegen / bearbeiten ---------- */
let formProd = null, formDone = null;
function openProductForm(p, preset = {}, onSaved = null) {
  formProd = p; formDone = onSaved;
  const v = p || preset;
  $('#pTitle').textContent = p ? 'Lebensmittel bearbeiten' : 'Neues Lebensmittel';
  $('#pHint').textContent = preset.hint || '';
  $('#pName').value = v.name || ''; $('#pCode').value = v.code || '';
  const set = (id, x) => $(id).value = x == null || x === '' ? '' : fmt1(x);
  set('#pK', v.kcal); set('#pP', v.p); set('#pC', v.c); set('#pF', v.f);
  set('#pSugar', v.sugar); set('#pFiber', v.fiber); set('#pSalt', v.salt);
  $('#pPortion').value = v.portion ? fmt1(v.portion) : '';
  $('#pDelete').hidden = !p;
  open('#prodSheet');
}
$('#pSave').onclick = () => {
  const name = $('#pName').value.trim();
  if (!name) return toast('Bitte einen Namen eingeben');
  if ($('#pK').value === '') return toast('Bitte Kalorien pro 100 g eingeben');
  const code = $('#pCode').value.replace(/\D/g, '');
  const id = formProd ? formProd.id : (code || 'm' + Date.now());
  const opt = sel => $(sel).value === '' ? null : num($(sel).value);
  const prod = Object.assign(formProd || { id, src: 'manuell' }, {
    name, code, kcal: num($('#pK').value), p: num($('#pP').value), c: num($('#pC').value), f: num($('#pF').value),
    sugar: opt('#pSugar'), fiber: opt('#pFiber'), salt: opt('#pSalt'),
    portion: num($('#pPortion').value) || null, last: Date.now()
  });
  db.products[id] = prod; save(); close('#prodSheet');
  if (formDone) formDone(prod); else if (curView === 'products') renderProducts(); else openAmount(prod);
};
$('#pDelete').onclick = () => {
  if (!formProd || !confirm(`„${formProd.name}“ löschen? (Bereits eingetragene Mahlzeiten bleiben erhalten.)`)) return;
  delete db.products[formProd.id]; save(); close('#prodSheet'); render();
};

/* ---------- Rezepte ---------- */
let recipe = null;  // {prod, name, items:[{pid,grams}], total, portion}
function openRecipe(p) {
  recipe = p ? { prod: p, items: p.recipe.items.filter(i => db.products[i.pid]).map(i => ({ ...i })) } : { prod: null, items: [] };
  $('#rTitle').textContent = p ? 'Rezept bearbeiten' : 'Neues Rezept';
  $('#rName').value = p ? p.name : '';
  $('#rTotal').value = p?.recipe.total ? fmt1(p.recipe.total) : '';
  $('#rPortion').value = p?.portion ? fmt1(p.portion) : '';
  $('#rDelete').hidden = !p;
  $('#rSearch').value = ''; $('#rResults').innerHTML = '';
  renderRecipe(); open('#recipeSheet');
}
function recipeCalc() {
  const sum = zero(); let grams = 0;
  recipe.items.forEach(i => { const p = db.products[i.pid]; if (!p) return; const v = calc(p, i.grams); NUTR.forEach(n => sum[n] += v[n]); grams += i.grams; });
  const weight = num($('#rTotal').value) || grams;
  const per100 = zero(); if (weight) NUTR.forEach(n => per100[n] = r1(sum[n] / weight * 100));
  return { sum, grams, weight, per100 };
}
function renderRecipe() {
  $('#rItems').innerHTML = recipe.items.map((i, idx) => {
    const p = db.products[i.pid];
    return `<li class="ing"><div class="main"><div class="name">${esc(p.name)}</div><div class="meta">${fmt(calc(p, i.grams).kcal)} kcal</div></div>
      <input type="text" inputmode="decimal" autocomplete="off" data-ig="${idx}" value="${fmt1(i.grams)}"><span class="unit">g</span>
      <button class="del" data-idel="${idx}" aria-label="Entfernen">×</button></li>`;
  }).join('');
  $('#rEmpty').style.display = recipe.items.length ? 'none' : '';
  updateRecipePreview();
}
function updateRecipePreview() {
  const r = recipeCalc();
  $('#rPreview').innerHTML = recipe.items.length
    ? `Gesamt ${fmt(r.sum.kcal)} kcal · ${fmt(r.weight)} g<br><b>pro 100 g: ${fmt(r.per100.kcal)} kcal · E ${fmt1(r.per100.p)} g · KH ${fmt1(r.per100.c)} g · F ${fmt1(r.per100.f)} g</b>` : '';
  recipe.items.forEach((i, idx) => { const m = document.querySelector(`[data-ig="${idx}"]`)?.closest('li')?.querySelector('.meta'); if (m) m.textContent = fmt(calc(db.products[i.pid], i.grams).kcal) + ' kcal'; });
}
$('#rItems').oninput = ev => { const idx = ev.target.dataset.ig; if (idx !== undefined) { recipe.items[idx].grams = num(ev.target.value); updateRecipePreview(); } };
$('#rItems').onclick = ev => { const idx = ev.target.dataset.idel; if (idx !== undefined) { recipe.items.splice(idx, 1); renderRecipe(); } };
$('#rTotal').oninput = updateRecipePreview;
$('#rSearch').oninput = () => {
  const q = $('#rSearch').value.trim();
  $('#rResults').innerHTML = q ? sortedProducts(q, p => !recipe.prod || p.id !== recipe.prod.id).slice(0, 15).map(productLi).join('') || '<li class="empty">Nichts gefunden – scanne die Zutat oder lege sie unter „Lebensmittel“ an.</li>' : '';
};
$('#rResults').onclick = ev => {
  const li = ev.target.closest('li[data-id]'); if (!li) return;
  addIngredient(db.products[li.dataset.id]);
  $('#rSearch').value = ''; $('#rResults').innerHTML = '';
};
function addIngredient(p) {
  recipe.items.push({ pid: p.id, grams: p.portion || 100 });
  renderRecipe(); open('#recipeSheet');
  const inp = document.querySelector(`[data-ig="${recipe.items.length - 1}"]`); if (inp) { inp.focus(); inp.select(); }
}
$('#rScan').onclick = () => { close('#recipeSheet'); startScan('recipe'); };
$('#rSave').onclick = () => {
  const name = $('#rName').value.trim();
  if (!name) return toast('Bitte einen Namen für das Rezept eingeben');
  if (!recipe.items.length) return toast('Bitte mindestens eine Zutat hinzufügen');
  const r = recipeCalc();
  const id = recipe.prod ? recipe.prod.id : 'r' + Date.now();
  const prod = Object.assign(recipe.prod || { id, src: 'rezept' }, {
    name, brand: '', code: '', ...r.per100,
    recipe: { items: recipe.items.map(i => ({ pid: i.pid, grams: i.grams })), total: num($('#rTotal').value) || null },
    portion: num($('#rPortion').value) || null, last: Date.now()
  });
  db.products[id] = prod; save(); close('#recipeSheet');
  if (curView === 'products') { renderProducts(); toast('Rezept gespeichert'); } else openAmount(prod);
};
$('#rDelete').onclick = () => {
  if (!recipe.prod || !confirm(`Rezept „${recipe.prod.name}“ löschen?`)) return;
  delete db.products[recipe.prod.id]; save(); close('#recipeSheet'); render();
};

/* ---------- Barcode → Produkt ---------- */
function findByCode(code) { return db.products[code] || Object.values(db.products).find(p => p.code === code); }
async function fetchOFF(code) {
  const ctrl = new AbortController(); const to = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,product_name_de,brands,nutriments,serving_quantity`, { signal: ctrl.signal });
    const j = await r.json();
    if (j.status !== 1 || !j.product) return null;
    const pr = j.product, n = pr.nutriments || {};
    let kcal = n['energy-kcal_100g'];
    if (kcal == null && n['energy_100g'] != null) kcal = n['energy_100g'] / 4.184;
    const o = v => v == null || v === '' ? null : r1(num(v));
    return {
      name: pr.product_name_de || pr.product_name || 'Unbekanntes Produkt',
      brand: (pr.brands || '').split(',')[0].trim(),
      code, kcal: kcal != null ? r1(kcal) : null,
      p: r1(num(n.proteins_100g)), c: r1(num(n.carbohydrates_100g)), f: r1(num(n.fat_100g)),
      sugar: o(n.sugars_100g), fiber: o(n.fiber_100g), salt: o(n.salt_100g),
      portion: num(pr.serving_quantity) || null
    };
  } finally { clearTimeout(to); }
}
async function resolveCode(code) {
  const local = findByCode(code);
  if (local) return { prod: local };
  if (!navigator.onLine) return { preset: { code, hint: 'Du bist offline und dieses Produkt ist noch nicht gespeichert. Trag die Werte von der Verpackung ein – danach kennt die App es auch offline.' } };
  toast('Suche Produkt…');
  try {
    const p = await fetchOFF(code);
    if (!p) return { preset: { code, hint: 'Produkt nicht in der Datenbank gefunden. Trag die Werte von der Verpackung ein.' } };
    if (p.kcal == null) return { preset: { ...p, hint: 'Nährwerte unvollständig – bitte von der Verpackung ergänzen.' } };
    const prod = { id: code, src: 'openfoodfacts', last: Date.now(), ...p };
    db.products[code] = prod; save();
    return { prod };
  } catch (e) {
    return { preset: { code, hint: 'Keine Verbindung zur Produktdatenbank. Trag die Werte von der Verpackung ein.' } };
  }
}
async function handleCode(code, mode = 'log') {
  code = String(code).replace(/\D/g, '');
  if (!code) { if (mode === 'recipe') open('#recipeSheet'); return; }
  const r = await resolveCode(code);
  const done = mode === 'recipe' ? addIngredient : p => openAmount(p);
  if (r.prod) done(r.prod); else openProductForm(null, r.preset, done);
}

/* ---------- Scanner ---------- */
let stream = null, zxReader = null, scanTimer = null, scanning = false, scanMode = 'log', torchOn = false;
async function startScan(mode = 'log') {
  scanMode = mode; torchOn = false;
  open('#scanSheet'); $('#manualCode').value = ''; $('#scanMsg').textContent = 'Kamera wird gestartet…';
  $('#torchBtn').hidden = true; $('#torchBtn').classList.remove('on');
  scanning = true;
  const video = $('#video');
  const constraints = { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false };
  try {
    let detector = null;
    if ('BarcodeDetector' in window) {
      try {
        const fm = await BarcodeDetector.getSupportedFormats();
        const want = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'].filter(f => fm.includes(f));
        if (want.length) detector = new BarcodeDetector({ formats: want });
      } catch (_) {}
    }
    if (detector) {
      stream = await navigator.mediaDevices.getUserMedia(constraints);
      video.srcObject = stream; await video.play();
      const loop = async () => {
        if (!scanning) return;
        try { const r = await detector.detect(video); if (r.length) return found(r[0].rawValue); } catch (_) {}
        scanTimer = setTimeout(loop, 150);
      };
      loop();
    } else {
      const hints = new Map(), F = ZXing.BarcodeFormat;
      hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128]);
      hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
      zxReader = new ZXing.BrowserMultiFormatReader(hints, 200);
      await zxReader.decodeFromConstraints(constraints, video, res => { if (res && scanning) found(res.getText()); });
    }
    $('#scanMsg').textContent = mode === 'recipe' ? 'Zutat scannen' : 'Barcode in den Rahmen halten';
    setupTorch();
  } catch (e) {
    $('#scanMsg').textContent = 'Kamera nicht verfügbar – Barcode unten eintippen';
  }
}
function videoTrack() { const s = $('#video').srcObject; return s && s.getVideoTracks ? s.getVideoTracks()[0] : null; }
function setupTorch() {
  setTimeout(() => {
    const t = videoTrack();
    const caps = t && t.getCapabilities ? t.getCapabilities() : {};
    $('#torchBtn').hidden = !caps.torch;
  }, 500);
}
$('#torchBtn').onclick = async () => {
  const t = videoTrack(); if (!t) return;
  torchOn = !torchOn;
  try { await t.applyConstraints({ advanced: [{ torch: torchOn }] }); $('#torchBtn').classList.toggle('on', torchOn); $('#torchBtn').textContent = torchOn ? 'Licht aus' : 'Licht'; }
  catch (_) { torchOn = false; toast('Licht wird auf diesem Gerät nicht unterstützt'); }
};
function stopScan(reopen = true) {
  scanning = false; clearTimeout(scanTimer);
  if (zxReader) { try { zxReader.reset(); } catch (_) {} zxReader = null; }
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  const v = $('#video'); if (v.srcObject) { try { v.srcObject.getTracks().forEach(t => t.stop()); } catch (_) {} v.srcObject = null; }
  $('#torchBtn').textContent = 'Licht';
  close('#scanSheet');
  if (reopen && scanMode === 'recipe') open('#recipeSheet');
}
function found(code) {
  if (!scanning) return;
  if (navigator.vibrate) navigator.vibrate(60);
  const mode = scanMode; stopScan(false); handleCode(code, mode);
}
$('#scanClose').onclick = () => stopScan(true);
$('#manualGo').onclick = () => { const c = $('#manualCode').value, mode = scanMode; stopScan(false); handleCode(c, mode); };
$('#manualCode').onkeydown = e => { if (e.key === 'Enter') $('#manualGo').click(); };

/* ---------- Start ---------- */
let lastToday = todayIso();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (scanning) stopScan(true); return; }
  const t = todayIso();
  if (t !== lastToday) { if (curDay === lastToday) curDay = t; lastToday = t; render(); }
});
show('today');
if (Object.keys(db.days).length > 3 && Date.now() - (db.lastBackup || db.firstUse || 0) > 14 * 864e5) setTimeout(() => toast('Tipp: Mach mal wieder ein Backup (Ziele → Daten)'), 1500);
if (!db.firstUse) { db.firstUse = Date.now(); save(); }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
// Abbrechen im Lebensmittel-Formular während eines Rezepts → zurück zum Rezept
$('#prodSheet').addEventListener('click', e => {
  if ((e.target.matches('[data-close]') || e.target.id === 'prodSheet') && formDone === addIngredient) setTimeout(() => open('#recipeSheet'));
});
