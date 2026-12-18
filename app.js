import * as db from './db.js';
import * as C from './calc.js';
import * as AI from './ai.js';
import { I, LOGO } from './icons.js';

/* ---------- utilidades ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Math.round(n || 0).toLocaleString('es-CO');
const fmt1 = (n) => (Math.round((n || 0) * 10) / 10).toLocaleString('es-CO', { maximumFractionDigits: 1 });
const numIn = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clone = (o) => JSON.parse(JSON.stringify(o));
const MEALS = { desayuno: 'Desayuno', almuerzo: 'Almuerzo', snack: 'Snack', cena: 'Cena' };
const MEAL_ORDER = ['desayuno', 'almuerzo', 'snack', 'cena'];
const COL = { p: '#2E7BFF', c: '#33D1FF', f: '#C9D6EA' };
const SHORTCUT_NAME = 'FitCal Salud';
const QR_LIB = 'https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js';

const longDate = (k) => C.parseKey(k).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' });
const shortDate = (k) => C.parseKey(k).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' });
const dayLabel = (k) => {
  const t = C.dateKey();
  if (k === t) return 'Hoy';
  if (k === C.addDays(t, -1)) return 'Ayer';
  return C.parseKey(k).toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
};

/* ---------- estado ---------- */
const S = {
  profile: null, settings: {}, days: {}, weights: [], measures: [], products: {}, recents: [], saved: [],
  tab: 'hoy', date: C.dateKey(), range: 90, weekOffset: 0,
};
const day = (k = S.date) => (S.days[k] ||= { foods: [], water: 0, exercises: [], steps: null });
const saveDay = (k = S.date) => db.set('day:' + k, S.days[k]);
const save = (key) => db.set(key, S[key]);

async function load() {
  const all = await db.all();
  S.profile = all.profile || null;
  S.settings = { ...(all.settings || {}) };
  S.weights = all.weights || [];
  S.measures = all.measures || [];
  S.products = all.products || {};
  S.recents = all.recents || [];
  S.saved = all.saved || [];
  S.days = {};
  for (const k of Object.keys(all)) if (k.startsWith('day:')) S.days[k.slice(4)] = all[k];
}

/* ---------- UI base ---------- */
function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'toast on' + (err ? ' err' : '');
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.className = 'toast' + (err ? ' err' : '')), err ? 4200 : 2400);
}

let sheetOnClose = null;
function openSheet(html, { onClose } = {}) {
  const sh = $('#sheet');
  sh.innerHTML = `<div class="grab"></div><button class="sheet-close" data-a="closeSheet" aria-label="Cerrar">${I.x}</button>${html}`;
  sh.scrollTop = 0;
  sheetOnClose = onClose || null;
  requestAnimationFrame(() => { $('#backdrop').classList.add('on'); sh.classList.add('on'); });
}
function closeSheet() {
  $('#backdrop').classList.remove('on'); $('#sheet').classList.remove('on');
  stopScanner();
  if (sheetOnClose) { const f = sheetOnClose; sheetOnClose = null; f(); }
}

function ring(pct, size, stroke, color, track = '#1C2028') {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(1, pct || 0));
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="transform:rotate(-90deg)">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="${track}" stroke-width="${stroke}" fill="none"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="${color}" stroke-width="${stroke}" fill="none" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p)}" style="transition:stroke-dashoffset .6s cubic-bezier(.2,.8,.2,1)"/></svg>`;
}

function render() {
  if (!S.profile) return renderOnboarding();
  $('#app').innerHTML = `<main id="view"></main>
  <nav class="tabbar">
    ${tabBtn('hoy', 'Hoy', I.home)}${tabBtn('progreso', 'Progreso', I.chart)}
    <button class="fab" data-a="openAdd" aria-label="Agregar">${I.plus}</button>
    ${tabBtn('actividad', 'Actividad', I.flame)}${tabBtn('ajustes', 'Ajustes', I.gear)}
  </nav>`;
  renderView();
}
function tabBtn(id, label, icon) { return `<button class="tab ${S.tab === id ? 'on' : ''}" data-a="tab" data-t="${id}">${icon}<span>${label}</span></button>`; }
function renderView(animate = false) {
  const v = $('#view'); if (!v) return render();
  const views = { hoy: vHoy, progreso: vProgreso, actividad: vActividad, ajustes: vAjustes };
  v.innerHTML = views[S.tab]();
  if (animate) { v.classList.remove('view-enter'); void v.offsetWidth; v.classList.add('view-enter'); }
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.t === S.tab));
}

/* ---------- HOY ---------- */
function weekStrip() {
  const ms = { ...S, _m: C.maintenance(S) };
  const sel = C.parseKey(S.date);
  const monday = C.addDays(S.date, -((sel.getDay() + 6) % 7));
  const today = C.dateKey();
  const L = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  let h = '<div class="week">';
  for (let i = 0; i < 7; i++) {
    const k = C.addDays(monday, i);
    const t = C.dayTotals(S.days[k]);
    const pct = t.kcal / C.plan(ms, k).target;
    const col = pct > 1.08 ? '#FF5A6A' : '#2E7BFF';
    h += `<button class="wd ${k === S.date ? 'sel' : ''} ${k > today ? 'future' : ''}" data-a="pickDate" data-k="${k}">
      <span class="l">${L[i]}</span>
      <span class="c">${t.kcal ? ring(pct, 36, 3, col, '#1C2028') : `<svg width="36" height="36"><circle cx="18" cy="18" r="16.5" stroke="#2A2F38" stroke-width="1.5" stroke-dasharray="3 3" fill="none"/></svg>`}<span class="num" style="position:relative">${C.parseKey(k).getDate()}</span></span>
    </button>`;
  }
  return h + '</div>';
}

function vHoy() {
  const d = day(); const p = C.plan(S, S.date); const t = C.dayTotals(d);
  const b = C.burned(d, S.profile, p.kg);
  const left = p.target - t.kcal;
  const over = left < 0;
  const isToday = S.date === C.dateKey();
  const wGoal = C.waterGoal(S, d);
  const wat = C.dayWater(d);
  const showHealth = isToday && new Date().getHours() >= 20 && !d.healthImportedAt;

  const macro = (k, label, icon, eaten, goal) => {
    const rem = goal - eaten;
    return `<div class="card macro"><div class="v num">${fmt(Math.abs(rem))}g</div><div class="k">${label} ${rem < 0 ? 'de más' : 'restante'}</div>
      <div class="ring-wrap">${ring(eaten / goal, 62, 6, rem < 0 ? '#FF5A6A' : COL[k])}<div class="ico" style="color:${COL[k]}">${icon}</div></div></div>`;
  };

  const groups = MEAL_ORDER.map((m) => ({ m, items: (d.foods || []).filter((f) => f.meal === m) })).filter((g) => g.items.length);

  return `
  <div class="top">
    <div class="brand"><span class="brand-mark">${LOGO}</span>FitCal</div>
    <button class="pill" data-a="pickDate" data-k="${C.dateKey()}">${isToday ? `Hola, ${esc(S.profile.name || '')}` : 'Volver a hoy'}</button>
  </div>
  ${weekStrip()}
  ${showHealth ? `<button class="banner" style="width:100%;text-align:left" data-a="healthImport"><span class="icon-chip" style="background:rgba(255,255,255,.12);color:#fff">${I.heart}</span><span class="grow"><span class="t">Importar datos de Salud</span><br><span class="s">Pasos y entrenamiento de Hevy de hoy</span></span><span class="chev">${I.chev}</span></button>` : ''}
  <div class="card hero tap" data-a="tab" data-t="progreso">
    <div>
      <div class="big num">${fmt(Math.abs(left))}</div>
      <div class="lbl">${over ? 'Calorías de más' : 'Calorías restantes'}</div>
      <div class="sub">${p.dynamic
        ? `<span><b class="num">${fmt(p.baseTarget)}</b> base</span><span><b class="num">+${fmt(b.total)}</b> ejercicio</span><span><b class="num">−${fmt(t.kcal)}</b> comidas</span>`
        : `<span><b class="num">${fmt(t.kcal)}</b> comidas</span><span><b class="num">${fmt(b.total)}</b> quemadas</span>`}</div>
    </div>
    <div class="ring-wrap">${ring(t.kcal / p.target, 112, 10, over ? '#FF5A6A' : 'url(#g1)')}<div class="ico">${I.flame}</div>
      <svg width="0" height="0" style="position:absolute"><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5AA2FF"/><stop offset="1" stop-color="#2E7BFF"/></linearGradient></defs></svg></div>
  </div>
  <div class="grid3" style="margin-top:12px">
    ${macro('p', 'Proteína', I.meat, t.p, p.macros.p)}
    ${macro('c', 'Carbos', I.grain, t.c, p.macros.c)}
    ${macro('f', 'Grasas', I.avocado, t.f, p.macros.f)}
  </div>
  <div class="card water" style="margin-top:12px">
    <div class="row between">
      <div class="row"><span class="icon-chip">${I.drop}</span><div><div style="font-weight:700">Agua</div><div class="small muted">Meta ${fmt(wGoal)} ml${wat.foods ? ` · ${fmt(wat.foods)} de bebidas` : ''}</div></div></div>
      <button class="num" data-a="waterCustom" style="font-size:24px;font-weight:800;letter-spacing:-.03em">${fmt(wat.total)}<span class="muted" style="font-size:14px;font-weight:600"> ml</span></button>
    </div>
    <div class="water-bar"><i style="width:${Math.min(100, (wat.total / wGoal) * 100)}%"></i></div>
    <div class="water-btns">
      <button class="wbtn" data-a="water" data-ml="-250">−250</button>
      <button class="wbtn" data-a="water" data-ml="300">+300</button>
      <button class="wbtn" data-a="water" data-ml="500">+500</button>
      <button class="wbtn primary" data-a="waterCustom">Otra</button>
    </div>
  </div>
  <div class="section-title">Comidas <span class="small muted num">${fmt(t.kcal)} / ${fmt(p.target)} kcal</span></div>
  ${groups.length ? groups.map((g) => `
    <div class="meal-h"><span>${MEALS[g.m]}</span><span class="num">${fmt(g.items.reduce((s, x) => s + x.kcal, 0))} kcal</span></div>
    ${g.items.map(foodRow).join('')}`).join('')
    : `<div class="empty"><b>Aún no hay comidas ${isToday ? 'hoy' : 'este día'}</b>Toca <span style="color:var(--blue2);font-weight:700">+</span> para escanear tu plato o un código de barras.</div>`}
  `;
}

function foodRow(f) {
  const time = f.time ? new Date(f.time).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' }) : '';
  return `<button class="food" style="width:100%;text-align:left" data-a="editFood" data-id="${f.id}">
    ${f.thumb ? `<img class="thumb" src="${f.thumb}" alt="">` : `<span class="thumb">${f.source === 'barcode' ? I.barcode : I.plate}</span>`}
    <div class="grow"><div class="n">${esc(f.name)}</div>
      <div class="m num"><span style="color:${COL.p}">P ${fmt(f.p)}g</span><span style="color:${COL.c}">C ${fmt(f.c)}g</span><span style="color:${COL.f}">G ${fmt(f.f)}g</span>${C.foodWater(f) >= 1 ? `<span style="color:var(--cyan)">💧${fmt(C.foodWater(f))} ml</span>` : ''}</div></div>
    <div><div class="kc num">${fmt(f.kcal)}</div><div class="t">kcal${time ? ' · ' + time : ''}</div></div>
  </button>`;
}

/* ---------- AGREGAR ---------- */
function openAdd() {
  const rec = S.recents.slice(0, 15);
  openSheet(`
    <h2>Agregar</h2><p class="lead">${S.date === C.dateKey() ? 'Registra lo que comiste hoy' : 'Registrando en ' + dayLabel(S.date).toLowerCase()}</p>
    <div class="tiles">
      <button class="tile hero-tile" data-a="photo"><span class="ic">${I.camera}</span><span><b>Escanear comida</b><span>Toma una foto de tu plato</span></span></button>
      <button class="tile" data-a="scanBarcode"><span class="ic">${I.barcode}</span><span><b>Código de barras</b><span>Productos empacados</span></span></button>
      <button class="tile" data-a="describe"><span class="ic">${I.pen}</span><span><b>Describir</b><span>Escribe qué comiste</span></span></button>
      <button class="tile" data-a="savedSheet"><span class="ic">${I.bookmark}</span><span><b>Mis productos</b><span>${S.saved.length ? `${S.saved.length} guardado${S.saved.length === 1 ? '' : 's'}` : 'Ingredientes guardados'}</span></span></button>
      <button class="tile" data-a="photo" data-lib="1"><span class="ic">${I.image}</span><span><b>Desde galería</b><span>Foto que ya tomaste</span></span></button>
      <button class="tile" data-a="cardioSheet"><span class="ic">${I.walk}</span><span><b>Cardio</b><span>Caminata, caminadora</span></span></button>
      <button class="tile" data-a="weightSheet"><span class="ic">${I.scale}</span><span><b>Peso</b><span>Registra tu peso</span></span></button>
      <button class="tile" data-a="waterCustom"><span class="ic">${I.drop}</span><span><b>Agua</b><span>Cantidad personalizada</span></span></button>
    </div>
    ${rec.length ? `<div class="section-title" style="margin-top:22px">Recientes</div>
      ${rec.map((r, i) => `<button class="food" style="width:100%;text-align:left" data-a="addRecent" data-i="${i}">
        ${r.thumb ? `<img class="thumb" src="${r.thumb}" alt="">` : `<span class="thumb">${r.source === 'barcode' ? I.barcode : I.plate}</span>`}
        <div class="grow"><div class="n">${esc(r.name)}</div><div class="m num"><span>P ${fmt(r.p)}g · C ${fmt(r.c)}g · G ${fmt(r.f)}g</span></div></div>
        <div class="kc num">${fmt(r.kcal)}</div></button>`).join('')}` : ''}
  `);
}

/* ---------- IA: estado en vivo ---------- */
const hasAI = () => Object.values(AI.PROVIDERS).some((p) => (S.settings[p.keyField] || '').trim());
const aiStatus = () => `<p class="small muted" id="ai-status" style="min-height:18px;margin-top:6px"></p>`;
const onTry = (label) => { const el = $('#ai-status'); if (el) el.textContent = 'Usando ' + label + '…'; };

/* ---------- fotos ---------- */
function pickFile({ capture = true } = {}) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    if (capture) inp.setAttribute('capture', 'environment');
    inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.onchange = () => { resolve(inp.files[0] || null); inp.remove(); };
    inp.click();
  });
}

function loadImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => { res(img); setTimeout(() => URL.revokeObjectURL(url), 1000); };
    img.onerror = () => rej(new Error('No pude abrir la imagen'));
    img.src = url;
  });
}
function toJpeg(img, max, q) {
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}
function squareThumb(img, size = 160) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const m = Math.min(img.naturalWidth, img.naturalHeight);
  c.getContext('2d').drawImage(img, (img.naturalWidth - m) / 2, (img.naturalHeight - m) / 2, m, m, 0, 0, size, size);
  return c.toDataURL('image/jpeg', 0.7);
}
async function prepImage(file) {
  const img = await loadImage(file);
  const full = toJpeg(img, 1024, 0.82);
  return { full, base64: full.split(',')[1], thumb: squareThumb(img), preview: toJpeg(img, 720, 0.75) };
}

async function photoFlow(fromLibrary) {
  const file = await pickFile({ capture: !fromLibrary });
  if (!file) return;
  let im;
  try { im = await prepImage(file); } catch (e) { return toast(e.message, true); }
  openSheet(`<div class="analyzing"><div class="shimmer"><img src="${im.preview}" alt=""></div>
    <div class="spinner"></div><h2>Analizando tu comida…</h2><p class="lead">Identificando ingredientes y porciones</p>${aiStatus()}</div>`);
  try {
    const r = await AI.analyzePhoto(S.settings, im.base64, '', onTry);
    if (!r.items.length) { closeSheet(); return toast('No encontré comida en la foto. Prueba con otra.', true); }
    openEditor(draftFromAI(r, { thumb: im.thumb, preview: im.preview, source: 'foto' }));
  } catch (e) { closeSheet(); toast(e.message, true); }
}

function draftFromAI(r, extra = {}) {
  return {
    name: r.name, meal: C.mealForTime(), portion: 1, confidence: r.confidence, note: [r.note, AI.lastUsed && `vía ${AI.lastUsed}`].filter(Boolean).join(' · '),
    items: r.items.map((it) => ({ ...it, base: { grams: it.grams, kcal: it.kcal, p: it.p, c: it.c, f: it.f, w: it.w } })),
    ...extra,
  };
}

/* ---------- editor de comida ---------- */
let draft = null;
function totalsOf(d) {
  const t = { kcal: 0, p: 0, c: 0, f: 0, grams: 0 };
  for (const it of d.items) { t.kcal += it.kcal; t.p += it.p; t.c += it.c; t.f += it.f; t.grams += it.grams || 0; }
  for (const k in t) t[k] *= d.portion || 1;
  return t;
}
function totalsHtml(t) {
  return `<div class="tot main"><div class="v num">${fmt(t.kcal)}</div><div class="k">kcal</div></div>
    <div class="tot"><div class="v num">${fmt(t.p)}g</div><div class="k"><i class="dot" style="background:${COL.p}"></i>Prot.</div></div>
    <div class="tot"><div class="v num">${fmt(t.c)}g</div><div class="k"><i class="dot" style="background:${COL.c}"></i>Carbos</div></div>
    <div class="tot"><div class="v num">${fmt(t.f)}g</div><div class="k"><i class="dot" style="background:${COL.f}"></i>Grasa</div></div>`;
}
function itemMeta(it) { const w = C.itemWater(it); return `${fmt(it.kcal)} kcal · P ${fmt(it.p)} · C ${fmt(it.c)} · G ${fmt(it.f)}${w >= 1 ? ` · 💧${fmt(w)} ml` : ''}`; }
function waterLine(d) { const w = d.items.reduce((s, it) => s + C.itemWater(it), 0) * (d.portion || 1); return w >= 1 ? `💧 Aporta <b>${fmt(w)} ml</b> a tu meta de agua` : ''; }

function openEditor(d) {
  draft = d;
  const editing = !!d.id;
  const confTxt = { alta: 'Confianza alta', media: 'Confianza media', baja: 'Confianza baja' }[d.confidence];
  openSheet(`
    ${d.preview || d.thumb ? `<img class="photo-hero" src="${d.preview || d.thumb}" alt="">` : ''}
    <div class="field"><input class="input" id="ed-name" value="${esc(d.name)}" style="font-size:22px;font-weight:800;padding:12px 14px" data-in="edName"></div>
    ${confTxt ? `<div class="row" style="gap:8px;flex-wrap:wrap"><span class="conf">${I.sparkle.replace('<svg', '<svg width="13" height="13"')}${confTxt}</span>${d.note ? `<span class="small muted">${esc(d.note)}</span>` : ''}</div>` : ''}
    <div class="totals" id="ed-totals">${totalsHtml(totalsOf(d))}</div>
    <p class="small muted" id="ed-water" style="margin:-4px 2px 0">${waterLine(d)}</p>
    <div class="row between" style="margin:16px 0 6px"><b>Porción</b>
      <div class="stepper" style="width:170px"><button data-a="portion" data-d="-0.25">−</button><input id="ed-portion" class="num" inputmode="decimal" value="${fmt1(d.portion)}" data-in="edPortion"><button data-a="portion" data-d="0.25">+</button></div>
    </div>
    <div style="margin-top:14px"><b>Ingredientes</b> <span class="small muted">· toca uno para editarlo o cambiarlo</span></div>
    <div id="ed-items">${d.items.map((it, i) => `
      <div class="item" data-row="${i}"><button style="text-align:left" data-a="edItem" data-i="${i}"><div class="in">${esc(it.name)} <span style="color:var(--blue2)">${I.pen.replace('<svg', '<svg width="12" height="12"')}</span></div><div class="im num">${itemMeta(it)}</div></button>
        <div class="input-unit"><input class="num" inputmode="decimal" value="${it.grams ? fmt(it.grams) : ''}" placeholder="—" data-in="edGrams" data-i="${i}"><span class="u" style="right:8px;font-size:12px">g</span></div>
        <button class="x" data-a="edDelItem" data-i="${i}">${I.x.replace('<svg', '<svg width="16" height="16"')}</button></div>`).join('')}
    </div>
    <div class="grid2" style="margin-top:12px">
      <button class="btn ghost sm" style="width:100%" data-a="edItem" data-i="-1">${I.plus.replace('<svg', '<svg width="15" height="15"')} Añadir ingrediente</button>
      <button class="btn ghost sm" style="width:100%" data-a="edFix">${I.sparkle.replace('<svg', '<svg width="15" height="15"')} Corregir con IA</button>
    </div>
    <div class="field" style="margin-top:18px"><label>Comida</label><div class="chips">${MEAL_ORDER.map((m) => `<button class="chip ${d.meal === m ? 'on' : ''}" data-a="edMeal" data-m="${m}">${MEALS[m]}</button>`).join('')}</div></div>
    <div class="btns">
      <button class="btn blue" data-a="edSave">${I.check.replace('<svg', '<svg width="20" height="20"')} ${editing ? 'Guardar cambios' : 'Registrar'}</button>
      <button class="btn ghost" data-a="edSaveProducts">${I.bookmark.replace('<svg', '<svg width="18" height="18"')} Guardar en mis productos</button>
      <button class="btn ghost" data-a="swaps">${I.swap.replace('<svg', '<svg width="18" height="18"')} Ver alternativas más saludables</button>
      ${editing ? `<button class="btn danger" data-a="edDelete">Eliminar</button>` : ''}
    </div>`);
}
function refreshEditor() {
  $('#ed-totals').innerHTML = totalsHtml(totalsOf(draft));
  const we = $('#ed-water'); if (we) we.innerHTML = waterLine(draft);
  draft.items.forEach((it, i) => { const r = $(`[data-row="${i}"] .im`); if (r) r.textContent = itemMeta(it); });
}

/* ---------- editar un ingrediente ---------- */
let itemEdit = null; // { i, it }  (i = -1 → nuevo)
function openItemEditor(i) {
  const it = i >= 0 ? clone(draft.items[i]) : { name: '', grams: 100, kcal: 0, p: 0, c: 0, f: 0, base: { grams: 100, kcal: 0, p: 0, c: 0, f: 0 } };
  itemEdit = { i, it };
  renderItemEditor();
}
function renderItemEditor() {
  const { i, it } = itemEdit;
  const v = (x) => (x ? fmt1(x) : '');
  openSheet(`<h2>${i >= 0 ? 'Editar ingrediente' : 'Añadir ingrediente'}</h2><p class="lead">Corrige los valores a mano o reemplázalo con una de las opciones de abajo</p>
    <div class="field"><label>Nombre</label><input class="input" id="it-name" value="${esc(it.name)}" placeholder="Ej: Arroz blanco"></div>
    <div class="field"><label>Cantidad</label><div class="input-unit"><input class="input num" id="it-g" inputmode="decimal" value="${v(it.grams)}" data-in="itGrams"><span class="u">g</span></div>
      <p class="note">Al cambiar los gramos se recalculan los valores de abajo.</p></div>
    <div class="f2">
      <div class="field"><label>Calorías</label><div class="input-unit"><input class="input num" id="it-kcal" inputmode="decimal" value="${v(it.kcal)}"><span class="u">kcal</span></div></div>
      <div class="field"><label>Proteína</label><div class="input-unit"><input class="input num" id="it-p" inputmode="decimal" value="${v(it.p)}"><span class="u">g</span></div></div>
      <div class="field"><label>Carbohidratos</label><div class="input-unit"><input class="input num" id="it-c" inputmode="decimal" value="${v(it.c)}"><span class="u">g</span></div></div>
      <div class="field"><label>Grasa</label><div class="input-unit"><input class="input num" id="it-f" inputmode="decimal" value="${v(it.f)}"><span class="u">g</span></div></div>
    </div>
    <div class="field"><label>Agua que aporta (bebidas y líquidos)</label><div class="input-unit"><input class="input num" id="it-w" inputmode="decimal" value="${v(C.itemWater(it))}" placeholder="0"><span class="u">ml</span></div>
      <p class="note">Se suma solo a tu contador de agua del día. Déjalo en 0 si es un alimento sólido.</p></div>
    <div class="section-title" style="margin-top:8px">Reemplazar o completar con</div>
    <div class="field"><div class="row"><input class="input" id="it-desc" placeholder="Ej: 1 taza de quinoa cocida"><button class="btn blue sm" data-a="itAI">${I.sparkle.replace('<svg', '<svg width="16" height="16"')}</button></div>
      <p class="note">Escribe qué es en realidad y la IA calcula sus valores.</p></div>
    <div class="grid2">
      <button class="btn ghost sm" style="width:100%" data-a="itLabel">${I.camera.replace('<svg', '<svg width="15" height="15"')} Tabla nutricional</button>
      <button class="btn ghost sm" style="width:100%" data-a="itRecent">${I.clock.replace('<svg', '<svg width="15" height="15"')} De recientes</button>
      <button class="btn ghost sm" style="width:100%;grid-column:span 2" data-a="itSaved">${I.bookmark.replace('<svg', '<svg width="15" height="15"')} De mis productos</button>
    </div>
    <div class="btns"><button class="btn blue" data-a="itSave">${i >= 0 ? 'Aplicar cambios' : 'Añadir al plato'}</button>
      <button class="btn ghost" data-a="itStore">${I.bookmark.replace('<svg', '<svg width="18" height="18"')} Guardar en mis productos</button>
      <button class="btn ghost" data-a="itBack">Volver</button></div>`);
}
function readItemForm() {
  const it = itemEdit.it;
  it.name = $('#it-name').value.trim() || it.name || 'Ingrediente';
  it.grams = numIn($('#it-g').value) || 0;
  for (const k of ['kcal', 'p', 'c', 'f']) it[k] = numIn($('#it-' + k).value) || 0;
  it.w = numIn($('#it-w').value) || 0;
  it.base = { grams: it.grams, kcal: it.kcal, p: it.p, c: it.c, f: it.f, w: it.w };
  return it;
}
function applyItems(newItems) {
  const list = newItems.map((x) => ({ ...x, base: x.base || { grams: x.grams, kcal: x.kcal, p: x.p, c: x.c, f: x.f, w: x.w } }));
  if (itemEdit.i >= 0) draft.items.splice(itemEdit.i, 1, ...list); else draft.items.push(...list);
  itemEdit = null; openEditor(draft);
}
async function itemFromAI() {
  const txt = $('#it-desc').value.trim();
  if (!txt) return toast('Escribe qué ingrediente es', true);
  openSheet(`<div class="analyzing"><div class="spinner"></div><h2>Calculando…</h2><p class="lead">${esc(txt)}</p>${aiStatus()}</div>`);
  try {
    const r = await AI.analyzeText(S.settings, txt, onTry);
    if (!r.items.length) throw new Error('No entendí ese alimento');
    applyItems(r.items); toast('Ingrediente actualizado');
  } catch (e) { renderItemEditor(); toast(e.message, true); }
}
async function itemFromLabel() {
  readItemForm();
  const file = await pickFile({ capture: true }); if (!file) return;
  let im; try { im = await prepImage(file); } catch (e) { return toast(e.message, true); }
  openSheet(`<div class="analyzing"><div class="shimmer"><img src="${im.preview}" alt=""></div><div class="spinner"></div><h2>Leyendo la tabla…</h2>${aiStatus()}</div>`);
  try {
    const pr = await AI.readLabel(S.settings, im.base64, onTry);
    const it = itemEdit.it;
    const g = it.grams || pr.serving || 100, k = g / 100;
    const nm = pr.name || it.name;
    Object.assign(it, { name: nm, grams: g, kcal: pr.per100.kcal * k, p: pr.per100.p * k, c: pr.per100.c * k, f: pr.per100.f * k, w: C.guessWater(nm, g),
      base: { grams: 100, ...pr.per100, w: C.guessWater(nm, 100) } });
    renderItemEditor(); toast('Valores de la tabla aplicados. Ajusta los gramos si hace falta.');
  } catch (e) { renderItemEditor(); toast(e.message, true); }
}
function itemRecentSheet() {
  readItemForm();
  if (!S.recents.length) return toast('Aún no hay recientes', true);
  openSheet(`<h2>Elegir de recientes</h2><p class="lead">Reemplaza este ingrediente por algo que ya registraste</p>
    ${S.recents.slice(0, 15).map((r, i) => `<button class="food" style="width:100%;text-align:left" data-a="itPickRecent" data-i="${i}">
      ${r.thumb ? `<img class="thumb" src="${r.thumb}" alt="">` : `<span class="thumb">${I.plate}</span>`}
      <div class="grow"><div class="n">${esc(r.name)}</div><div class="m num"><span>P ${fmt(r.p)}g · C ${fmt(r.c)}g · G ${fmt(r.f)}g</span></div></div>
      <div class="kc num">${fmt(r.kcal)}</div></button>`).join('')}
    <div class="btns"><button class="btn ghost" data-a="itBackForm">Volver</button></div>`);
}
/* ---------- mis productos (ingredientes guardados) ---------- */
function storeProduct(it) {
  const name = (it.name || '').trim();
  if (!name) return toast('Ponle un nombre antes de guardarlo', true), false;
  const w = C.itemWater(it);
  const prod = { id: uid(), name, grams: it.grams || 0, kcal: it.kcal || 0, p: it.p || 0, c: it.c || 0, f: it.f || 0, w,
    base: { grams: it.grams || 0, kcal: it.kcal || 0, p: it.p || 0, c: it.c || 0, f: it.f || 0, w }, createdAt: Date.now() };
  const i = S.saved.findIndex((x) => x.name.toLowerCase() === name.toLowerCase());
  if (i >= 0) S.saved.splice(i, 1);
  S.saved.unshift(prod);
  save('saved');
  toast(i >= 0 ? `“${name}” actualizado en tus productos` : `“${name}” guardado en tus productos`);
  return true;
}
function prodRow(p, i, action) {
  return `<div class="food" style="padding-right:6px"><button class="row grow" style="text-align:left;gap:12px;min-width:0" data-a="${action}" data-i="${i}">
      <span class="thumb">${I.bookmark}</span>
      <div class="grow"><div class="n">${esc(p.name)}</div><div class="m num"><span>${p.grams ? fmt(p.grams) + ' g · ' : ''}P ${fmt(p.p)} · C ${fmt(p.c)} · G ${fmt(p.f)}</span></div></div>
      <div class="kc num">${fmt(p.kcal)}</div></button>
    ${action === 'addSaved' ? `<button class="dim" style="padding:8px" data-a="delSaved" data-i="${i}">${I.trash.replace('<svg', '<svg width="16" height="16"')}</button>` : ''}</div>`;
}
let savedQuery = '';
function savedList(action) {
  const q = savedQuery.trim().toLowerCase();
  const list = S.saved.map((p, i) => [p, i]).filter(([p]) => !q || p.name.toLowerCase().includes(q));
  return list.length ? list.map(([p, i]) => prodRow(p, i, action)).join('')
    : `<div class="empty"><b>${S.saved.length ? 'Sin resultados' : 'Aún no tienes productos guardados'}</b>${S.saved.length ? 'Prueba con otra palabra.' : 'En el editor de una comida o de un ingrediente toca “Guardar en mis productos”.'}</div>`;
}
function savedSheet(action = 'addSaved') {
  savedQuery = '';
  openSheet(`<h2>Mis productos</h2><p class="lead">${action === 'addSaved' ? 'Elige uno y ajusta la cantidad' : 'Elige con qué reemplazar el ingrediente'}</p>
    ${S.saved.length > 4 ? `<div class="field"><input class="input" id="saved-q" placeholder="Buscar…" data-in="savedQ" data-act="${action}" autocomplete="off"></div>` : ''}
    <div id="saved-list">${savedList(action)}</div>
    ${action !== 'addSaved' ? `<div class="btns"><button class="btn ghost" data-a="itBackForm">Volver</button></div>` : ''}`);
}
function productItem(p) {
  return { name: p.name, grams: p.grams, kcal: p.kcal, p: p.p, c: p.c, f: p.f, w: p.w, base: { ...p.base } };
}
function saveProductsSheet() {
  openSheet(`<h2>Guardar en mis productos</h2><p class="lead">Elige qué guardar para usarlo después con un toque</p>
    ${draft.items.map((it, i) => `<div class="food"><span class="thumb">${I.plate}</span>
      <div class="grow"><div class="n">${esc(it.name)}</div><div class="m num"><span>${it.grams ? fmt(it.grams) + ' g · ' : ''}${fmt(it.kcal)} kcal</span></div></div>
      <button class="btn ghost sm" data-a="storeItem" data-i="${i}">${I.bookmark.replace('<svg', '<svg width="15" height="15"')} Guardar</button></div>`).join('')}
    ${draft.items.length > 1 ? `<div class="btns"><button class="btn ghost" data-a="storeWhole">Guardar todo el plato como un producto</button></div>` : ''}
    <div class="btns"><button class="btn blue" data-a="itBack">Listo</button></div>`);
}

function fixSheet() {
  openSheet(`<h2>Corregir con IA</h2><p class="lead">Dile qué está mal y la IA recalcula todo el plato</p>
    <div class="field"><textarea class="input" id="fix-txt" placeholder="Ej: no es arroz blanco, es arroz integral; el pollo era frito; añade una cucharada de aceite"></textarea></div>
    <div class="btns"><button class="btn blue" data-a="fixGo">${I.sparkle.replace('<svg', '<svg width="18" height="18"')} Corregir</button>
      <button class="btn ghost" data-a="itBack">Volver</button></div>`);
  setTimeout(() => $('#fix-txt')?.focus(), 350);
}
async function fixGo() {
  const txt = $('#fix-txt').value.trim();
  if (!txt) return toast('Escribe la corrección', true);
  const back = clone(draft);
  const current = { nombre: draft.name, items: draft.items.map((x) => ({ nombre: x.name, gramos: Math.round(x.grams), kcal: Math.round(x.kcal), proteina: Math.round(x.p), carbohidratos: Math.round(x.c), grasa: Math.round(x.f), agua_ml: Math.round(C.itemWater(x)) })) };
  const img = draft.preview && draft.preview.startsWith('data:image/jpeg') ? draft.preview.split(',')[1] : null;
  openSheet(`<div class="analyzing">${draft.preview ? `<div class="shimmer"><img src="${draft.preview}" alt=""></div>` : ''}<div class="spinner"></div><h2>Corrigiendo…</h2><p class="lead">${esc(txt)}</p>${aiStatus()}</div>`);
  try {
    const r = await AI.correctMeal(S.settings, current, txt, img, onTry);
    if (!r.items.length) throw new Error('La IA no devolvió ingredientes');
    openEditor({ ...back, name: r.name || back.name, confidence: r.confidence, note: [r.note, AI.lastUsed && `vía ${AI.lastUsed}`].filter(Boolean).join(' · '),
      items: r.items.map((it) => ({ ...it, base: { grams: it.grams, kcal: it.kcal, p: it.p, c: it.c, f: it.f, w: it.w } })) });
    toast('Plato corregido');
  } catch (e) { openEditor(back); toast(e.message, true); }
}

function saveDraft() {
  if (!draft) return;
  const t = totalsOf(draft);
  const d = day();
  const food = {
    id: draft.id || uid(), name: draft.name.trim() || 'Comida', meal: draft.meal, portion: draft.portion,
    items: draft.items.map(({ name, grams, kcal, p, c, f, w, base }) => ({ name, grams, kcal, p, c, f, w: w != null ? w : C.guessWater(name, grams), base })),
    water: Math.round(draft.items.reduce((s, it) => s + C.itemWater(it), 0) * (draft.portion || 1)),
    kcal: t.kcal, p: t.p, c: t.c, f: t.f, grams: t.grams, thumb: draft.thumb || null, source: draft.source || 'manual',
    barcode: draft.barcode || null, time: draft.time || Date.now(),
  };
  const i = d.foods.findIndex((x) => x.id === food.id);
  if (i >= 0) d.foods[i] = food; else d.foods.push(food);
  saveDay();
  // recientes
  const rec = { ...food }; delete rec.id; delete rec.time;
  S.recents = [rec, ...S.recents.filter((r) => r.name !== rec.name)].slice(0, 20);
  save('recents');
  draft = null; closeSheet(); S.tab = 'hoy'; renderView();
  toast(i >= 0 ? 'Cambios guardados' : `${food.name} · ${fmt(food.kcal)} kcal`);
}

async function showSwaps() {
  const t = totalsOf(draft);
  const food = { name: draft.name, ...t };
  const p = C.plan(S);
  const back = clone(draft);
  openSheet(`<h2>Alternativas</h2><p class="lead">Para “${esc(draft.name)}”</p><div class="spinner"></div><p class="muted" style="text-align:center">Buscando opciones…</p><div style="text-align:center">${aiStatus()}</div>`, {});
  try {
    const alts = await AI.swaps(S.settings, food, p.mode, onTry);
    window.__alts = alts;
    openSheet(`<h2>Alternativas</h2><p class="lead">En lugar de “${esc(back.name)}” (${fmt(t.kcal)} kcal)</p>
      ${alts.map((a, i) => {
        const dlt = a.kcal - t.kcal;
        return `<div class="alt"><div class="row between"><div class="n">${esc(a.name)}</div><span class="delta ${dlt <= 0 ? 'good' : 'bad'} num">${dlt <= 0 ? '−' : '+'}${fmt(Math.abs(dlt))} kcal</span></div>
          <div class="small muted num" style="margin-top:4px">${esc(a.portion)} · ${fmt(a.kcal)} kcal · P ${fmt(a.p)} · C ${fmt(a.c)} · G ${fmt(a.f)}</div>
          <div class="w">${esc(a.why)}</div>
          <button class="btn ghost sm" style="margin-top:10px" data-a="useAlt" data-i="${i}">Usar esta</button></div>`;
      }).join('')}
      <div class="btns"><button class="btn ghost" data-a="backToEditor">Volver</button></div>`);
    window.__altBack = back;
  } catch (e) { openEditor(back); toast(e.message, true); }
}

/* ---------- describir / manual ---------- */
function describeSheet() {
  openSheet(`<h2>Describe tu comida</h2><p class="lead">Mientras más detalle, mejor el cálculo</p>
    <div class="field"><textarea class="input" id="desc" placeholder="Ej: 2 arepas medianas con queso campesino y un café con leche"></textarea></div>
    <div class="btns"><button class="btn blue" data-a="describeGo">${I.sparkle.replace('<svg', '<svg width="18" height="18"')} Calcular con IA</button>
    <button class="btn ghost" data-a="manualSheet">Ingresar valores a mano</button></div>`);
  setTimeout(() => $('#desc')?.focus(), 350);
}
async function describeGo() {
  const txt = $('#desc').value.trim();
  if (!txt) return toast('Escribe qué comiste', true);
  openSheet(`<div class="analyzing"><div class="spinner"></div><h2>Calculando…</h2><p class="lead">${esc(txt)}</p>${aiStatus()}</div>`);
  try { openEditor(draftFromAI(await AI.analyzeText(S.settings, txt, onTry), { source: 'texto' })); }
  catch (e) { closeSheet(); toast(e.message, true); }
}
function manualSheet() {
  openSheet(`<h2>Ingreso manual</h2><p class="lead">Escribe los valores de la porción que comiste</p>
    <div class="field"><label>Nombre</label><input class="input" id="m-name" placeholder="Ej: Yogur griego"></div>
    <div class="f2"><div class="field"><label>Calorías</label><div class="input-unit"><input class="input num" id="m-kcal" inputmode="decimal"><span class="u">kcal</span></div></div>
    <div class="field"><label>Proteína</label><div class="input-unit"><input class="input num" id="m-p" inputmode="decimal"><span class="u">g</span></div></div>
    <div class="field"><label>Carbohidratos</label><div class="input-unit"><input class="input num" id="m-c" inputmode="decimal"><span class="u">g</span></div></div>
    <div class="field"><label>Grasa</label><div class="input-unit"><input class="input num" id="m-f" inputmode="decimal"><span class="u">g</span></div></div></div>
    <div class="btns"><button class="btn blue" data-a="manualGo">Continuar</button></div>`);
}
function manualGo() {
  const name = $('#m-name').value.trim() || 'Comida';
  const v = { kcal: numIn($('#m-kcal').value) || 0, p: numIn($('#m-p').value) || 0, c: numIn($('#m-c').value) || 0, f: numIn($('#m-f').value) || 0 };
  if (!v.kcal) return toast('Escribe las calorías', true);
  openEditor({ name, meal: C.mealForTime(), portion: 1, source: 'manual', items: [{ name, grams: 0, ...v, base: { grams: 0, ...v } }] });
}

/* ---------- código de barras ---------- */
let scanner = null, scanBusy = false;
function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`)) return res();
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('No pude cargar el escáner'));
    document.head.appendChild(s);
  });
}
async function stopScanner() {
  const sc = scanner; scanner = null;
  if (sc) { try { if (sc.isScanning) await sc.stop(); sc.clear(); } catch {} }
}
async function scanBarcode() {
  scanBusy = false;
  openSheet(`<h2>Código de barras</h2><p class="lead">Apunta la cámara al código del empaque</p>
    <div class="scan-frame" style="position:relative"><div id="reader"></div><div class="scan-line"></div></div>
    <div class="field" style="margin-top:16px"><label>¿No lo lee? Escríbelo</label>
      <div class="row"><input class="input num" id="bc" inputmode="numeric" placeholder="7702…"><button class="btn blue sm" data-a="bcManual">Buscar</button></div></div>
    <button class="btn ghost" data-a="bcPhoto">${I.camera.replace('<svg', '<svg width="18" height="18"')} Tomar foto del código</button>`);
  try {
    await loadScript(QR_LIB);
    const L = window.__Html5QrcodeLibrary__;
    const F = L.Html5QrcodeSupportedFormats;
    scanner = new L.Html5Qrcode('reader', { formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128], verbose: false });
    await scanner.start({ facingMode: 'environment' },
      { fps: 12, qrbox: (w, h) => ({ width: Math.floor(w * 0.8), height: Math.floor(Math.min(h * 0.35, w * 0.45)) }), aspectRatio: 1 },
      (code) => { if (!scanBusy) { scanBusy = true; navigator.vibrate?.(40); onBarcode(code); } }, () => {});
  } catch (e) {
    const r = $('#reader');
    if (r) r.innerHTML = `<div style="display:grid;place-items:center;height:100%;padding:24px;text-align:center" class="muted small">No pude abrir la cámara. Revisa el permiso de cámara o escribe el código abajo.</div>`;
  }
}
async function bcPhoto() {
  const file = await pickFile({ capture: true }); if (!file) return;
  try {
    await loadScript(QR_LIB);
    await stopScanner();
    const L = window.__Html5QrcodeLibrary__;
    const tmp = document.createElement('div'); tmp.id = 'reader-tmp'; tmp.style.display = 'none'; document.body.appendChild(tmp);
    const sc = new L.Html5Qrcode('reader-tmp');
    const code = await sc.scanFile(file, false); tmp.remove();
    onBarcode(code);
  } catch { toast('No pude leer el código en la foto. Escríbelo a mano.', true); }
}
async function onBarcode(code) {
  code = String(code).replace(/\D/g, '');
  if (!code) return;
  await stopScanner();
  openSheet(`<div class="analyzing"><div class="spinner"></div><h2>Buscando producto…</h2><p class="lead num">${code}</p></div>`);
  try {
    let prod = S.products[code];
    if (!prod) {
      const r = await AI.lookupBarcode(code);
      if (r && !r.partial) { prod = r; S.products[code] = r; save('products'); }
      else return notFound(code, r?.name);
    }
    openEditor(draftFromProduct(code, prod));
  } catch (e) { closeSheet(); toast(e.message, true); }
}
function draftFromProduct(code, prod) {
  const g = prod.serving || 100;
  const k = g / 100;
  const item = { name: prod.name, grams: g, kcal: prod.per100.kcal * k, p: prod.per100.p * k, c: prod.per100.c * k, f: prod.per100.f * k,
    w: C.guessWater(prod.name, g), base: { grams: 100, ...prod.per100, w: C.guessWater(prod.name, 100) } };
  return { name: prod.brand ? `${prod.name} · ${prod.brand}` : prod.name, meal: C.mealForTime(), portion: 1, items: [item], source: 'barcode', barcode: code,
    note: `${fmt(prod.per100.kcal)} kcal por 100 g${prod.serving ? ` · porción ${fmt(prod.serving)} g` : ''}`, confidence: null };
}
function notFound(code, name) {
  openSheet(`<h2>Producto no encontrado</h2><p class="lead">El código <span class="num">${code}</span> aún no está en la base de datos. Agrégalo una vez y quedará guardado en tu teléfono.</p>
    <div class="btns"><button class="btn blue" data-a="labelPhoto" data-code="${code}">${I.camera.replace('<svg', '<svg width="18" height="18"')} Fotografiar tabla nutricional</button>
    <button class="btn ghost" data-a="productForm" data-code="${code}" data-name="${esc(name || '')}">Escribir valores a mano</button></div>`);
}
async function labelPhoto(code) {
  const file = await pickFile({ capture: true }); if (!file) return;
  let im; try { im = await prepImage(file); } catch (e) { return toast(e.message, true); }
  openSheet(`<div class="analyzing"><div class="shimmer"><img src="${im.preview}" alt=""></div><div class="spinner"></div><h2>Leyendo la tabla…</h2>${aiStatus()}</div>`);
  try { productForm(code, await AI.readLabel(S.settings, im.base64, onTry)); }
  catch (e) { notFound(code); toast(e.message, true); }
}
function productForm(code, pr = {}) {
  const v = pr.per100 || {};
  openSheet(`<h2>Nuevo producto</h2><p class="lead">Revisa los valores <b>por 100 g</b> (o 100 ml)</p>
    <div class="field"><label>Nombre</label><input class="input" id="pf-name" value="${esc(pr.name || '')}"></div>
    <div class="f2"><div class="field"><label>Marca</label><input class="input" id="pf-brand" value="${esc(pr.brand || '')}"></div>
    <div class="field"><label>Porción</label><div class="input-unit"><input class="input num" id="pf-serv" inputmode="decimal" value="${pr.serving ? fmt(pr.serving) : ''}"><span class="u">g</span></div></div>
    <div class="field"><label>Calorías /100 g</label><input class="input num" id="pf-kcal" inputmode="decimal" value="${v.kcal != null ? fmt1(v.kcal) : ''}"></div>
    <div class="field"><label>Proteína /100 g</label><input class="input num" id="pf-p" inputmode="decimal" value="${v.p != null ? fmt1(v.p) : ''}"></div>
    <div class="field"><label>Carbos /100 g</label><input class="input num" id="pf-c" inputmode="decimal" value="${v.c != null ? fmt1(v.c) : ''}"></div>
    <div class="field"><label>Grasa /100 g</label><input class="input num" id="pf-f" inputmode="decimal" value="${v.f != null ? fmt1(v.f) : ''}"></div></div>
    <div class="btns"><button class="btn blue" data-a="productSave" data-code="${code}">Guardar producto</button></div>`);
}
function productSave(code) {
  const per100 = { kcal: numIn($('#pf-kcal').value), p: numIn($('#pf-p').value) || 0, c: numIn($('#pf-c').value) || 0, f: numIn($('#pf-f').value) || 0 };
  const name = $('#pf-name').value.trim();
  if (!name || per100.kcal == null) return toast('Falta el nombre o las calorías', true);
  const prod = { name, brand: $('#pf-brand').value.trim(), serving: numIn($('#pf-serv').value), per100, custom: true };
  S.products[code] = prod; save('products');
  openEditor(draftFromProduct(code, prod));
}

/* ---------- agua ---------- */
function water(ml) {
  const d = day(); d.water = Math.max(0, (d.water || 0) + ml); saveDay();
  renderView();
}
function waterCustom() {
  const d = day(); const wat = C.dayWater(d);
  openSheet(`<h2>Agua</h2><p class="lead">Llevas <b class="num">${fmt(wat.total)} ml</b> de <span class="num">${fmt(C.waterGoal(S, d))}</span> ml${wat.foods ? ` (<span class="num">${fmt(wat.manual)}</span> de agua + <span class="num">${fmt(wat.foods)}</span> de bebidas y líquidos de tus comidas)` : ''}</p>
    <div class="field"><label>Agregar cantidad</label><div class="input-unit"><input class="input num" id="w-add" inputmode="numeric" placeholder="330"><span class="u">ml</span></div></div>
    <div class="chips" style="margin-bottom:16px">${[150, 330, 600, 750, 1000].map((v) => `<button class="chip" data-a="wQuick" data-ml="${v}">${v} ml</button>`).join('')}</div>
    <div class="field"><label>Agua tomada hoy (sin contar las bebidas de tus comidas)</label><div class="input-unit"><input class="input num" id="w-total" inputmode="numeric" value="${d.water || 0}"><span class="u">ml</span></div></div>
    <div class="field"><label>Meta diaria</label><div class="input-unit"><input class="input num" id="w-goal" inputmode="numeric" placeholder="Automática: ${fmt(C.waterGoal({ ...S, profile: { ...S.profile, waterGoal: null } }, d))}" value="${S.profile.waterGoal || ''}"><span class="u">ml</span></div>
      <p class="note">Déjala vacía para calcularla según tu peso (35 ml/kg) y tu ejercicio del día.</p></div>
    <div class="btns"><button class="btn blue" data-a="waterSave">Guardar</button></div>`);
}
function waterSave() {
  const d = day();
  const add = numIn($('#w-add').value) || 0;
  const total = numIn($('#w-total').value);
  d.water = Math.max(0, (total != null ? total : d.water || 0) + add);
  const g = numIn($('#w-goal').value);
  S.profile.waterGoal = g && g > 0 ? g : null;
  saveDay(); save('profile'); closeSheet(); renderView();
}

/* ---------- ACTIVIDAD ---------- */
const EX_LABEL = { caminadora: 'Caminadora', caminata: 'Caminata', correr: 'Correr', bicicleta: 'Bicicleta', escaleras: 'Escaleras', sexo: 'Actividad sexual', fuerza: 'Fuerza', otro: 'Otro' };
const INTENSITY = {
  bicicleta: { suave: 'Paseo, < 16 km/h o poca resistencia', moderada: 'Constante, 19–22 km/h o resistencia media', intensa: 'Fuerte, > 22 km/h, cuestas o intervalos' },
  escaleras: { suave: 'Ritmo lento', moderada: 'Ritmo constante', intensa: 'Rápido, de dos en dos o escaladora alta' },
  sexo: { suave: 'Ritmo tranquilo, poco esfuerzo', moderada: 'Ritmo constante, respiración algo agitada', intensa: 'Mucho esfuerzo físico y sudoración' },
};
const INT_LABEL = { suave: 'Suave', moderada: 'Moderada', intensa: 'Intensa' };
function dateNav() {
  const isToday = S.date === C.dateKey();
  return `<div class="row between" style="margin-bottom:14px">
    <button class="pill" data-a="shiftDate" data-n="-1">${I.left.replace('<svg', '<svg width="14" height="14"')}</button>
    <b style="text-transform:capitalize">${dayLabel(S.date)}</b>
    <button class="pill" data-a="shiftDate" data-n="1" ${isToday ? 'style="opacity:.3;pointer-events:none"' : ''}>${I.right.replace('<svg', '<svg width="14" height="14"')}</button></div>`;
}
function vActividad() {
  const d = day(); const kg = C.latestWeight(S); const b = C.burned(d, S.profile, kg);
  const neverImported = !Object.values(S.days).some((x) => x.healthImportedAt);
  return `<h1 class="title">Actividad</h1>${dateNav()}
  <div class="card hero">
    <div><div class="big num">${fmt(b.total)}</div><div class="lbl">kcal quemadas</div>
      <div class="sub"><span><b class="num">${fmt(b.steps)}</b> pasos</span><span><b class="num">${fmt(b.exercise)}</b> ejercicio</span></div></div>
    <div class="ring-wrap">${ring(b.total / 600, 112, 10, 'url(#g2)')}<div class="ico" style="color:var(--blue2)">${I.flame}</div>
    <svg width="0" height="0" style="position:absolute"><defs><linearGradient id="g2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#33D1FF"/><stop offset="1" stop-color="#2E7BFF"/></linearGradient></defs></svg></div>
  </div>
  <div class="card" style="margin-top:12px">
    <div class="stat-head"><div class="row"><span class="icon-chip">${I.steps}</span><div><div style="font-weight:700">Pasos</div><div class="small muted">${d.healthImportedAt ? 'Importado de Salud ' + new Date(d.healthImportedAt).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' }) : 'Sin importar'}</div></div></div>
      <button class="num" data-a="stepsEdit" style="font-size:26px;font-weight:800;letter-spacing:-.03em">${d.steps != null ? fmt(d.steps) : '—'}</button></div>
    <div class="row" style="gap:8px">
      <button class="btn blue sm grow" data-a="healthImport">${I.heart.replace('<svg', '<svg width="16" height="16"')} Importar de Salud</button>
      <button class="btn ghost sm" data-a="runShortcut">Ejecutar atajo</button>
    </div>
    ${d.steps ? `<p class="note">≈ ${fmt(b.steps)} kcal netas por pasos${(d.exercises || []).some((e) => C.sessionSteps(e, S.profile)) ? ' (ya descontados los pasos de tu cardio registrado)' : ''}.</p>` : ''}
  </div>
  ${neverImported ? `<button class="banner" style="width:100%;text-align:left;margin-top:12px" data-a="healthGuide"><span class="icon-chip" style="background:rgba(255,255,255,.12);color:#fff">${I.info}</span><span class="grow"><span class="t">Conecta Apple Salud</span><br><span class="s">Configura el atajo una vez (5 min)</span></span><span class="chev">${I.chev}</span></button>` : ''}
  <div class="section-title">Sesiones</div>
  ${(d.exercises || []).length ? d.exercises.map((e) => `
    <div class="food"><span class="thumb">${e.type === 'fuerza' ? I.dumbbell : e.type === 'sexo' ? I.heart : I.walk}</span>
      <div class="grow"><div class="n">${esc(e.name || EX_LABEL[e.type])}</div>
        <div class="m num">${e.min ? `<span>${fmt(e.min)} min</span>` : ''}${e.speed ? `<span>${fmt1(e.speed)} km/h</span>` : ''}${e.incline ? `<span>${fmt1(e.incline)} % incl.</span>` : ''}${e.source === 'hevy' ? '<span>Hevy · Salud</span>' : ''}</div></div>
      <div><div class="kc num">${fmt(e.kcal)}</div><div class="t">kcal</div></div>
      <button class="x dim" style="padding:6px" data-a="delEx" data-id="${e.id}">${I.trash.replace('<svg', '<svg width="17" height="17"')}</button></div>`).join('')
    : `<div class="empty"><b>Sin sesiones</b>Registra tu cardio o tu entrenamiento de fuerza.</div>`}
  <div class="grid2" style="margin-top:12px">
    <button class="btn ghost" data-a="cardioSheet">${I.walk.replace('<svg', '<svg width="18" height="18"')} Cardio</button>
    <button class="btn ghost" data-a="strengthSheet">${I.dumbbell.replace('<svg', '<svg width="18" height="18"')} Fuerza</button>
  </div>`;
}

let cardioType = 'caminadora', cardioInt = 'moderada', bikeKind = 'estatica', cardioMin = '';
const usesMET = (t) => ['bicicleta', 'escaleras', 'sexo'].includes(t);
function cardioSheet() {
  const t = cardioType;
  const lead = usesMET(t) ? 'Calculamos las calorías por tiempo e intensidad (METs del Compendium of Physical Activities) y tu peso' : 'Calculamos las calorías con la fórmula del ACSM y tu peso';
  const intBlock = usesMET(t) ? `
    ${t === 'bicicleta' ? `<div class="field"><label>Bicicleta</label><div class="seg">${[['estatica', 'Estática'], ['exterior', 'Exterior']].map(([k, l]) => `<button class="${bikeKind === k ? 'on' : ''}" data-a="bikeKind" data-k="${k}">${l}</button>`).join('')}</div></div>` : ''}
    <div class="field"><label>Intensidad</label><div class="opts">${['suave', 'moderada', 'intensa'].map((k) => `<button class="opt ${cardioInt === k ? 'on' : ''}" data-a="cardioInt" data-k="${k}" style="padding:12px 14px"><b>${INT_LABEL[k]}</b><span>${INTENSITY[t][k]}</span></button>`).join('')}</div></div>` : '';
  openSheet(`<h2>${t === 'sexo' ? 'Actividad' : 'Cardio'}</h2><p class="lead">${lead}</p>
    <div class="field"><label>Tipo</label><div class="chips">${['caminadora', 'caminata', 'correr', 'bicicleta', 'escaleras', 'sexo', 'otro'].map((x) => `<button class="chip ${t === x ? 'on' : ''}" data-a="cardioType" data-t="${x}">${EX_LABEL[x]}</button>`).join('')}</div></div>
    ${intBlock}
    <div class="f3">
      <div class="field" ${usesMET(t) ? 'style="grid-column:span 3"' : ''}><label>Tiempo</label><div class="input-unit"><input class="input num" id="cd-min" inputmode="decimal" placeholder="30" value="${esc(cardioMin)}" data-in="cardioCalc"><span class="u">min</span></div></div>
      ${usesMET(t) ? '' : t !== 'otro' ? `<div class="field"><label>Velocidad</label><div class="input-unit"><input class="input num" id="cd-speed" inputmode="decimal" placeholder="${t === 'correr' ? '9' : '5'}" data-in="cardioCalc"><span class="u" style="font-size:12px">km/h</span></div></div>
      <div class="field"><label>Inclinación</label><div class="input-unit"><input class="input num" id="cd-inc" inputmode="decimal" placeholder="0" data-in="cardioCalc"><span class="u">%</span></div></div>`
      : `<div class="field" style="grid-column:span 2"><label>Calorías (de tu reloj o máquina)</label><div class="input-unit"><input class="input num" id="cd-kcal" inputmode="decimal" data-in="cardioCalc"><span class="u">kcal</span></div></div>`}
    </div>
    <div class="card" style="text-align:center;padding:16px"><div class="muted small">Calorías estimadas</div><div class="big-goal num" id="cd-out">${fmt(cardioValues(true).kcal)}</div><div class="small muted">kcal netas (sin contar lo que gastas en reposo)</div></div>
    <div class="btns"><button class="btn blue" data-a="cardioSave">Guardar sesión</button></div>`);
}
function cardioValues(fromState = false) {
  const min = numIn(fromState ? cardioMin : $('#cd-min')?.value) || 0;
  if (usesMET(cardioType)) {
    const table = cardioType === 'bicicleta' ? C.MET_ACTIVITIES['bici_' + bikeKind] : C.MET_ACTIVITIES[cardioType];
    const met = table[cardioInt];
    const name = cardioType === 'bicicleta' ? `Bicicleta ${bikeKind === 'estatica' ? 'estática' : 'exterior'}` : EX_LABEL[cardioType];
    return { type: cardioType, name: `${name} · ${INT_LABEL[cardioInt].toLowerCase()}`, min, intensity: cardioInt, met, kcal: C.metKcal(met, min, C.latestWeight(S)) };
  }
  if (fromState) return { kcal: 0 };
  if (cardioType === 'otro') return { type: 'otro', min, kcal: numIn($('#cd-kcal')?.value) || 0 };
  const speed = numIn($('#cd-speed')?.value) || 0, incline = numIn($('#cd-inc')?.value) || 0;
  return { type: cardioType, min, speed, incline: cardioType === 'caminata' && !incline ? 0 : incline, kcal: C.cardioKcal({ speed, incline, min }, C.latestWeight(S)) };
}
function cardioSave() {
  const v = cardioValues();
  if (!v.min || (!v.kcal && cardioType !== 'otro')) return toast(usesMET(cardioType) ? 'Escribe el tiempo' : 'Completa tiempo y velocidad', true);
  const d = day(); d.exercises = d.exercises || [];
  d.exercises.push({ id: uid(), name: EX_LABEL[v.type], source: 'manual', ...v });
  cardioMin = '';
  saveDay(); closeSheet(); S.tab = 'actividad'; renderView(); toast(`${v.name || EX_LABEL[v.type]} · ${fmt(v.kcal)} kcal`);
}
function strengthSheet() {
  openSheet(`<h2>Entrenamiento de fuerza</h2><p class="lead">Usa las calorías que te da Hevy o tu reloj</p>
    <div class="field"><label>Nombre</label><input class="input" id="st-name" value="Entrenamiento de fuerza"></div>
    <div class="f2"><div class="field"><label>Duración</label><div class="input-unit"><input class="input num" id="st-min" inputmode="decimal" placeholder="60"><span class="u">min</span></div></div>
    <div class="field"><label>Calorías</label><div class="input-unit"><input class="input num" id="st-kcal" inputmode="decimal" placeholder="300"><span class="u">kcal</span></div></div></div>
    <div class="btns"><button class="btn blue" data-a="strengthSave">Guardar</button></div>`);
}
function strengthSave() {
  const kcal = numIn($('#st-kcal').value);
  if (!kcal) return toast('Escribe las calorías', true);
  const d = day(); d.exercises = d.exercises || [];
  d.exercises.push({ id: uid(), type: 'fuerza', name: $('#st-name').value.trim() || 'Fuerza', min: numIn($('#st-min').value) || 0, kcal, source: 'manual' });
  saveDay(); closeSheet(); S.tab = 'actividad'; renderView();
}
function stepsEdit() {
  const d = day();
  openSheet(`<h2>Pasos</h2><p class="lead">Corrige los pasos de ${dayLabel(S.date).toLowerCase()}</p>
    <div class="field"><input class="input num" id="steps-in" inputmode="numeric" value="${d.steps ?? ''}" placeholder="8000" style="font-size:28px;font-weight:800"></div>
    <div class="btns"><button class="btn blue" data-a="stepsSave">Guardar</button></div>`);
}

/* ---------- Apple Salud ---------- */
async function healthImport() {
  let text = '';
  try { text = await navigator.clipboard.readText(); }
  catch { return toast('Permite “Pegar” para importar los datos del atajo', true); }
  const r = C.parseHealthClipboard(text);
  if (!r) return openSheet(`<h2>No hay datos para importar</h2><p class="lead">Primero ejecuta el atajo <b>${SHORTCUT_NAME}</b>; él copia tus pasos y calorías de Hevy. Luego vuelve y toca Importar.</p>
    <div class="btns"><button class="btn blue" data-a="runShortcut">Ejecutar atajo ahora</button><button class="btn ghost" data-a="healthGuide">Ver cómo configurarlo</button></div>`);
  const d = day(r.date);
  if (r.steps != null) d.steps = r.steps;
  d.exercises = (d.exercises || []).filter((e) => e.source !== 'hevy');
  if (r.hevyKcal) d.exercises.push({ id: uid(), type: 'fuerza', name: 'Entrenamiento (Hevy)', kcal: r.hevyKcal, min: 0, source: 'hevy' });
  d.healthImportedAt = Date.now();
  saveDay(r.date);
  try { await navigator.clipboard.writeText(''); } catch {}
  closeSheet(); renderView();
  toast(`${dayLabel(r.date)}: ${fmt(r.steps || 0)} pasos${r.hevyKcal ? ` · ${fmt(r.hevyKcal)} kcal Hevy` : ''}`);
}
function healthGuide() {
  openSheet(`<h2>Conectar Apple Salud</h2><p class="lead">Se hace una sola vez en cada iPhone. El atajo lee tus pasos y las calorías que Hevy guarda en Salud.</p>
    <div class="card" style="margin-bottom:16px"><b>1 · Crear el atajo</b></div>
    <ol class="steps-guide">
      <li>Abre <b>Atajos</b> → <b>+</b>. Toca el nombre arriba y ponle exactamente <span class="code">${SHORTCUT_NAME}</span>.</li>
      <li><b>Buscar muestras de Salud</b>: Tipo <b>Pasos</b>. En el filtro de fecha elige <b>Fecha de inicio · es hoy</b> (no “en los últimos 7 días”).</li>
      <li><b>Calcular estadísticas</b>: <b>Suma</b> de <i>Muestras de Salud</i>.</li>
      <li><b>Redondear número</b>: entrada <i>Estadísticas</i>. Toca la variable y renómbrala <b>Pasos</b>.</li>
      <li>Otra <b>Buscar muestras de Salud</b>: Tipo <b>Calorías activas</b>, <b>Fecha de inicio · es hoy</b>, <b>Fuente · es · Hevy</b>.</li>
      <li><b>Calcular estadísticas → Suma</b> y <b>Redondear número</b>. Renombra la variable como <b>Kcal</b>.</li>
      <li><b>Texto</b>: escribe <span class="code">FITCAL|</span>, toca <b>Variable</b> e inserta <b>Pasos</b> (la burbuja azul, no la palabra escrita), escribe <span class="code">|</span> e inserta <b>Kcal</b>.</li>
      <li><b>Copiar al portapapeles</b> (entrada: Texto) y <b>Mostrar notificación</b>: “Datos de hoy listos, abre FitCal”.</li>
    </ol>
    <div class="card" style="margin:6px 0 16px"><b>2 · Automatizar a las 8 pm</b></div>
    <ol class="steps-guide">
      <li>En Atajos → pestaña <b>Automatización</b> → <b>+</b> → <b>Hora del día</b> → 20:00, <b>Diariamente</b>.</li>
      <li>Elige <b>Ejecutar inmediatamente</b> y la acción <b>Ejecutar atajo → ${SHORTCUT_NAME}</b>.</li>
      <li>Cuando llegue la notificación, abre FitCal y toca <b>Importar datos de Salud</b>.</li>
    </ol>
    <p class="note">• Si a las 8 pm el iPhone está bloqueado, iOS puede impedir leer Salud. Usa el botón “Ejecutar atajo” en Actividad cuando quieras.<br>
    • Si tus calorías en Salud están en kilojulios, cambia la unidad a kcal en Salud → Energía activa.<br>
    • Cuando uno de los dos lo tenga listo, puede compartirlo al otro desde Atajos → Compartir → Copiar enlace de iCloud.</p>
    <div class="btns"><button class="btn blue" data-a="runShortcut">Probar el atajo</button></div>`);
}

/* ---------- PROGRESO ---------- */
function vProgreso() {
  const p = C.plan(S);
  const ms = { ...S, _m: p.maintenance };
  let wkMaint = 0;
  const start = S.profile.startWeight;
  const prog = p.mode === 'mantener' ? 1 : Math.max(0, Math.min(1, (start - p.kg) / (start - p.goal || 1)));
  const m = p.maintenance;
  const today = C.dateKey();
  const curMonday = C.addDays(today, -((C.parseKey(today).getDay() + 6) % 7));
  const monday = C.addDays(curMonday, 7 * S.weekOffset);
  const sunday = C.addDays(monday, 6);
  const firstData = [...Object.keys(S.days).filter((k) => (S.days[k].foods || []).length), ...S.weights.map((w) => w.date)].sort()[0] || today;
  const canPrev = monday > firstData;
  const wkTitle = S.weekOffset === 0 ? 'Esta semana' : S.weekOffset === -1 ? 'Semana pasada'
    : `${C.parseKey(monday).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })} – ${C.parseKey(sunday).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })}`;
  const tr = C.weightTrend(S.weights);
  const trAt = (k) => { let v = null; for (const x of tr) { if (x.date <= k) v = x.trend; else break; } return v; };
  const wStart = trAt(C.addDays(monday, -1)) ?? trAt(monday), wEnd = trAt(sunday < today ? sunday : today);
  const wkWeight = wStart != null && wEnd != null && tr.some((x) => x.date >= monday && x.date <= sunday) ? wEnd - wStart : null;
  let wkLogged = 0, wkIntake = 0;
  const bars = [];
  for (let i = 0; i < 7; i++) {
    const k = C.addDays(monday, i); const t = C.dayTotals(S.days[k]);
    const pk = C.plan(ms, k);
    bars.push({ k, v: t.kcal, t: pk.target });
    if (k <= today && t.kcal > 0) { wkLogged++; wkIntake += t.kcal; wkMaint += p.dynamic ? m.rest + pk.burnedDay : m.value; }
  }
  const realDef = wkMaint - wkIntake;
  const goalDef = p.dailyDelta * wkLogged;
  const lastM = [...S.measures].sort((a, b) => a.date.localeCompare(b.date)).pop();
  const bf = lastM ? C.bodyFat(S.profile, lastM) : null;
  const modeTxt = { perder: 'Déficit', ganar: 'Superávit', mantener: 'Mantenimiento' }[p.mode];

  return `<h1 class="title">Progreso</h1>
  <div class="card">
    <div class="row between"><div><div class="muted small">Peso actual</div><div class="big-goal num">${fmt1(p.kg)} <span class="muted" style="font-size:18px">kg</span></div></div>
      <div style="text-align:right"><div class="muted small">Objetivo</div><div class="num" style="font-size:22px;font-weight:800">${fmt1(p.goal)} kg</div></div></div>
    <div class="bar" style="margin:14px 0 10px"><i style="width:${prog * 100}%"></i></div>
    <div class="small muted">${p.mode === 'mantener' ? 'Estás en tu peso objetivo. Tu meta es mantenerlo.'
      : p.eta ? `A este ritmo (${p.mode === 'perder' ? '−' : '+'}${fmt1(p.weeklyKg)} kg/semana) llegarías alrededor del <b style="color:var(--text)">${shortDate(p.eta)}</b>.` : ''}</div>
    <div class="btns"><button class="btn ghost" data-a="weightSheet">${I.scale.replace('<svg', '<svg width="18" height="18"')} Registrar peso</button></div>
  </div>

  <div class="section-title">Tu plan</div>
  <div class="card">
    <div class="row between"><div><div class="muted small">${p.dynamic ? 'Objetivo de hoy' : 'Objetivo diario'}</div><div class="big-goal num">${fmt(p.target)} <span class="muted" style="font-size:16px">kcal</span></div>${p.dynamic ? `<div class="small muted num">${fmt(p.baseTarget)} base + ${fmt(p.burnedDay)} de ejercicio</div>` : ''}</div>
      <div class="chips" style="gap:6px;flex-direction:column;align-items:flex-end">
        <span class="small num"><i class="dot" style="background:${COL.p}"></i> P ${p.macros.p} g</span>
        <span class="small num"><i class="dot" style="background:${COL.c}"></i> C ${p.macros.c} g</span>
        <span class="small num"><i class="dot" style="background:${COL.f}"></i> G ${p.macros.f} g</span></div></div>
    <div style="margin-top:12px">
      <div class="kv"><span>Mantenimiento</span><b class="num">${fmt(m.value)} kcal</b></div>
      <div class="kv"><span>${modeTxt} diario</span><b class="num">${fmt(Math.abs(p.dailyDelta))} kcal</b></div>
      <div class="kv"><span>${modeTxt} semanal</span><b class="num">${fmt(Math.abs(p.weeklyDelta))} kcal</b></div>
      <div class="kv"><span>Metabolismo basal</span><b class="num">${fmt(m.bmr)} kcal</b></div>
    </div>
    <p class="note">${m.adaptive ? `Mantenimiento ajustado con tus datos reales (${m.loggedDays} días registrados): comparamos lo que comes con cómo cambia tu peso.`
      : `Calculado con la fórmula Mifflin-St Jeor${m.formulaSource === 'actividad' ? ' + tu actividad medida (pasos y ejercicio)' : ' y tu nivel de actividad'}. Tras 2 semanas registrando comidas y peso, se ajusta a tus datos reales.`}
    ${p.dynamic ? `<br>Modo según actividad: tu base sin ejercicio es ${fmt(m.rest)} kcal y cada día se suma lo que quemas con pasos y entrenos.` : ''}
    ${p.floored ? '<br>Tu objetivo está limitado al mínimo saludable de calorías.' : ''}</p>
  </div>

  <div class="section-title"><span>${wkTitle}</span>
    <span class="row" style="gap:6px"><button class="pill" data-a="weekNav" data-n="-1" ${canPrev ? '' : 'style="opacity:.3;pointer-events:none"'}>${I.left.replace('<svg', '<svg width="14" height="14"')}</button>
    <button class="pill" data-a="weekNav" data-n="1" ${S.weekOffset < 0 ? '' : 'style="opacity:.3;pointer-events:none"'}>${I.right.replace('<svg', '<svg width="14" height="14"')}</button></span></div>
  <div class="card">
    <div class="row between"><div><div class="muted small">${modeTxt} real</div><div class="big-goal num" style="color:${p.mode === 'perder' ? (realDef >= goalDef * 0.85 ? 'var(--ok)' : 'var(--text)') : 'var(--text)'}">${fmt(Math.abs(realDef))}</div><div class="small muted">kcal en ${wkLogged} día${wkLogged === 1 ? '' : 's'} registrado${wkLogged === 1 ? '' : 's'}</div></div>
      <div style="text-align:right"><div class="muted small">${S.weekOffset === 0 ? 'Meta a la fecha' : 'Meta de la semana'}</div><div class="num" style="font-size:22px;font-weight:800">${fmt(Math.abs(goalDef))}</div><div class="small muted">kcal</div></div></div>
    ${barsChart(bars, p.baseTarget)}
    ${wkWeight != null ? `<p class="note" style="margin-top:6px">Peso (tendencia) en la semana: <b style="color:${wkWeight <= 0 ? 'var(--ok)' : 'var(--text)'}">${wkWeight > 0 ? '+' : wkWeight < 0 ? '−' : ''}${fmt1(Math.abs(wkWeight))} kg</b></p>` : ''}
    ${S.weekOffset < 0 ? `<p class="note">Calculado con tu mantenimiento actual (${fmt(m.value)} kcal).</p>` : ''}
  </div>

  <div class="section-title">Peso <div class="seg" style="width:170px">${[30, 90, 0].map((r) => `<button class="${S.range === r ? 'on' : ''}" data-a="range" data-r="${r}">${r ? r + 'd' : 'Todo'}</button>`).join('')}</div></div>
  <div class="card">${weightChart(p.goal)}</div>

  <div class="section-title">Medidas <button class="link" data-a="measureSheet">Registrar</button></div>
  <div class="card">
    ${lastM ? `<div class="row between" style="margin-bottom:6px"><div><div class="muted small">Grasa corporal estimada</div><div class="big-goal num">${bf != null ? fmt1(bf) + ' %' : '—'}</div></div><div class="small muted">${shortDate(lastM.date)}</div></div>
      ${[['neck', 'Cuello'], ['chest', 'Pecho'], ['waist', 'Cintura'], ['hip', 'Cadera'], ['arm', 'Brazo'], ['thigh', 'Muslo']].filter(([k]) => lastM[k]).map(([k, l]) => {
        const prev = [...S.measures].sort((a, b) => a.date.localeCompare(b.date)).filter((x) => x.date < lastM.date && x[k]).pop();
        const dl = prev ? lastM[k] - prev[k] : null;
        return `<div class="kv"><span>${l}</span><b class="num">${fmt1(lastM[k])} cm ${dl ? `<span class="small" style="color:${dl < 0 ? 'var(--ok)' : 'var(--muted)'}">${dl > 0 ? '+' : '−'}${fmt1(Math.abs(dl))}</span>` : ''}</b></div>`;
      }).join('')}
      <p class="note">Grasa estimada con el método de la Marina de EE. UU. (cuello, cintura${S.profile.sex === 'f' ? ', cadera' : ''} y altura).</p>`
    : `<div class="empty" style="border:0;padding:16px"><b>Sin medidas aún</b>Registra cuello, cintura y cadera para estimar tu % de grasa.</div>`}
  </div>`;
}

function barsChart(bars, target) {
  const W = 320, H = 130, max = Math.max(target * 1.25, ...bars.map((b) => b.v)) || 1;
  const bw = 26, gap = (W - bw * 7) / 6, L = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  const ty = H - 20 - (target / max) * (H - 30);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}">
    ${bars.map((b, i) => { const h = (b.v / max) * (H - 30); const x = i * (bw + gap);
      return `<rect x="${x}" y="${H - 20 - Math.max(h, 3)}" width="${bw}" height="${Math.max(h, 3)}" rx="7" fill="${b.v > (b.t || target) * 1.08 ? '#FF5A6A' : b.v ? '#2E7BFF' : '#1C2028'}"/>
      <text x="${x + bw / 2}" y="${H - 4}" fill="${b.k === C.dateKey() ? '#F5F7FA' : '#5B6270'}" font-size="11" font-weight="600" text-anchor="middle">${L[i]}</text>`; }).join('')}
    <line x1="0" x2="${W}" y1="${ty}" y2="${ty}" stroke="#C9D6EA" stroke-dasharray="4 4" stroke-width="1"/>
    <text x="${W}" y="${ty - 5}" fill="#8B93A1" font-size="10" text-anchor="end">${fmt(target)}</text></svg>`;
}

function weightChart(goal) {
  let pts = C.weightTrend(S.weights);
  if (S.range) { const from = C.addDays(C.dateKey(), -S.range); pts = pts.filter((p) => p.date >= from); }
  if (pts.length < 2) return `<div class="empty" style="border:0;padding:16px"><b>Registra tu peso varias veces</b>Lo ideal: en ayunas, 3–7 veces por semana. Verás tu tendencia aquí.</div>
    ${S.weights.length ? listWeights() : ''}`;
  const W = 320, H = 170, P = 26;
  const vals = pts.flatMap((p) => [p.kg, p.trend]).concat(goal);
  let lo = Math.min(...vals), hi = Math.max(...vals); const pad = Math.max(0.5, (hi - lo) * 0.12); lo -= pad; hi += pad;
  const t0 = C.parseKey(pts[0].date).getTime(), t1 = C.parseKey(pts[pts.length - 1].date).getTime() || t0 + 1;
  const X = (d) => P + ((C.parseKey(d).getTime() - t0) / (t1 - t0 || 1)) * (W - P - 8);
  const Y = (v) => 10 + (1 - (v - lo) / (hi - lo)) * (H - 34);
  const trendPath = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.date).toFixed(1)},${Y(p.trend).toFixed(1)}`).join('');
  const gy = Y(goal);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}">
    <defs><linearGradient id="wg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#2E7BFF" stop-opacity=".35"/><stop offset="1" stop-color="#2E7BFF" stop-opacity="0"/></linearGradient></defs>
    ${[0, 0.5, 1].map((f) => { const v = lo + (hi - lo) * (1 - f); const y = Y(v); return `<line x1="${P}" x2="${W}" y1="${y}" y2="${y}" stroke="#1C2028"/><text x="0" y="${y + 4}" fill="#5B6270" font-size="10">${fmt1(v)}</text>`; }).join('')}
    ${gy > 8 && gy < H - 20 ? `<line x1="${P}" x2="${W}" y1="${gy}" y2="${gy}" stroke="#3DDC97" stroke-dasharray="4 4"/><text x="${W}" y="${gy - 4}" fill="#3DDC97" font-size="10" text-anchor="end">Objetivo</text>` : ''}
    <path d="${trendPath}L${X(pts[pts.length - 1].date)},${H - 24}L${X(pts[0].date)},${H - 24}Z" fill="url(#wg)"/>
    <path d="${trendPath}" stroke="#5AA2FF" stroke-width="2.5" fill="none" stroke-linecap="round"/>
    ${pts.map((p) => `<circle cx="${X(p.date)}" cy="${Y(p.kg)}" r="2.6" fill="#F5F7FA" opacity=".75"/>`).join('')}
    <text x="${P}" y="${H - 6}" fill="#5B6270" font-size="10">${shortDate(pts[0].date)}</text>
    <text x="${W}" y="${H - 6}" fill="#5B6270" font-size="10" text-anchor="end">${shortDate(pts[pts.length - 1].date)}</text></svg>
    <p class="note">Puntos: pesajes · Línea: tendencia (suaviza retención de líquidos).</p>${listWeights()}`;
}
function listWeights() {
  const w = [...S.weights].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  return `<div style="margin-top:8px">${w.map((x) => `<div class="kv"><span>${shortDate(x.date)}</span><span class="row" style="gap:12px"><b class="num">${fmt1(x.kg)} kg</b><button class="dim" data-a="delWeight" data-k="${x.date}">${I.trash.replace('<svg', '<svg width="15" height="15"')}</button></span></div>`).join('')}</div>`;
}

function weightSheet() {
  openSheet(`<h2>Registrar peso</h2><p class="lead">Mejor en ayunas, después de ir al baño</p>
    <div class="field"><div class="input-unit"><input class="input num" id="wt" inputmode="decimal" placeholder="${fmt1(C.latestWeight(S))}" style="font-size:34px;font-weight:800;padding:18px"><span class="u" style="font-size:18px">kg</span></div></div>
    <div class="field"><label>Fecha</label><input class="input" id="wt-date" type="date" value="${C.dateKey()}" max="${C.dateKey()}"></div>
    <div class="btns"><button class="btn blue" data-a="weightSave">Guardar</button></div>`);
  setTimeout(() => $('#wt')?.focus(), 350);
}
function measureSheet() {
  const f = (id, l) => `<div class="field"><label>${l}</label><div class="input-unit"><input class="input num" id="ms-${id}" inputmode="decimal"><span class="u">cm</span></div></div>`;
  openSheet(`<h2>Medidas</h2><p class="lead">Mide con cinta métrica, sin apretar. Cintura a la altura del ombligo.</p>
    <div class="f2">${f('neck', 'Cuello')}${f('waist', 'Cintura')}${f('hip', 'Cadera')}${f('chest', 'Pecho')}${f('arm', 'Brazo')}${f('thigh', 'Muslo')}</div>
    <div class="btns"><button class="btn blue" data-a="measureSave">Guardar</button></div>`);
}

/* ---------- AJUSTES ---------- */
function vAjustes() {
  const pr = S.profile; const p = C.plan(S);
  const li = (a, icon, label, value = '') => `<button class="li" data-a="${a}"><span class="ic">${icon}</span><span class="grow">${label}</span><span class="v">${value}</span><span class="chev">${I.chev}</span></button>`;
  return `<h1 class="title">Ajustes</h1>
  <div class="list">
    ${li('profileSheet', I.user, 'Perfil', `${esc(pr.name || '')} · ${pr.heightCm} cm`)}
    ${li('goalSheet', I.target, 'Objetivo y ritmo', `${fmt1(p.goal)} kg · ${C.PACES.find((x) => x.v === pr.pace)?.label || ''}`)}
    ${li('goalSheet', I.flame, 'Objetivo diario', pr.targetMode === 'actividad' ? 'Según actividad' : 'Fijo')}
    ${li('waterCustom', I.drop, 'Meta de agua', `${fmt(C.waterGoal(S, day()))} ml`)}
  </div>
  <div class="section-title">Conexiones</div>
  <div class="list">
    ${li('aiSheet', I.sparkle, 'Inteligencia artificial', hasAI() ? `${Object.values(AI.PROVIDERS).filter((p) => (S.settings[p.keyField] || '').trim()).length} proveedor(es)` : '<span style="color:var(--danger)">Falta clave</span>')}
    ${li('healthGuide', I.heart, 'Apple Salud y Hevy', 'Guía')}
  </div>
  <div class="section-title">Tus datos</div>
  <div class="list">
    ${li('exportData', I.download, 'Exportar copia de seguridad')}
    ${li('importData', I.upload, 'Restaurar copia')}
    ${li('resetSheet', I.trash, '<span style="color:var(--danger)">Borrar todo</span>')}
  </div>
  <p class="note" style="text-align:center;margin-top:20px">Tus datos se guardan solo en este iPhone.<br>Haz una copia de seguridad de vez en cuando.<br><span class="dim">FitCal v1.0</span></p>`;
}
function profileSheet() {
  const pr = S.profile;
  openSheet(`<h2>Perfil</h2><p class="lead">Se usa para calcular tu metabolismo</p>
    <div class="field"><label>Nombre</label><input class="input" id="pf-n" value="${esc(pr.name || '')}"></div>
    <div class="field"><label>Sexo</label><div class="chips">${[['m', 'Hombre'], ['f', 'Mujer']].map(([v, l]) => `<button class="chip ${pr.sex === v ? 'on' : ''}" data-a="chipPick" data-g="sex" data-v="${v}">${l}</button>`).join('')}</div></div>
    <div class="f2"><div class="field"><label>Año de nacimiento</label><input class="input num" id="pf-by" inputmode="numeric" value="${pr.birthYear}"></div>
    <div class="field"><label>Altura</label><div class="input-unit"><input class="input num" id="pf-h" inputmode="decimal" value="${pr.heightCm}"><span class="u">cm</span></div></div></div>
    <div class="field"><label>Nivel de actividad (sin contar lo que registras)</label><div class="opts">${Object.entries(C.ACTIVITY).map(([k, a]) => `<button class="opt ${pr.activity === k ? 'on' : ''}" data-a="chipPick" data-g="activity" data-v="${k}"><b>${a.label}</b><span>${a.desc}</span></button>`).join('')}</div></div>
    <div class="btns"><button class="btn blue" data-a="profileSave">Guardar</button></div>`);
  pick = { sex: pr.sex, activity: pr.activity };
}
function goalSheet() {
  const pr = S.profile;
  openSheet(`<h2>Objetivo</h2><p class="lead">Peso actual: <b class="num">${fmt1(C.latestWeight(S))} kg</b></p>
    <div class="field"><label>Peso objetivo</label><div class="input-unit"><input class="input num" id="gl-w" inputmode="decimal" value="${fmt1(pr.goalWeight)}"><span class="u">kg</span></div></div>
    <div class="field"><label>Ritmo para perder peso</label><div class="opts">${C.PACES.map((x) => `<button class="opt ${pr.pace === x.v ? 'on' : ''}" data-a="chipPick" data-g="pace" data-v="${x.v}"><b>${x.label}</b><span>${x.desc}</span></button>`).join('')}</div></div>
    <div class="field"><label>Objetivo diario de calorías</label><div class="opts">
      <button class="opt ${pr.targetMode !== 'actividad' ? 'on' : ''}" data-a="chipPick" data-g="targetMode" data-v="fijo"><b>Fijo</b><span>El mismo objetivo todos los días. Tu actividad promedio ya está incluida en el mantenimiento.</span></button>
      <button class="opt ${pr.targetMode === 'actividad' ? 'on' : ''}" data-a="chipPick" data-g="targetMode" data-v="actividad"><b>Según actividad del día</b><span>Base sin ejercicio + lo que quemas ese día con pasos y entrenos. Más calorías los días activos.</span></button>
    </div><p class="note">En los dos modos el mantenimiento se sigue ajustando con tus datos reales y el déficit semanal es el mismo.</p></div>
    <div class="btns"><button class="btn blue" data-a="goalSave">Guardar</button></div>`);
  pick = { pace: pr.pace, targetMode: pr.targetMode || 'fijo' };
}
function aiSheet() {
  const P = AI.PROVIDERS;
  const field = (id) => `<div class="field"><label>${P[id].name}${P[id].free ? ' · gratis' : ' · de pago'} · <a href="${P[id].url}" target="_blank" rel="noopener" style="color:var(--blue2)">obtener clave</a></label>
    <input class="input" id="ai-${id}" value="${esc(S.settings[P[id].keyField] || '')}" placeholder="${P[id].hint}" autocomplete="off" autocapitalize="off" spellcheck="false"></div>`;
  openSheet(`<h2>Inteligencia artificial</h2><p class="lead">Si un modelo está saturado, FitCal prueba solo el siguiente: primero 6 modelos de Gemini, luego Groq, OpenRouter y Claude. Con una sola clave ya funciona; cuantas más pongas, menos fallos. Las claves se guardan solo en este teléfono.</p>
    ${field('gemini')}${field('groq')}${field('openrouter')}${field('claude')}
    <div id="ai-results"></div>
    <p class="note">Gemini, Groq y OpenRouter tienen planes gratuitos con límites; en los gratuitos el proveedor puede usar las fotos para mejorar sus modelos. Claude se paga por uso (centavos al mes para dos personas).</p>
    <div class="btns"><button class="btn blue" data-a="aiSave">Guardar y probar</button></div>`);
}
function resetSheet() {
  openSheet(`<h2>Borrar todo</h2><p class="lead">Se eliminarán tu perfil, comidas, pesos y medidas de este iPhone. No se puede deshacer.</p>
    <div class="field"><label>Escribe BORRAR para confirmar</label><input class="input" id="rs" autocapitalize="characters"></div>
    <div class="btns"><button class="btn danger" data-a="resetGo">Borrar todos mis datos</button></div>`);
}
async function exportData() {
  const all = await db.all();
  const blob = new Blob([JSON.stringify({ app: 'fitcal', v: 1, at: new Date().toISOString(), data: all })], { type: 'application/json' });
  const name = `FitCal-${(S.profile.name || 'copia').replace(/[^\p{L}\d]/gu, '')}-${C.dateKey()}.json`;
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Copia de FitCal' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function importData() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'application/json,.json';
  inp.onchange = async () => {
    try {
      const j = JSON.parse(await inp.files[0].text());
      if (j.app !== 'fitcal' || !j.data) throw new Error();
      await db.clear(); await db.setMany(j.data); await load(); render(); toast('Copia restaurada');
    } catch { toast('Ese archivo no es una copia de FitCal', true); }
  };
  inp.click();
}

/* ---------- ONBOARDING ---------- */
let ob = { step: 0, sex: null, activity: 'ligero', pace: 0.5 };
let pick = {};
const OB_STEPS = ['welcome', 'name', 'sex', 'body', 'weight', 'activity', 'pace', 'ai', 'plan'];
function renderOnboarding() {
  const step = OB_STEPS[ob.step];
  const prog = ob.step / (OB_STEPS.length - 1);
  const top = `<div class="ob-top"><button class="ob-back" data-a="obBack">${I.back}</button><div class="ob-prog"><i style="width:${prog * 100}%"></i></div></div>`;
  const next = (label = 'Continuar') => `<button class="btn" data-a="obNext">${label}</button>`;
  let h = '';
  if (step === 'welcome') {
    h = `<div class="welcome"><div class="logo">${LOGO}</div><h1>Come mejor.<br>Llega a tu meta.</h1>
      <p class="lead" style="font-size:17px">Escanea tus comidas, controla tu agua y tu actividad, y conoce exactamente cuántas calorías necesitas.</p></div>
      <button class="btn blue" data-a="obNext">Empezar</button><p class="note" style="text-align:center">Tus datos se quedan solo en este iPhone</p>`;
    return ($('#app').innerHTML = `<div class="ob view-enter">${h}</div>`);
  }
  if (step === 'name') h = `<h1>¿Cómo te llamas?</h1><p class="lead">Para personalizar tu app</p>
    <input class="input" id="ob-name" value="${esc(ob.name || '')}" placeholder="Tu nombre" style="font-size:22px" autocomplete="given-name">`;
  if (step === 'sex') h = `<h1>¿Cuál es tu sexo?</h1><p class="lead">Se usa para calcular tu metabolismo</p>
    <div class="opts">${[['m', 'Hombre'], ['f', 'Mujer']].map(([v, l]) => `<button class="opt ${ob.sex === v ? 'on' : ''}" data-a="obPick" data-g="sex" data-v="${v}" style="padding:20px"><b>${l}</b></button>`).join('')}</div>`;
  if (step === 'body') h = `<h1>Altura y edad</h1><p class="lead">Datos básicos para tu plan</p>
    <div class="field"><label>Altura</label><div class="input-unit"><input class="input num" id="ob-h" inputmode="decimal" value="${ob.heightCm || ''}" placeholder="170" style="font-size:22px"><span class="u">cm</span></div></div>
    <div class="field"><label>Año de nacimiento</label><input class="input num" id="ob-by" inputmode="numeric" value="${ob.birthYear || ''}" placeholder="1992" style="font-size:22px"></div>`;
  if (step === 'weight') h = `<h1>Tu peso</h1><p class="lead">¿Dónde estás y a dónde quieres llegar?</p>
    <div class="field"><label>Peso actual</label><div class="input-unit"><input class="input num" id="ob-w" inputmode="decimal" value="${ob.weight || ''}" placeholder="75" style="font-size:22px"><span class="u">kg</span></div></div>
    <div class="field"><label>Peso objetivo</label><div class="input-unit"><input class="input num" id="ob-g" inputmode="decimal" value="${ob.goal || ''}" placeholder="68" style="font-size:22px"><span class="u">kg</span></div></div>`;
  if (step === 'activity') h = `<h1>¿Qué tan activo eres?</h1><p class="lead">Se usa hasta que tengamos tus pasos y entrenamientos</p>
    <div class="opts">${Object.entries(C.ACTIVITY).map(([k, a]) => `<button class="opt ${ob.activity === k ? 'on' : ''}" data-a="obPick" data-g="activity" data-v="${k}"><b>${a.label}</b><span>${a.desc}</span></button>`).join('')}</div>`;
  if (step === 'pace') h = `<h1>¿A qué ritmo?</h1><p class="lead">Recomendado: rápido de ver, fácil de sostener</p>
    <div class="opts">${C.PACES.map((x) => `<button class="opt ${ob.pace === x.v ? 'on' : ''}" data-a="obPick" data-g="pace" data-v="${x.v}"><b>${x.label}</b><span>${x.desc} · ≈ ${fmt1(x.v / 100 * (ob.weight || 70))} kg</span></button>`).join('')}</div>`;
  if (step === 'ai') h = `<h1>Activa el escáner con IA</h1><p class="lead">Para analizar fotos de tus platos. Gratis con tu cuenta de Google. Puedes hacerlo después en Ajustes.</p>
    <ol class="steps-guide"><li>Abre <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener" style="color:var(--blue2)">aistudio.google.com/apikey</a></li><li>Toca <b>Create API key</b> y cópiala</li><li>Pégala aquí</li></ol>
    <input class="input" id="ob-key" value="${esc(ob.apiKey || '')}" placeholder="AIza… (opcional)" autocomplete="off" autocapitalize="off" spellcheck="false">`;
  if (step === 'plan') {
    const tmp = buildProfile();
    const p = C.plan({ profile: tmp, weights: [{ date: C.dateKey(), kg: ob.weight }], days: {} });
    h = `<h1>Tu plan está listo</h1><p class="lead">Se ajustará automáticamente con tus registros</p>
      <div class="card" style="text-align:center;padding:26px"><div class="muted small">Objetivo diario</div><div class="plan-num num">${fmt(p.target)}</div><div class="muted">kcal</div>
        <div class="grid3" style="margin-top:18px">${[['p', 'Proteína'], ['c', 'Carbos'], ['f', 'Grasas']].map(([k, l]) => `<div><div class="num" style="font-weight:800;font-size:20px;color:${COL[k]}">${p.macros[k]}g</div><div class="small muted">${l}</div></div>`).join('')}</div></div>
      <div class="card" style="margin-top:12px">
        <div class="kv"><span>Mantenimiento</span><b class="num">${fmt(p.maintenance.value)} kcal</b></div>
        ${p.mode !== 'mantener' ? `<div class="kv"><span>${p.mode === 'perder' ? 'Déficit' : 'Superávit'} semanal</span><b class="num">${fmt(Math.abs(p.weeklyDelta))} kcal</b></div>
        <div class="kv"><span>Llegarías a ${fmt1(p.goal)} kg</span><b>${p.eta ? shortDate(p.eta) : '—'}</b></div>` : ''}
        <div class="kv"><span>Agua diaria</span><b class="num">${fmt(Math.round(35 * ob.weight / 50) * 50)} ml</b></div>
      </div>`;
    return ($('#app').innerHTML = `<div class="ob view-enter">${top}<div class="ob-body">${h}</div><button class="btn blue" data-a="obFinish">Empezar</button></div>`);
  }
  $('#app').innerHTML = `<div class="ob view-enter">${top}<div class="ob-body">${h}</div>${next()}</div>`;
  const f = $('.ob-body input'); if (f) setTimeout(() => f.focus(), 250);
}
function buildProfile() {
  return { name: ob.name, sex: ob.sex, birthYear: ob.birthYear, heightCm: ob.heightCm, startWeight: ob.weight, goalWeight: ob.goal,
    activity: ob.activity, pace: ob.pace, waterGoal: null, createdAt: Date.now() };
}
function obNext() {
  const step = OB_STEPS[ob.step];
  if (step === 'name') { ob.name = $('#ob-name').value.trim(); if (!ob.name) return toast('Escribe tu nombre', true); }
  if (step === 'sex' && !ob.sex) return toast('Elige una opción', true);
  if (step === 'body') {
    ob.heightCm = numIn($('#ob-h').value); ob.birthYear = numIn($('#ob-by').value);
    const y = new Date().getFullYear();
    if (!ob.heightCm || ob.heightCm < 120 || ob.heightCm > 230) return toast('Revisa tu altura en cm', true);
    if (!ob.birthYear || ob.birthYear < y - 100 || ob.birthYear > y - 14) return toast('Revisa tu año de nacimiento', true);
  }
  if (step === 'weight') {
    ob.weight = numIn($('#ob-w').value); ob.goal = numIn($('#ob-g').value);
    if (!ob.weight || ob.weight < 30 || ob.weight > 300) return toast('Revisa tu peso actual', true);
    if (!ob.goal || ob.goal < 30 || ob.goal > 300) return toast('Revisa tu peso objetivo', true);
  }
  if (step === 'ai') ob.apiKey = $('#ob-key').value.trim();
  ob.step++;
  if (OB_STEPS[ob.step] === 'pace' && !(ob.weight - ob.goal > 0.5)) ob.step++;
  renderOnboarding();
}
async function obFinish() {
  S.profile = buildProfile();
  S.weights = [{ date: C.dateKey(), kg: ob.weight }];
  S.settings = { ...S.settings, apiKey: ob.apiKey || '' };
  await Promise.all([save('profile'), save('weights'), save('settings')]);
  S.tab = 'hoy'; render();
}

/* ---------- acciones ---------- */
const A = {
  closeSheet,
  tab: (d) => { S.tab = d.t; if (d.t === 'hoy' || d.t === 'actividad') {} window.scrollTo(0, 0); renderView(true); },
  pickDate: (d) => { if (d.k > C.dateKey()) return; S.date = d.k; renderView(); },
  shiftDate: (d) => { const k = C.addDays(S.date, +d.n); if (k > C.dateKey()) return; S.date = k; renderView(); },
  openAdd,
  photo: (d) => photoFlow(!!d.lib),
  describe: describeSheet, describeGo, manualSheet, manualGo,
  scanBarcode, bcPhoto,
  bcManual: () => { const v = $('#bc').value.replace(/\D/g, ''); if (v.length < 6) return toast('Código muy corto', true); scanBusy = true; onBarcode(v); },
  labelPhoto: (d) => labelPhoto(d.code),
  productForm: (d) => productForm(d.code, { name: d.name }),
  productSave: (d) => productSave(d.code),
  addRecent: (d) => { const r = clone(S.recents[+d.i]); openEditor({ ...r, id: undefined, time: undefined, meal: C.mealForTime(), preview: null }); },
  editFood: (d) => { const f = day().foods.find((x) => x.id === d.id); if (f) openEditor({ ...clone(f), items: f.items?.length ? clone(f.items) : [{ name: f.name, grams: 0, kcal: f.kcal / (f.portion || 1), p: f.p / (f.portion || 1), c: f.c / (f.portion || 1), f: f.f / (f.portion || 1), base: { grams: 0 } }] }); },
  edMeal: (d, el) => { draft.meal = d.m; el.parentElement.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === el)); },
  portion: (d) => { draft.portion = Math.max(0.25, Math.round(((draft.portion || 1) + +d.d) * 100) / 100); $('#ed-portion').value = fmt1(draft.portion); refreshEditor(); },
  edDelItem: (d) => {
    if (draft.items.length <= 1) return toast('Debe quedar al menos un ingrediente', true);
    draft.items.splice(+d.i, 1); openEditor(draft);
  },
  edSave: saveDraft,
  edItem: (d) => openItemEditor(+d.i),
  edFix: () => { if (!hasAI()) return toast('Agrega una clave de IA en Ajustes', true); fixSheet(); },
  fixGo,
  itAI: () => { if (!hasAI()) return toast('Agrega una clave de IA en Ajustes', true); readItemForm(); itemFromAI(); },
  itLabel: () => { if (!hasAI()) return toast('Agrega una clave de IA en Ajustes', true); itemFromLabel(); },
  itRecent: itemRecentSheet,
  itPickRecent: (d) => {
    const r = S.recents[+d.i];
    const sc = (r.portion || 1);
    const items = (r.items && r.items.length ? r.items : [{ name: r.name, grams: r.grams || 0, kcal: r.kcal, p: r.p, c: r.c, f: r.f }])
      .map((x) => ({ name: x.name, grams: (x.grams || 0) * sc, kcal: x.kcal * sc, p: x.p * sc, c: x.c * sc, f: x.f * sc, w: C.itemWater(x) * sc }));
    applyItems(items); toast('Ingrediente reemplazado');
  },
  itBackForm: () => renderItemEditor(),
  itSaved: () => { readItemForm(); if (!S.saved.length) return toast('Aún no tienes productos guardados', true); savedSheet('itPickSaved'); },
  itPickSaved: (d) => { applyItems([productItem(S.saved[+d.i])]); toast('Ingrediente reemplazado'); },
  itStore: () => { const it = readItemForm(); storeProduct(it); },
  savedSheet: () => savedSheet('addSaved'),
  addSaved: (d) => {
    const p = S.saved[+d.i];
    openEditor({ name: p.name, meal: C.mealForTime(), portion: 1, source: 'guardado', items: [productItem(p)] });
  },
  delSaved: (d) => {
    const p = S.saved[+d.i]; if (!p) return;
    S.saved.splice(+d.i, 1); save('saved');
    $('#saved-list').innerHTML = savedList('addSaved'); toast(`“${p.name}” eliminado`);
  },
  edSaveProducts: () => saveProductsSheet(),
  storeItem: (d, el) => { if (storeProduct(draft.items[+d.i])) { el.textContent = 'Guardado ✓'; el.disabled = true; } },
  storeWhole: (d, el) => {
    const t = totalsOf(draft);
    if (storeProduct({ name: draft.name, grams: t.grams, kcal: t.kcal, p: t.p, c: t.c, f: t.f, w: draft.items.reduce((s, it) => s + C.itemWater(it), 0) * (draft.portion || 1) })) { el.textContent = 'Plato guardado ✓'; el.disabled = true; }
  },
  itSave: () => { const it = readItemForm(); if (!it.kcal && !it.p && !it.c && !it.f) return toast('Escribe al menos las calorías', true); applyItems([it]); },
  itBack: () => { itemEdit = null; openEditor(draft); },
  edDelete: () => { const dd = day(); dd.foods = dd.foods.filter((x) => x.id !== draft.id); saveDay(); draft = null; closeSheet(); renderView(); toast('Comida eliminada'); },
  swaps: () => { if (!hasAI()) return toast('Agrega una clave de IA en Ajustes', true); showSwaps(); },
  useAlt: (d) => {
    const a = window.__alts[+d.i]; const back = window.__altBack;
    openEditor({ ...back, name: a.name, confidence: null, note: a.portion, items: [{ name: a.name, grams: a.grams, kcal: a.kcal, p: a.p, c: a.c, f: a.f, base: { grams: a.grams, kcal: a.kcal, p: a.p, c: a.c, f: a.f } }], portion: 1, water: undefined });
  },
  backToEditor: () => openEditor(window.__altBack),
  water: (d) => water(+d.ml),
  waterCustom, waterSave,
  wQuick: (d) => { $('#w-add').value = d.ml; },
  cardioSheet: () => { S.tab = S.tab === 'hoy' ? 'hoy' : S.tab; cardioSheet(); },
  cardioType: (d) => { cardioMin = $('#cd-min')?.value || cardioMin; cardioType = d.t; cardioSheet(); },
  cardioInt: (d) => { cardioMin = $('#cd-min')?.value || cardioMin; cardioInt = d.k; cardioSheet(); },
  bikeKind: (d) => { cardioMin = $('#cd-min')?.value || cardioMin; bikeKind = d.k; cardioSheet(); },
  cardioSave, strengthSheet, strengthSave,
  delEx: (d) => { const dd = day(); dd.exercises = dd.exercises.filter((e) => e.id !== d.id); saveDay(); renderView(); },
  stepsEdit,
  stepsSave: () => { const v = numIn($('#steps-in').value); day().steps = v != null ? Math.round(v) : null; saveDay(); closeSheet(); renderView(); },
  healthImport, healthGuide,
  runShortcut: () => { location.href = 'shortcuts://run-shortcut?name=' + encodeURIComponent(SHORTCUT_NAME); },
  weightSheet,
  weightSave: () => {
    const kg = numIn($('#wt').value); const k = $('#wt-date').value || C.dateKey();
    if (!kg || kg < 30 || kg > 300) return toast('Revisa el peso', true);
    S.weights = S.weights.filter((w) => w.date !== k).concat({ date: k, kg });
    save('weights'); closeSheet(); renderView(); toast(`${fmt1(kg)} kg registrado`);
  },
  delWeight: (d) => { if (S.weights.length <= 1) return toast('Debe quedar al menos un peso', true); S.weights = S.weights.filter((w) => w.date !== d.k); save('weights'); renderView(); },
  range: (d) => { S.range = +d.r; renderView(); },
  weekNav: (d) => { S.weekOffset = Math.min(0, S.weekOffset + +d.n); renderView(); },
  measureSheet,
  measureSave: () => {
    const m = { date: C.dateKey() };
    for (const k of ['neck', 'waist', 'hip', 'chest', 'arm', 'thigh']) { const v = numIn($('#ms-' + k).value); if (v) m[k] = v; }
    if (Object.keys(m).length < 2) return toast('Escribe al menos una medida', true);
    S.measures = S.measures.filter((x) => x.date !== m.date).concat(m); save('measures'); closeSheet(); renderView(); toast('Medidas guardadas');
  },
  profileSheet, goalSheet, aiSheet, resetSheet, exportData, importData,
  chipPick: (d, el) => { pick[d.g] = d.g === 'pace' ? +d.v : d.v; el.parentElement.querySelectorAll('.chip,.opt').forEach((c) => c.classList.toggle('on', c === el)); },
  profileSave: () => {
    const h = numIn($('#pf-h').value), by = numIn($('#pf-by').value);
    if (!h || h < 120 || h > 230) return toast('Revisa la altura', true);
    Object.assign(S.profile, { name: $('#pf-n').value.trim(), heightCm: h, birthYear: by || S.profile.birthYear, sex: pick.sex, activity: pick.activity });
    save('profile'); closeSheet(); renderView(); toast('Perfil actualizado');
  },
  goalSave: () => {
    const g = numIn($('#gl-w').value); if (!g || g < 30) return toast('Revisa el peso objetivo', true);
    S.profile.goalWeight = g; S.profile.pace = pick.pace; S.profile.targetMode = pick.targetMode; save('profile'); closeSheet(); renderView(); toast('Objetivo actualizado');
  },
  aiSave: async (d, el) => {
    for (const [id, p] of Object.entries(AI.PROVIDERS)) S.settings[p.keyField] = $('#ai-' + id).value.trim();
    delete S.settings.model;
    await save('settings');
    if (!hasAI()) { closeSheet(); return renderView(); }
    el.disabled = true; el.textContent = 'Probando cada proveedor…';
    try {
      const res = await AI.testProviders(S.settings);
      $('#ai-results').innerHTML = `<div class="card" style="margin-bottom:12px">${res.map((r) => `<div class="kv"><span>${r.name}</span><b style="color:${r.ok ? 'var(--ok)' : 'var(--danger)'};font-size:13px;text-align:right;max-width:60%">${esc(r.msg)}</b></div>`).join('')}</div>`;
      renderView();
    } catch (e) { toast(e.message, true); }
    el.disabled = false; el.textContent = 'Guardar y probar';
  },
  resetGo: async () => { if ($('#rs').value.trim().toUpperCase() !== 'BORRAR') return toast('Escribe BORRAR', true); await db.clear(); location.reload(); },
  obNext, obFinish,
  obBack: () => { ob.step = Math.max(0, ob.step - 1); if (OB_STEPS[ob.step] === 'pace' && !(ob.weight - ob.goal > 0.5)) ob.step--; renderOnboarding(); },
  obPick: (d, el) => { ob[d.g] = d.g === 'pace' ? +d.v : d.v; el.parentElement.querySelectorAll('.opt').forEach((c) => c.classList.toggle('on', c === el)); },
};

const INPUTS = {
  savedQ: (el) => { savedQuery = el.value; $('#saved-list').innerHTML = savedList(el.dataset.act); },
  itGrams: (el) => {
    const it = itemEdit?.it; const v = numIn(el.value);
    if (!it || v == null || !it.base || !(it.base.grams > 0)) return;
    const k = v / it.base.grams;
    for (const key of ['kcal', 'p', 'c', 'f']) { const inp = $('#it-' + key); if (inp) inp.value = fmt1(it.base[key] * k); }
    const wi = $('#it-w'); if (wi) wi.value = fmt1(it.base.w != null ? it.base.w * k : C.guessWater($('#it-name').value, v));
  },
  edName: (el) => { draft.name = el.value; },
  edPortion: (el) => { const v = numIn(el.value); if (v && v > 0) { draft.portion = v; refreshEditor(); } },
  edGrams: (el) => {
    const it = draft.items[+el.dataset.i]; const v = numIn(el.value);
    if (v == null) return;
    it.grams = v;
    if (it.base && it.base.grams > 0) { const k = v / it.base.grams; it.kcal = it.base.kcal * k; it.p = it.base.p * k; it.c = it.base.c * k; it.f = it.base.f * k; if (it.base.w != null) it.w = it.base.w * k; }
    refreshEditor();
  },
  cardioCalc: () => { const o = $('#cd-out'); if (o) o.textContent = fmt(cardioValues().kcal); },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-a]');
  if (!el) return;
  const fn = A[el.dataset.a];
  if (fn) { e.preventDefault(); fn({ ...el.dataset }, el, e); }
});
document.addEventListener('input', (e) => { const h = e.target.dataset?.in; if (h && INPUTS[h]) INPUTS[h](e.target); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('.ob input')) { e.preventDefault(); obNext(); }
});
$('#backdrop').addEventListener('click', closeSheet);

// Al volver a la app (por ejemplo después del atajo), refrescar la vista
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.profile) {
    if (S.date !== C.dateKey() && !$('#sheet').classList.contains('on')) { S.date = C.dateKey(); }
    if (!$('#sheet').classList.contains('on')) renderView();
  }
});

(async function init() {
  try { await navigator.storage?.persist?.(); } catch {}
  await load();
  render();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
