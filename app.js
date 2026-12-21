/* 現調ノート 本体
 * データはすべてこの端末のブラウザ内（IndexedDB：survey1）に保存します。
 * 外部への送信は行いません（バックアップは利用者が共有メニューで保存先を選ぶ方式）。
 */
'use strict';
const APP_VERSION = '2.1.2';
const DB_NAME = 'survey1';

/* ===== 選択項目 ===== */
const PARTS = ['屋上','屋根','外壁','床','壁','天井','建具','階段','柱・梁','外構','防水','その他'];
const CONDS = ['未確認','ひび割れ','漏水跡','腐食','浮き・剥離','破損','変形','汚損','異常なし','要詳細調査','その他'];
const PRIOS = [['A','A 緊急対応'],['B','B 早期改修'],['C','C 計画改修'],['D','D 継続使用可能'],['','未判定']];
const PRIO_LABEL = {A:'A 緊急対応',B:'B 早期改修',C:'C 計画改修',D:'D 継続使用可能','':'未判定'};
const PCOL = {A:'#d32f2f',B:'#ef6c00',C:'#c9a000',D:'#2e7d32','':'#455a64'};
const DIR_ARROW = ['↑','↗','→','↘','↓','↙','←','↖'];
const DIR_NAME = ['上','右上','右','右下','下','左下','左','左上'];
const COLORS = ['#e53935','#ffeb3b','#1e88e5','#43a047','#ffffff','#111111'];

/* ===== 小道具 ===== */
const $ = s => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; };
const hm = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const hms = (d = new Date()) => `${hm(d)}:${pad(d.getSeconds())}`;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fileSafe = s => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60);
const fmtBytes = b => b > 1e9 ? (b/1e9).toFixed(2)+' GB' : b > 1e6 ? (b/1e6).toFixed(1)+' MB' : Math.round(b/1e3)+' KB';
const fmtDate = s => s ? s.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1年$2月$3日').replace(/年0/, '年').replace(/月0/, '月') : '';

let toastTimer;
function toast(msg, ms = 2200) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

/* ===== 画面内ダイアログ（alert/confirm/prompt の代わり） ===== */
function dialog({ title = '', msg = '', input = null, buttons = [{ label: 'OK', cls: 'green', value: true }], wide = false, body = null, onOpen = null }) {
  return new Promise(resolve => {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<div class="dlg${wide ? ' wide' : ''}">${title ? `<h2>${esc(title)}</h2>` : ''}${msg ? `<p>${esc(msg)}</p>` : ''}<div class="dbody"></div>${input ? `<input class="dinp" type="${input.type || 'text'}" placeholder="${esc(input.placeholder || '')}">` : ''}<div class="row acts"></div></div>`;
    const inp = m.querySelector('.dinp'); if (inp) inp.value = input.value ?? '';
    if (body) m.querySelector('.dbody').append(body);
    const row = m.querySelector('.acts');
    const close = v => { m.remove(); resolve(v); };
    buttons.forEach(b => {
      const el = document.createElement('button'); el.className = 'btn ' + (b.cls || ''); el.textContent = b.label;
      el.onclick = () => close(inp && b.value === true ? inp.value : b.value);
      row.append(el);
    });
    if (inp) inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) close(inp.value); });
    document.body.append(m);
    if (inp) setTimeout(() => { inp.focus(); inp.select?.(); }, 50);
    onOpen?.(m, close);
  });
}
const uiAlert = (msg, title = '') => dialog({ title, msg });
const uiConfirm = (msg, ok = 'OK', danger = false, title = '') => dialog({ title, msg, buttons: [{ label: 'キャンセル', value: false }, { label: ok, cls: danger ? 'red' : 'green', value: true }] });
const uiPrompt = (title, value = '', placeholder = '', type = 'text') => dialog({ title, input: { value, placeholder, type }, buttons: [{ label: 'キャンセル', value: null }, { label: 'OK', cls: 'green', value: true }] });

/* ===== データベース（IndexedDB） ===== */
// 既存のストアは削除せず、不足しているストア・索引だけを追加する方式。
const DEF = { projects: [], drawings: ['projectId'], records: ['projectId'], photos: ['projectId'], meta: [] };
let db = null;
const rq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const txDone = t => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('保存が中断されました')); });

function openRaw(ver) {
  return new Promise((res, rej) => {
    const r = ver ? indexedDB.open(DB_NAME, ver) : indexedDB.open(DB_NAME);
    r.onupgradeneeded = () => {
      const d = r.result, t = r.transaction;
      for (const [s, idx] of Object.entries(DEF)) {
        const os = d.objectStoreNames.contains(s) ? t.objectStore(s) : d.createObjectStore(s, { keyPath: s === 'meta' ? 'key' : 'id' });
        for (const i of idx) if (!os.indexNames.contains(i)) os.createIndex(i, i);
      }
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('別のタブで現調ノートが開いています。他のタブを閉じてください。'));
  });
}
async function openDB() {
  let d = await openRaw();
  const lacks = Object.entries(DEF).some(([s, idx]) => {
    if (!d.objectStoreNames.contains(s)) return true;
    const os = d.transaction(s).objectStore(s);
    return idx.some(i => !os.indexNames.contains(i));
  });
  if (lacks) { const v = d.version + 1; d.close(); d = await openRaw(v); }
  return d;
}
// iPadのSafariは、写真選択・ファイル選択などで画面が裏に回ると保存領域との接続を閉じることがある。
// その場合は自動でつなぎ直して、同じ処理をやり直す。
let dbClosed = true, dbOpening = null;
function ensureDB() {
  if (db && !dbClosed) return Promise.resolve(db);
  if (!dbOpening) dbOpening = openDB().then(d => {
    db = d; dbClosed = false;
    d.onclose = () => { dbClosed = true; };
    d.onversionchange = () => { dbClosed = true; d.close(); };
    return d;
  }).finally(() => { dbOpening = null; });
  return dbOpening;
}
const isConnErr = e => e && e.name !== 'QuotaExceededError' && (e.name === 'InvalidStateError' || e.name === 'UnknownError' || e.name === 'AbortError' || /clos|connection|中断/i.test(e.message || ''));
async function withDB(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(await ensureDB()); }
    catch (e) {
      if (i >= 3 || !isConnErr(e)) throw e;
      dbClosed = true; try { db?.close(); } catch {}
      await sleep(200 * (i + 1));
    }
  }
}
const dbGet = (s, k) => withDB(d => rq(d.transaction(s).objectStore(s).get(k)));
const dbAll = s => withDB(d => rq(d.transaction(s).objectStore(s).getAll()));
const dbByProj = (s, pid) => withDB(d => rq(d.transaction(s).objectStore(s).index('projectId').getAll(pid)));
async function dbPut(store, ...objs) {
  await withDB(d => { const t = d.transaction(store, 'readwrite'); const os = t.objectStore(store); objs.forEach(o => os.put(o)); return txDone(t); });
  markSaved();
}
async function dbWrite(ops) { // [{store, put|del}] を1回でまとめて保存
  const stores = [...new Set(ops.map(o => o.store))];
  await withDB(d => {
    const t = d.transaction(stores, 'readwrite');
    ops.forEach(o => o.put ? t.objectStore(o.store).put(o.put) : t.objectStore(o.store).delete(o.del));
    return txDone(t);
  });
  markSaved();
}
const setMeta = (key, value) => dbPut('meta', { key, value }).catch(() => {});
const getMeta = async key => (await dbGet('meta', key).catch(() => null))?.value;

let lastSaved = null;
function markSaved(label = '自動保存') {
  lastSaved = new Date();
  const el = $('#saveState'); el.classList.remove('warn');
  el.innerHTML = `${label}済み<br>${hms(lastSaved)}`;
}
function markError(msg) { const el = $('#saveState'); el.classList.add('warn'); el.textContent = msg; }

/* ===== 状態 ===== */
const S = {
  projects: [], proj: null, drawings: [], records: [], photos: new Map(),
  drwId: null, view: { s: 1, x: 0, y: 0 }, fitS: 1, mode: null, moveRecId: null, selRecId: null,
};
const urlCache = new Map(); // 写真ID → サムネイルURL
function thumbUrl(ph) {
  if (!ph?.thumb) return '';
  const key = ph.id + ':' + (ph.updatedAt || 0);
  if (!urlCache.has(key)) urlCache.set(key, URL.createObjectURL(ph.thumb));
  return urlCache.get(key);
}
function clearUrls() { urlCache.forEach(u => URL.revokeObjectURL(u)); urlCache.clear(); }
const curDrawing = () => S.drawings.find(d => d.id === S.drwId) || null;

/* ===== 物件 ===== */
async function createProject(name) {
  const p = { id: uid(), name, createdAt: Date.now(), updatedAt: Date.now() };
  await dbPut('projects', p); S.projects.push(p); return p;
}
function renderProjSel() {
  const sel = $('#projSel');
  const list = [...S.projects].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  sel.innerHTML = list.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  if (S.proj) sel.value = S.proj.id;
}
async function loadProject(id) {
  const p = S.projects.find(x => x.id === id) || S.projects[0];
  if (!p) return;
  clearUrls();
  S.proj = p; S.selRecId = null; setMode(null);
  const [drs, recs, phs] = await Promise.all([dbByProj('drawings', p.id), dbByProj('records', p.id), dbByProj('photos', p.id)]);
  S.drawings = drs.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt || 0) - (b.createdAt || 0));
  S.records = recs;
  S.photos = new Map(phs.map(x => [x.id, x]));
  const lastD = await getMeta('lastDrawing:' + p.id);
  S.drwId = S.drawings.some(d => d.id === lastD) ? lastD : S.drawings[0]?.id || null;
  setMeta('lastProjectId', p.id);
  renderProjSel(); renderDrwSel(); showDrawing(); renderList();
}
async function touchProject() { if (S.proj) { S.proj.updatedAt = Date.now(); await dbPut('projects', S.proj).catch(() => {}); } }

$('#projSel').onchange = e => loadProject(e.target.value);
$('#bNewProj').onclick = async () => {
  const name = await uiPrompt('新規物件の名称', '', '例：〇〇ビル 外壁改修');
  if (name == null) return;
  const p = await createProject(name.trim() || '名称未設定の物件');
  await loadProject(p.id); toast('新規物件を登録しました');
};
$('#bRenProj').onclick = async () => {
  if (!S.proj) return;
  const name = await uiPrompt('物件名称の変更', S.proj.name);
  if (name == null || !name.trim()) return;
  S.proj.name = name.trim(); await touchProject(); renderProjSel(); toast('名称を変更しました');
};

/* ===== 保存ボタン ===== */
$('#bSave').onclick = async () => {
  try {
    if (!$('#editor').classList.contains('hidden') && E.dirty) await saveEditor();
    await touchProject();
    let persisted = false;
    try { persisted = await navigator.storage?.persist?.(); } catch {}
    markSaved('保存');
    toast(persisted ? '保存しました（端末内に保存済み）' : '保存しました');
  } catch (e) { markError('保存できません'); uiAlert(String(e.message || e), '保存エラー'); }
};

/* ===== 図面 ===== */
function renderDrwSel() {
  const sel = $('#drwSel');
  sel.innerHTML = S.drawings.length ? S.drawings.map(d => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('') : '<option value="">（図面なし）</option>';
  sel.value = S.drwId || '';
}
$('#drwSel').onchange = e => { S.drwId = e.target.value || null; setMeta('lastDrawing:' + S.proj.id, S.drwId); setMode(null); showDrawing(); renderList(); };

let drwUrl = null;
function showDrawing() {
  const d = curDrawing(), img = $('#drwImg'), board = $('#board');
  $('#empty').classList.toggle('hidden', !!d);
  board.classList.toggle('hidden', !d);
  if (drwUrl) { URL.revokeObjectURL(drwUrl); drwUrl = null; }
  if (!d) { img.removeAttribute('src'); $('#pins').innerHTML = ''; renderOverlay(); return; }
  drwUrl = URL.createObjectURL(d.image);
  img.src = drwUrl; img.width = d.w; img.height = d.h;
  $('#pins').style.width = d.w + 'px'; $('#pins').style.height = d.h + 'px';
  fitView(); renderOverlay(); renderPins();
}
function fitView() {
  const d = curDrawing(); if (!d) return;
  const r = $('#stage').getBoundingClientRect();
  if (!r.width) return;
  const s = Math.min(r.width / d.w, r.height / d.h) * 0.96;
  S.fitS = s; S.view = { s, x: (r.width - d.w * s) / 2, y: (r.height - d.h * s) / 2 };
  applyView();
}
function applyView() {
  const b = $('#board'), v = S.view;
  b.style.transform = `translate(${v.x}px,${v.y}px) scale(${v.s})`;
  b.style.setProperty('--inv', 1 / v.s);
}
function zoomAt(ns, cx, cy) {
  const v = S.view; ns = clamp(ns, S.fitS * 0.5, Math.max(4, S.fitS * 14));
  v.x = cx - (cx - v.x) * ns / v.s; v.y = cy - (cy - v.y) * ns / v.s; v.s = ns; applyView();
}
const stageCenter = () => { const r = $('#stage').getBoundingClientRect(); return [r.width / 2, r.height / 2]; };
$('#zIn').onclick = () => zoomAt(S.view.s * 1.4, ...stageCenter());
$('#zOut').onclick = () => zoomAt(S.view.s / 1.4, ...stageCenter());
$('#zFit').onclick = fitView;

function pinSvg(r) {
  const col = PCOL[r.priority || ''] || PCOL[''];
  const wedge = r.dir == null || r.dir === '' ? '' :
    `<path d="M32 32 L19 3 Q32 -3 45 3 Z" fill="${col}" fill-opacity=".5" stroke="${col}" stroke-width="2" transform="rotate(${Number(r.dir) * 45} 32 32)"/>`;
  const no = String(r.no ?? '');
  return `<svg viewBox="0 0 64 64">${wedge}<circle cx="32" cy="32" r="15" fill="${col}" stroke="#fff" stroke-width="2.5"/><text x="32" y="37.5" text-anchor="middle" font-size="${no.length > 2 ? 11 : 15}" font-weight="700" fill="#fff" font-family="sans-serif">${esc(no)}</text></svg>`;
}
function renderPins() {
  const d = curDrawing(); if (!d) return;
  $('#pins').innerHTML = S.records.filter(r => r.drawingId === d.id && r.x != null).sort((a, b) => a.no - b.no).map(r =>
    `<div class="pin${r.id === S.selRecId ? ' sel' : ''}" data-id="${esc(r.id)}" style="left:${r.x * d.w}px;top:${r.y * d.h}px">${pinSvg(r)}<div class="hit"></div></div>`).join('');
}

function setMode(m, recId = null) {
  if (S.mode === 'draw' && m !== 'draw') { D.cur = null; D.hist = []; }
  S.mode = m; S.moveRecId = recId;
  $('#stage').classList.toggle('placing', m === 'place' || m === 'move');
  $('#stage').classList.toggle('drawing', m === 'draw');
  $('#dtools').classList.toggle('hidden', m !== 'draw');
  $('#bDraw').classList.toggle('on', m === 'draw');
  $('#bDraw').textContent = m === 'draw' ? '✎ 書込み中' : '✎ 図面書込み';
  $('#hint').classList.toggle('hidden', !m || m === 'draw');
  $('#hint').textContent = m === 'move' ? '新しい撮影位置をタップしてください' : '図面上の撮影位置をタップしてください';
  const b = $('#bPlace'); b.textContent = m === 'place' ? '指定をやめる' : '＋ 撮影位置を指定';
  b.classList.toggle('green', m !== 'place');
}
$('#bPlace').onclick = () => {
  if (!curDrawing()) { uiAlert('先に図面を取り込んでください。図面がない場合は「図面なしで記録」を使います。'); return; }
  setMode(S.mode === 'place' ? null : 'place');
};

/* 図面上の操作：1本指＝移動・タップ、2本指＝拡大縮小 */
{
  const stage = $('#stage'); const ptrs = new Map(); let g = null;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const local = (x, y) => { const r = stage.getBoundingClientRect(); return [x - r.left, y - r.top]; };
  stage.addEventListener('pointerdown', e => {
    if (!curDrawing() || e.target.closest('.zoom, #empty, #dtools')) return;
    stage.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1 && S.mode === 'draw' && !(D.penOnly && e.pointerType === 'touch')) { g = { t: 'draw', id: e.pointerId }; drawStart(e); return; }
    if (ptrs.size === 2 && g?.t === 'draw') drawCancel();
    if (ptrs.size === 1) g = { t: 'tap', sx: e.clientX, sy: e.clientY, vx: S.view.x, vy: S.view.y, target: e.target, id: e.pointerId };
    else if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()]; const [mx, my] = local((a.x + b.x) / 2, (a.y + b.y) / 2);
      g = { t: 'pinch', d: dist(a, b), s: S.view.s, px: (mx - S.view.x) / S.view.s, py: (my - S.view.y) / S.view.s };
    }
  });
  stage.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId) || !g) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.t === 'draw') { if (e.pointerId === g.id) drawMove(e); return; }
    if (g.t === 'pinch' && ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()]; const [mx, my] = local((a.x + b.x) / 2, (a.y + b.y) / 2);
      const s = clamp(g.s * dist(a, b) / g.d, S.fitS * 0.5, Math.max(4, S.fitS * 14));
      S.view = { s, x: mx - g.px * s, y: my - g.py * s }; applyView();
    } else if (g.t === 'tap' || g.t === 'pan') {
      const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
      if (g.t === 'tap' && Math.hypot(dx, dy) > 10) g.t = 'pan';
      if (g.t === 'pan') { S.view.x = g.vx + dx; S.view.y = g.vy + dy; applyView(); }
    }
  });
  const up = e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    if (g?.t === 'draw' && e.pointerId === g.id) { e.type === 'pointerup' ? drawEnd() : drawCancel(); g = null; return; }
    if (g?.t === 'tap' && e.type === 'pointerup') onStageTap(e.clientX, e.clientY, g.target);
    if (ptrs.size === 1) { const [id, p] = [...ptrs.entries()][0]; g = { t: 'pan', sx: p.x, sy: p.y, vx: S.view.x, vy: S.view.y, id }; }
    else if (ptrs.size === 0) g = null;
  };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = local(e.clientX, e.clientY); zoomAt(S.view.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15), x, y); }, { passive: false });
  ['gesturestart', 'gesturechange'].forEach(t => document.addEventListener(t, e => e.preventDefault()));
}
async function onStageTap(cx, cy, target) {
  const d = curDrawing(); if (!d || S.mode === 'draw') return;
  const r = $('#stage').getBoundingClientRect();
  const x = (cx - r.left - S.view.x) / S.view.s / d.w, y = (cy - r.top - S.view.y) / S.view.s / d.h;
  const inside = x >= 0 && x <= 1 && y >= 0 && y <= 1;
  if (S.mode === 'place') {
    if (!inside) { toast('図面の範囲内をタップしてください'); return; }
    setMode(null);
    openEditor(newRecord({ drawingId: d.id, x, y }), true);
    return;
  }
  if (S.mode === 'move') {
    if (!inside) { toast('図面の範囲内をタップしてください'); return; }
    const rec = S.records.find(q => q.id === S.moveRecId); setMode(null);
    if (!rec) return;
    Object.assign(rec, { drawingId: d.id, x, y, updatedAt: Date.now() });
    await dbPut('records', rec); renderPins(); renderList(); toast(`No.${rec.no} の位置を変更しました`);
    return;
  }
  const pin = target?.closest?.('.pin');
  if (pin) { const rec = S.records.find(q => q.id === pin.dataset.id); if (rec) openEditor(rec, false); }
}
window.addEventListener('resize', () => { fitView(); if (!$('#editor').classList.contains('hidden')) sizeCanvas(); });

/* 図面の取込（PDF・画像） */
$('#bAddPdf').onclick = $('#bEmptyPdf').onclick = () => $('#inPdf').click();
$('#inPdf').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await importDrawingFile(f); };

const toBlob = (cv, type = 'image/png', q) => new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error('画像の作成に失敗しました（端末のメモリ不足の可能性があります）')), type, q));
function loadImg(blob) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(blob); const im = new Image();
    im.onload = () => res(im); im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('画像を読み込めませんでした')); };
    im.src = u;
  });
}
async function addDrawing(name, image, w, h, source = '', page = null) {
  const d = { id: uid(), projectId: S.proj.id, name, order: S.drawings.reduce((m, x) => Math.max(m, x.order ?? 0), 0) + 1, image, w, h, source, page, createdAt: Date.now() };
  await dbPut('drawings', d); S.drawings.push(d); return d;
}
async function importDrawingFile(file) {
  const base = file.name.replace(/\.[^.]+$/, '');
  try {
    if (/^image\//.test(file.type) || /\.(jpe?g|png|gif|webp|heic)$/i.test(file.name)) {
      toast('図面を取り込み中…');
      const im = await loadImg(file); let w = im.naturalWidth, h = im.naturalHeight, blob = file;
      const k = Math.min(1, 4000 / Math.max(w, h));
      if (k < 1) { const cv = document.createElement('canvas'); cv.width = Math.round(w * k); cv.height = Math.round(h * k); cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height); blob = await toBlob(cv, 'image/jpeg', 0.92); w = cv.width; h = cv.height; }
      URL.revokeObjectURL(im.src);
      const d = await addDrawing(base, blob, w, h, file.name);
      selectDrawing(d.id); toast('図面を追加しました'); return;
    }
    if (!window.pdfjsLib) { uiAlert('PDF読込部品が読み込まれていません。通信できる場所で一度アプリを開き直してください。'); return; }
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'worker.js';
    toast('PDFを読み込み中…', 4000);
    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    let pages = [1];
    if (pdf.numPages > 1) { pages = await choosePages(pdf, file.name); if (!pages?.length) return; }
    let last = null;
    for (let i = 0; i < pages.length; i++) {
      toast(`図面を取り込み中（${i + 1}/${pages.length}）`, 60000);
      const page = await pdf.getPage(pages[i]);
      const vp1 = page.getViewport({ scale: 1 });
      const scale = Math.min(3200 / Math.max(vp1.width, vp1.height), 5);
      const vp = page.getViewport({ scale });
      const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const blob = await toBlob(cv, 'image/png');
      last = await addDrawing(pdf.numPages > 1 ? `${base} p.${pages[i]}` : base, blob, cv.width, cv.height, file.name, pages[i]);
      cv.width = cv.height = 0; page.cleanup();
    }
    pdf.destroy();
    if (last) selectDrawing(last.id);
    toast(`図面を${pages.length}枚追加しました`);
  } catch (err) {
    console.error(err); uiAlert('図面を取り込めませんでした。\n' + (err.message || err), '取込エラー');
  }
}
async function choosePages(pdf, fname) {
  const body = document.createElement('div');
  body.innerHTML = `<p class="small">取り込むページをタップして選んでください（全${pdf.numPages}ページ）。</p><div class="row" style="justify-content:flex-start;margin:0"><button class="btn" data-a="all">すべて選択</button><button class="btn" data-a="none">すべて解除</button></div><div class="pages"></div>`;
  const grid = body.querySelector('.pages'); const sel = new Set([1]);
  for (let n = 1; n <= pdf.numPages; n++) grid.insertAdjacentHTML('beforeend', `<div class="pg${n === 1 ? ' on' : ''}" data-n="${n}"><img alt=""><div>${n}ページ</div></div>`);
  grid.onclick = e => { const p = e.target.closest('.pg'); if (!p) return; const n = +p.dataset.n; sel.has(n) ? sel.delete(n) : sel.add(n); p.classList.toggle('on', sel.has(n)); };
  body.querySelector('[data-a=all]').onclick = () => { grid.querySelectorAll('.pg').forEach(p => { sel.add(+p.dataset.n); p.classList.add('on'); }); };
  body.querySelector('[data-a=none]').onclick = () => { sel.clear(); grid.querySelectorAll('.pg').forEach(p => p.classList.remove('on')); };
  let alive = true;
  (async () => { // 縮小表示を順番に作成
    for (let n = 1; n <= pdf.numPages && alive; n++) {
      try {
        const page = await pdf.getPage(n); const vp1 = page.getViewport({ scale: 1 }); const vp = page.getViewport({ scale: 220 / Math.max(vp1.width, vp1.height) });
        const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
        await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
        const im = grid.querySelector(`[data-n="${n}"] img`); if (im) im.src = cv.toDataURL('image/jpeg', 0.7);
      } catch {}
    }
  })();
  const ok = await dialog({ title: 'PDFのページを選択：' + fname, body, wide: true, buttons: [{ label: 'キャンセル', value: false }, { label: '選んだページを取り込む', cls: 'green', value: true }] });
  alive = false;
  return ok ? [...sel].sort((a, b) => a - b) : null;
}
function selectDrawing(id) {
  S.drwId = id; setMeta('lastDrawing:' + S.proj.id, id);
  renderDrwSel(); showDrawing(); renderList();
}
$('#bDrwMenu').onclick = async () => {
  const d = curDrawing();
  const v = await dialog({ title: '図面の操作', msg: d ? `表示中：${d.name}` : '', buttons: [
    ...(d ? [{ label: '図面名称を変更', value: 'ren' }] : []), { label: 'サンプル図面を追加', value: 'sample' }, { label: '閉じる', value: null }] });
  if (v === 'ren') {
    const n = await uiPrompt('図面名称の変更', d.name); if (n == null || !n.trim()) return;
    d.name = n.trim(); await dbPut('drawings', d); renderDrwSel(); toast('図面名称を変更しました');
  } else if (v === 'sample') addSample();
};
$('#bSample').onclick = () => addSample();
async function addSample() {
  const W = 2400, H = 1600, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
  const X = [300, 800, 1300, 1800, 2100], Y = [300, 800, 1300];
  c.strokeStyle = '#999'; c.lineWidth = 2; c.setLineDash([30, 10, 6, 10]);
  X.forEach(x => { c.beginPath(); c.moveTo(x, 150); c.lineTo(x, 1450); c.stroke(); });
  Y.forEach(y => { c.beginPath(); c.moveTo(150, y); c.lineTo(2250, y); c.stroke(); });
  c.setLineDash([]); c.font = 'bold 34px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#333';
  X.forEach((x, i) => { c.beginPath(); c.arc(x, 110, 34, 0, 7); c.stroke(); c.fillText('X' + (i + 1), x, 111); });
  Y.forEach((y, i) => { c.beginPath(); c.arc(110, y, 34, 0, 7); c.stroke(); c.fillText('Y' + (i + 1), 110, y + 1); });
  c.strokeStyle = '#222'; c.lineWidth = 14; c.strokeRect(300, 300, 1800, 1000);
  c.lineWidth = 7;
  const wall = (x1, y1, x2, y2) => { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); };
  wall(800, 300, 800, 800); wall(300, 800, 1800, 800); wall(1300, 300, 1300, 800); wall(1800, 300, 1800, 1300); wall(1300, 950, 1800, 950); wall(1550, 950, 1550, 1300);
  c.fillStyle = '#fff'; [[560, 800], [1060, 800], [1560, 800], [1800, 560], [1800, 1100]].forEach(([x, y]) => c.fillRect(x - 55, y - 10, 110, 20));
  c.fillStyle = '#222'; c.font = 'bold 48px sans-serif';
  [['会議室', 550, 550], ['事務室', 1050, 550], ['応接室', 1550, 550], ['事務室（執務エリア）', 1050, 1060], ['倉庫', 1550, 870], ['便所', 1425, 1130], ['階段', 1675, 1130], ['EV', 1950, 550], ['廊下', 1950, 1050]].forEach(([t, x, y]) => c.fillText(t, x, y));
  c.strokeStyle = '#555'; c.lineWidth = 3; for (let i = 0; i < 8; i++) wall(1575 + i * 25, 1000, 1575 + i * 25, 1260);
  c.font = '40px sans-serif'; c.textAlign = 'left'; c.fillText('サンプル図面　1階平面図　S=1/100', 300, 1480);
  const d = await addDrawing('サンプル 1階平面図', await toBlob(cv), W, H, 'sample');
  selectDrawing(d.id); toast('サンプル図面を追加しました');
}

/* ===== 図面への書込み ===== */
// 書込みは図面データ（drawings）の shapes に保存。取り込んだ図面の画像そのものは変更しない。
const D = { tool: 'pen', color: COLORS[0], width: 2, penOnly: false, visible: true, cur: null, hist: [], erased: null };
$('#dcolors').innerHTML = COLORS.map((c, i) => `<button class="col${i ? '' : ' on'}" data-c="${c}" style="background:${c}" aria-label="色"></button>`).join('');
$('#bDraw').onclick = () => {
  if (!curDrawing()) { uiAlert('先に図面を取り込んでください。'); return; }
  if (S.mode === 'draw') { setMode(null); return; }
  if (!D.visible) toggleVis();
  setMode('draw'); toast('図面に書き込めます。2本指で拡大・移動できます。', 3500);
};
$('#bDDone').onclick = () => { setMode(null); toast('図面の書込みを保存しました'); };
document.querySelectorAll('[data-dtool]').forEach(b => b.onclick = () => {
  D.tool = b.dataset.dtool; document.querySelectorAll('[data-dtool]').forEach(x => x.classList.toggle('on', x === b));
});
$('#dcolors').onclick = e => { const b = e.target.closest('[data-c]'); if (!b) return; D.color = b.dataset.c; document.querySelectorAll('#dcolors .col').forEach(x => x.classList.toggle('on', x === b)); };
$('#dwidth').onchange = e => { D.width = +e.target.value; };
$('#bDPen').onclick = e => { D.penOnly = !D.penOnly; e.currentTarget.classList.toggle('on', D.penOnly); toast(D.penOnly ? 'Apple Pencilで書込み、指で図面を移動します' : '指でも書き込めます（移動は2本指）', 3000); };
function toggleVis() { D.visible = !D.visible; $('#bDVis').textContent = D.visible ? '書込み非表示' : '書込み表示'; $('#bDVis').classList.toggle('on', !D.visible); renderOverlay(); }
$('#bDVis').onclick = toggleVis;
$('#bDUndo').onclick = async () => {
  const d = curDrawing(); if (!d) return; d.shapes = d.shapes || [];
  const h = D.hist.pop();
  if (!h) { if (!d.shapes.length) { toast('元に戻す書込みがありません'); return; } d.shapes.pop(); }
  else if (h.op === 'add') d.shapes.pop();
  else if (h.op === 'del') [...h.items].reverse().forEach(it => d.shapes.splice(it.idx, 0, it.shape));
  else if (h.op === 'clear') d.shapes = h.shapes;
  renderOverlay(); await saveDrawingShapes();
};
$('#bDClear').onclick = async () => {
  const d = curDrawing(); if (!d?.shapes?.length) { toast('書込みはありません'); return; }
  if (!await uiConfirm(`「${d.name}」の書込みをすべて消します。（直後なら「元に戻す」で戻せます）`, 'すべて消す', true)) return;
  D.hist.push({ op: 'clear', shapes: d.shapes }); d.shapes = []; renderOverlay(); await saveDrawingShapes();
};
async function saveDrawingShapes() {
  const d = curDrawing(); if (!d) return;
  d.updatedAt = Date.now();
  try { await dbPut('drawings', d); } catch (e) { markError('保存できません'); uiAlert('図面の書込みを保存できませんでした。\n' + (e.message || e)); }
}
function renderOverlay() {
  const d = curDrawing(), c = $('#drwCv');
  if (!d) { c.width = c.height = 0; return; }
  const k = Math.min(1, 3200 / Math.max(d.w, d.h)), W = Math.round(d.w * k), H = Math.round(d.h * k);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  c.style.width = d.w + 'px'; c.style.height = d.h + 'px';
  const x = c.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H);
  if (!D.visible) return;
  x.scale(k, k); drawShapes(x, D.cur && D.cur.t !== 'erase' ? [...(d.shapes || []), D.cur] : (d.shapes || []));
}
let ovRaf = false;
const renderOverlaySoon = () => { if (!ovRaf) { ovRaf = true; requestAnimationFrame(() => { ovRaf = false; renderOverlay(); }); } };
function drwPt(e) { const r = $('#stage').getBoundingClientRect(); return [(e.clientX - r.left - S.view.x) / S.view.s, (e.clientY - r.top - S.view.y) / S.view.s]; }
const dUnit = () => { const d = curDrawing(); return Math.max(d.w, d.h) / 1000; };
function drawStart(e) {
  const p = drwPt(e), u = dUnit(), lw = u * [0, 2, 3.5, 6][D.width], fs = u * [0, 16, 22, 32][D.width];
  if (D.tool === 'pen') D.cur = { t: 'pen', c: D.color, w: lw, pts: [p] };
  else if (D.tool === 'text') D.cur = { t: 'text', c: D.color, fs, p, text: '' };
  else if (D.tool === 'erase') { D.cur = { t: 'erase' }; D.erased = []; eraseAt(p); }
  else D.cur = { t: D.tool, c: D.color, w: lw, fs, a: p, b: p };
  renderOverlaySoon();
}
function drawMove(e) {
  const sh = D.cur; if (!sh) return;
  if (sh.t === 'pen') (e.getCoalescedEvents?.() || [e]).forEach(ev => sh.pts.push(drwPt(ev)));
  else if (sh.t === 'erase') eraseAt(drwPt(e));
  else if (sh.t === 'text') sh.p = drwPt(e);
  else sh.b = drwPt(e);
  renderOverlaySoon();
}
function drawCancel() {
  if (D.cur?.t === 'erase' && D.erased?.length) { D.hist.push({ op: 'del', items: D.erased }); saveDrawingShapes(); }
  D.cur = null; D.erased = null; renderOverlay();
}
async function drawEnd() {
  const d = curDrawing(), sh = D.cur; if (!d || !sh) return;
  d.shapes = d.shapes || [];
  if (sh.t === 'erase') {
    D.cur = null;
    if (D.erased.length) { D.hist.push({ op: 'del', items: D.erased }); await saveDrawingShapes(); } else toast('消したい書込みをなぞってください');
    D.erased = null; renderOverlay(); return;
  }
  if (sh.a) {
    const len = Math.hypot(sh.b[0] - sh.a[0], sh.b[1] - sh.a[1]);
    if (len < 12 / S.view.s) { D.cur = null; renderOverlay(); toast('線を引くように動かしてください'); return; }
  }
  if (sh.t === 'dim' || sh.t === 'text') {
    renderOverlay();
    const t = sh.t === 'dim' ? await uiPrompt('寸法を入力（空欄なら寸法線のみ）', '', '例：3,600') : await uiPrompt('書き込む文字', '', '例：外壁改修範囲');
    D.cur = null;
    if (t == null || (sh.t === 'text' && !t.trim())) { renderOverlay(); return; }
    sh.text = sh.t === 'dim' ? t.trim() : t;
  }
  D.cur = null;
  d.shapes.push(sh); D.hist.push({ op: 'add' });
  renderOverlay(); await saveDrawingShapes();
}
// 消しゴム：なぞった書込みを1つずつ消す
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  const t = L ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L, 0, 1) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
function hitShape(sh, p, tol) {
  if (sh.t === 'pen') {
    const q = sh.pts; if (q.length === 1) return Math.hypot(p[0] - q[0][0], p[1] - q[0][1]) < tol + sh.w;
    for (let i = 1; i < q.length; i++) if (segDist(p, q[i - 1], q[i]) < tol + sh.w / 2) return true;
    return false;
  }
  if (sh.t === 'arrow' || sh.t === 'dim') return segDist(p, sh.a, sh.b) < tol + sh.w / 2 + (sh.t === 'dim' && sh.text ? sh.fs : 0);
  if (sh.t === 'area') {
    const x1 = Math.min(sh.a[0], sh.b[0]) - tol, x2 = Math.max(sh.a[0], sh.b[0]) + tol, y1 = Math.min(sh.a[1], sh.b[1]) - tol, y2 = Math.max(sh.a[1], sh.b[1]) + tol;
    return p[0] >= x1 && p[0] <= x2 && p[1] >= y1 && p[1] <= y2;
  }
  if (sh.t === 'text') {
    const ls = String(sh.text).split('\n'), w = Math.max(...ls.map(l => l.length)) * sh.fs, h = ls.length * sh.fs * 1.2;
    return p[0] >= sh.p[0] - tol && p[0] <= sh.p[0] + w + tol && Math.abs(p[1] - sh.p[1]) <= h / 2 + tol;
  }
  return false;
}
function eraseAt(p) {
  const d = curDrawing(); if (!d?.shapes?.length) return;
  const tol = 16 / S.view.s;
  for (let i = d.shapes.length - 1; i >= 0; i--) if (hitShape(d.shapes[i], p, tol)) { D.erased.push({ shape: d.shapes[i], idx: i }); d.shapes.splice(i, 1); renderOverlaySoon(); return; }
}

/* ===== 記録一覧 ===== */
$('#filter').onchange = renderList;
function renderList() {
  const f = $('#filter').value, d = curDrawing();
  let recs = S.records;
  if (f === 'drw') recs = d ? recs.filter(r => r.drawingId === d.id) : recs.filter(r => !r.drawingId);
  else if (f === 'none') recs = recs.filter(r => !r.drawingId);
  recs = [...recs].sort((a, b) => a.no - b.no);
  $('#count').textContent = `記録 ${recs.length}件` + (recs.length !== S.records.length ? `（全${S.records.length}件）` : '');
  const drwName = id => S.drawings.find(x => x.id === id)?.name || '図面なし';
  $('#list').innerHTML = recs.length ? recs.map(r => {
    const ph = S.photos.get(r.photoId); const u = thumbUrl(ph);
    return `<div class="rec${r.id === S.selRecId ? ' sel' : ''}" data-id="${esc(r.id)}">
      <div class="th" style="${u ? `background-image:url('${u}')` : ''}">${u ? '' : '写真なし'}</div>
      <div class="tx"><div class="t1">No.${esc(r.no)} <span class="badge p${r.priority || 'N'}">${esc(r.priority || '未')}</span> ${esc(r.part || '')}</div>
      <div class="t2">${esc(r.condition || '')}${r.place ? '　' + esc(r.place) : ''}</div>
      <div class="t3">${f === 'all' ? esc(drwName(r.drawingId)) + '　' : ''}${esc(r.finding || '')}</div></div></div>`;
  }).join('') : `<div class="nolist">${d ? '記録がありません。<br>「＋ 撮影位置を指定」を押して、図面をタップしてください。' : '記録がありません。'}</div>`;
  const pl = [...new Set(S.records.map(r => r.place).filter(Boolean))];
  $('#placeList').innerHTML = pl.map(p => `<option value="${esc(p)}">`).join('');
}
$('#list').onclick = e => {
  const el = e.target.closest('.rec'); if (!el) return;
  const r = S.records.find(x => x.id === el.dataset.id); if (!r) return;
  if (r.drawingId && r.drawingId !== S.drwId && S.drawings.some(d => d.id === r.drawingId)) selectDrawing(r.drawingId);
  S.selRecId = r.id; renderPins(); openEditor(r, false);
};
$('#bNoDrw').onclick = () => openEditor(newRecord({ drawingId: null, x: null, y: null }), true);

function newRecord(pos) {
  const no = S.records.reduce((m, r) => Math.max(m, Number(r.no) || 0), 0) + 1;
  const d = S.drawings.find(x => x.id === pos.drawingId);
  return { id: uid(), projectId: S.proj.id, no, ...pos, dir: null, place: d ? d.name : '', part: '', condition: '未確認', priority: '', finding: '', proposal: '', date: today(), photoId: null, createdAt: Date.now(), updatedAt: Date.now() };
}

/* ===== 写真編集・調査記録 ===== */
const E = { rec: null, isNew: false, photo: null, img: null, shapes: [], origShapesJson: '[]', photoChanged: false, dirty: false, tool: 'pen', color: COLORS[0], width: 2, penOnly: false, fit: { s: 1, x: 0, y: 0 }, cur: null, ptr: null };
const cv = $('#cv'), cx = cv.getContext('2d');

// 入力欄の組み立て
$('#fDir').innerHTML = [7, 0, 1, 6, -1, 2, 5, 4, 3].map(i => i < 0 ? `<button class="c" data-v="">未指定</button>` : `<button data-v="${i}" title="${DIR_NAME[i]}">${DIR_ARROW[i]}</button>`).join('');
$('#fPart').innerHTML = PARTS.map(p => `<button class="chip" data-v="${esc(p)}">${esc(p)}</button>`).join('');
$('#fCond').innerHTML = CONDS.map(p => `<button class="chip" data-v="${esc(p)}">${esc(p)}</button>`).join('');
$('#fPrio').innerHTML = PRIOS.map(([v, l]) => `<button class="chip ${v}" data-v="${v}">${l}</button>`).join('');
$('#colors').innerHTML = COLORS.map((c, i) => `<button class="col${i ? '' : ' on'}" data-c="${c}" style="background:${c}" aria-label="色"></button>`).join('');
$('#colors').style.cssText = 'display:flex;gap:6px';
const chipVal = id => $(`#${id} .on`)?.dataset.v ?? '';
function setChip(id, v) { document.querySelectorAll(`#${id} [data-v]`).forEach(b => b.classList.toggle('on', b.dataset.v === String(v ?? ''))); }
['fDir', 'fPart', 'fCond', 'fPrio'].forEach(id => $('#' + id).addEventListener('click', e => {
  const b = e.target.closest('[data-v]'); if (!b) return;
  // 調査部位は再タップで解除できる
  if (id === 'fPart' && b.classList.contains('on')) { b.classList.remove('on'); } else setChip(id, b.dataset.v);
  E.dirty = true; updateEdTitle();
}));
$('#edForm').addEventListener('input', () => { E.dirty = true; updateEdTitle(); });

function updateEdTitle() {
  const no = $('#fNo').value;
  $('#edTitle').textContent = `No.${no}${E.isNew ? '（新規）' : ''}${E.dirty ? ' ・未保存' : ''}`;
}
async function openEditor(rec, isNew) {
  Object.assign(E, { rec: { ...rec }, isNew, photo: null, img: null, shapes: [], photoChanged: false, dirty: false, cur: null });
  const ph = rec.photoId ? S.photos.get(rec.photoId) : null;
  $('#fNo').value = rec.no; $('#fPlace').value = rec.place || ''; $('#fFind').value = rec.finding || ''; $('#fProp').value = rec.proposal || ''; $('#fDate').value = rec.date || '';
  setChip('fDir', rec.dir ?? ''); setChip('fPart', rec.part || ''); setChip('fCond', rec.condition || ''); setChip('fPrio', rec.priority || '');
  $('#bDel').classList.toggle('hidden', isNew);
  $('#bMove').textContent = rec.drawingId ? '図面上の位置を変更' : '図面に位置を登録';
  $('#editor').classList.remove('hidden');
  $('#edForm').scrollTop = 0;
  updateEdTitle(); sizeCanvas();
  if (ph) {
    E.photo = { ...ph };
    E.shapes = JSON.parse(JSON.stringify(ph.shapes || []));
    E.origShapesJson = JSON.stringify(E.shapes);
    try { E.img = await loadImg(ph.original || ph.annotated); } catch (e) { toast('写真を表示できません'); }
  } else E.origShapesJson = '[]';
  $('#noPhoto').classList.toggle('hidden', !!E.img);
  sizeCanvas();
}
function closeEditorNow() {
  if (E.img) URL.revokeObjectURL(E.img.src);
  E.img = null; E.photo = null; E.dirty = false;
  $('#editor').classList.add('hidden');
}
$('#bEdClose').onclick = async () => {
  const changed = E.dirty || JSON.stringify(E.shapes) !== E.origShapesJson || E.photoChanged;
  if (changed) {
    const v = await dialog({ title: '保存されていない変更があります', buttons: [{ label: '戻る', value: null }, { label: '保存せず閉じる', cls: 'red', value: 'discard' }, { label: '保存して閉じる', cls: 'green', value: 'save' }] });
    if (!v) return;
    if (v === 'save') { if (!await saveEditor()) return; }
  }
  closeEditorNow();
};
$('#bEdSave').onclick = async () => { if (await saveEditor()) closeEditorNow(); };

// 写真撮影・選択
$('#bShoot').onclick = $('#bShoot2').onclick = () => $('#inCam').click();
$('#bPick').onclick = $('#bPick2').onclick = () => $('#inPhoto').click();
$('#inCam').onchange = $('#inPhoto').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  if (E.img && E.shapes.length && !await uiConfirm('写真を差し替えると、書き込みは消えます。よろしいですか？', '差し替える')) return;
  try {
    const im = await loadImg(f);
    if (E.img) URL.revokeObjectURL(E.img.src);
    E.img = im; E.shapes = [];
    E.photo = { id: E.photo?.id || uid(), original: f, originalName: f.name || 'photo.jpg', originalType: f.type || 'image/jpeg', createdAt: E.photo?.createdAt || Date.now() };
    E.photoChanged = true; E.dirty = true; updateEdTitle();
    $('#noPhoto').classList.add('hidden'); sizeCanvas();
    // 写真はすぐ端末に保存（入力途中で画面が閉じても写真を失わないように）
    await saveEditor({ silent: true });
  } catch (err) { uiAlert('写真を読み込めませんでした。\n' + (err.message || err)); }
};
$('#bOrig').onclick = () => {
  if (!E.photo?.original) { toast('写真がありません'); return; }
  const ext = (E.photo.originalName || '').match(/\.[^.]+$/)?.[0] || '.jpg';
  shareOrDownload(E.photo.original, `${fileSafe(S.proj.name)}_No${$('#fNo').value}_原本${ext}`);
};
$('#bDel').onclick = async () => {
  const r = S.records.find(x => x.id === E.rec.id); if (!r) return;
  if (!await uiConfirm(`No.${r.no} の記録と写真を削除します。元に戻せません。`, '削除する', true, '記録の削除')) return;
  const ops = [{ store: 'records', del: r.id }]; if (r.photoId) ops.push({ store: 'photos', del: r.photoId });
  await dbWrite(ops);
  S.records = S.records.filter(x => x.id !== r.id); if (r.photoId) S.photos.delete(r.photoId);
  closeEditorNow(); renderPins(); renderList(); toast('削除しました');
};
$('#bMove').onclick = async () => {
  if (!S.drawings.length) { uiAlert('図面がありません。先に図面を取り込んでください。'); return; }
  if (!await saveEditor({ silent: true })) return;
  const id = E.rec.id; closeEditorNow();
  if (!curDrawing()) selectDrawing(S.drawings[0].id);
  setMode('move', id);
};

// 記録の保存
let saving = false;
async function saveEditor({ silent = false } = {}) {
  if (saving) return false; saving = true;
  try {
    const r = E.rec;
    const no = parseInt($('#fNo').value, 10);
    if (!(no > 0)) { if (!silent) uiAlert('撮影番号を正しく入力してください。'); return false; }
    if (!silent && no !== r.no && S.records.some(x => x.id !== r.id && x.no === no)) {
      if (!await uiConfirm(`No.${no} は他の記録で使われています。このまま保存しますか？`, '保存する')) return false;
    }
    Object.assign(r, {
      no, place: $('#fPlace').value.trim(), dir: chipVal('fDir') === '' ? null : Number(chipVal('fDir')),
      part: chipVal('fPart'), condition: chipVal('fCond'), priority: chipVal('fPrio'),
      finding: $('#fFind').value, proposal: $('#fProp').value, date: $('#fDate').value, updatedAt: Date.now(),
    });
    const ops = [];
    const shapesChanged = JSON.stringify(E.shapes) !== E.origShapesJson;
    if (E.photo && E.img && (E.photoChanged || shapesChanged || !E.photo.annotated)) {
      const { annotated, thumb } = await renderAnnotated();
      Object.assign(E.photo, { projectId: S.proj.id, recordId: r.id, annotated, thumb, shapes: JSON.parse(JSON.stringify(E.shapes)), w: E.img.naturalWidth, h: E.img.naturalHeight, updatedAt: Date.now() });
      ops.push({ store: 'photos', put: E.photo });
      r.photoId = E.photo.id;
    }
    ops.push({ store: 'records', put: r });
    await dbWrite(ops);
    // 画面の状態を更新
    const i = S.records.findIndex(x => x.id === r.id);
    const copy = { ...r }; i >= 0 ? S.records[i] = copy : S.records.push(copy);
    if (ops.length > 1) S.photos.set(E.photo.id, { ...E.photo });
    E.isNew = false; E.photoChanged = false; E.dirty = false; E.origShapesJson = JSON.stringify(E.shapes);
    $('#bDel').classList.remove('hidden');
    S.selRecId = r.id; touchProject(); renderPins(); renderList(); updateEdTitle();
    toast(silent ? '自動保存しました' : `No.${r.no} を保存しました`);
    return true;
  } catch (err) {
    console.error(err); markError('保存できません');
    uiAlert('保存できませんでした。端末の空き容量が不足している可能性があります。\n' + (err.message || err), '保存エラー');
    return false;
  } finally { saving = false; }
}
// アプリが裏に回った・閉じられる時は自動保存
document.addEventListener('visibilitychange', () => { if (document.hidden && !$('#editor').classList.contains('hidden') && E.dirty) saveEditor({ silent: true }); });

async function renderAnnotated() {
  const im = E.img, w = im.naturalWidth, h = im.naturalHeight;
  const k = Math.min(1, 2400 / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
  const x = c.getContext('2d'); x.drawImage(im, 0, 0, c.width, c.height); x.scale(k, k); drawShapes(x, E.shapes);
  const annotated = await toBlob(c, 'image/jpeg', 0.88);
  const t = document.createElement('canvas'); const tk = 320 / Math.max(c.width, c.height);
  t.width = Math.round(c.width * tk); t.height = Math.round(c.height * tk);
  t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
  const thumb = await toBlob(t, 'image/jpeg', 0.8);
  c.width = c.height = 0;
  return { annotated, thumb };
}

// 書き込みツール
document.querySelectorAll('[data-tool]').forEach(b => b.onclick = () => {
  E.tool = b.dataset.tool; document.querySelectorAll('[data-tool]').forEach(x => x.classList.toggle('on', x === b));
});
$('#colors').onclick = e => { const b = e.target.closest('[data-c]'); if (!b) return; E.color = b.dataset.c; document.querySelectorAll('.col').forEach(x => x.classList.toggle('on', x === b)); };
$('#width').onchange = e => { E.width = +e.target.value; };
$('#bUndo').onclick = () => { if (E.shapes.pop()) { E.dirty = true; updateEdTitle(); redraw(); } };
$('#bPenOnly').onclick = e => { E.penOnly = !E.penOnly; e.currentTarget.classList.toggle('on', E.penOnly); toast(E.penOnly ? 'Apple Pencilのみで書き込みます（指では書きません）' : '指でも書き込めます'); };

function sizeCanvas() {
  const r = $('#cvWrap').getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  cv.width = Math.max(1, Math.round(r.width * dpr)); cv.height = Math.max(1, Math.round(r.height * dpr));
  redraw();
}
function redraw() {
  const dpr = window.devicePixelRatio || 1, W = cv.width / dpr, H = cv.height / dpr;
  cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.fillStyle = '#2b2f36'; cx.fillRect(0, 0, W, H);
  if (!E.img) return;
  const iw = E.img.naturalWidth, ih = E.img.naturalHeight, s = Math.min(W / iw, H / ih);
  E.fit = { s, x: (W - iw * s) / 2, y: (H - ih * s) / 2 };
  cx.drawImage(E.img, E.fit.x, E.fit.y, iw * s, ih * s);
  cx.save(); cx.translate(E.fit.x, E.fit.y); cx.scale(s, s);
  drawShapes(cx, E.cur ? [...E.shapes, E.cur] : E.shapes);
  cx.restore();
}
const unit = () => Math.max(E.img.naturalWidth, E.img.naturalHeight) / 1000;
const lineW = () => unit() * [0, 2.5, 4.5, 8][E.width];
const fontPx = () => unit() * [0, 26, 38, 54][E.width];
function toImg(e) { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left - E.fit.x) / E.fit.s, (e.clientY - r.top - E.fit.y) / E.fit.s]; }

function arrowHead(c, x1, y1, x2, y2, size) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  c.beginPath(); c.moveTo(x2, y2);
  c.lineTo(x2 - size * Math.cos(a - 0.45), y2 - size * Math.sin(a - 0.45));
  c.lineTo(x2 - size * Math.cos(a + 0.45), y2 - size * Math.sin(a + 0.45));
  c.closePath(); c.fill();
}
function haloText(c, text, x, y, fs, color) {
  c.font = `bold ${fs}px -apple-system,"Hiragino Sans","Noto Sans JP",sans-serif`;
  c.textBaseline = 'middle'; c.lineJoin = 'round';
  const lines = String(text).split('\n');
  lines.forEach((ln, i) => {
    const yy = y + (i - (lines.length - 1) / 2) * fs * 1.2;
    c.strokeStyle = color === '#ffffff' || color === '#ffeb3b' ? 'rgba(0,0,0,.85)' : '#fff';
    c.lineWidth = fs / 5; c.strokeText(ln, x, yy); c.fillStyle = color; c.fillText(ln, x, yy);
  });
}
function drawShapes(c, shapes) {
  c.lineCap = 'round'; c.lineJoin = 'round';
  for (const sh of shapes) {
    c.strokeStyle = c.fillStyle = sh.c; c.lineWidth = sh.w;
    if (sh.t === 'pen') {
      const p = sh.pts; if (!p.length) continue;
      c.beginPath(); c.moveTo(p[0][0], p[0][1]);
      if (p.length === 1) c.lineTo(p[0][0] + 0.1, p[0][1]);
      for (let i = 1; i < p.length - 1; i++) { const mx = (p[i][0] + p[i + 1][0]) / 2, my = (p[i][1] + p[i + 1][1]) / 2; c.quadraticCurveTo(p[i][0], p[i][1], mx, my); }
      if (p.length > 1) c.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
      c.stroke();
    } else if (sh.t === 'arrow') {
      const [x1, y1] = sh.a, [x2, y2] = sh.b, hs = sh.w * 4.5 + 6;
      const a = Math.atan2(y2 - y1, x2 - x1);
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2 - Math.cos(a) * hs * 0.6, y2 - Math.sin(a) * hs * 0.6); c.stroke();
      arrowHead(c, x1, y1, x2, y2, hs);
    } else if (sh.t === 'dim') {
      const [x1, y1] = sh.a, [x2, y2] = sh.b, hs = sh.w * 3.5 + 6;
      const a = Math.atan2(y2 - y1, x2 - x1), nx = -Math.sin(a), ny = Math.cos(a), tk = sh.w * 4 + 8;
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2);
      c.moveTo(x1 + nx * tk, y1 + ny * tk); c.lineTo(x1 - nx * tk, y1 - ny * tk);
      c.moveTo(x2 + nx * tk, y2 + ny * tk); c.lineTo(x2 - nx * tk, y2 - ny * tk); c.stroke();
      arrowHead(c, x2, y2, x1, y1, hs); arrowHead(c, x1, y1, x2, y2, hs);
      if (sh.text) {
        let ang = a; if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
        const off = sh.fs * 0.75 + sh.w;
        // 文字は線の上側（画面の上方向）に置く
        const sx = -Math.sin(ang), sy = Math.cos(ang);
        c.save(); c.translate((x1 + x2) / 2 - sx * off, (y1 + y2) / 2 - sy * off); c.rotate(ang);
        c.textAlign = 'center'; haloText(c, sh.text, 0, 0, sh.fs, sh.c); c.restore();
      }
    } else if (sh.t === 'text') {
      c.textAlign = 'left'; haloText(c, sh.text, sh.p[0], sh.p[1], sh.fs, sh.c);
    } else if (sh.t === 'area') {
      const x = Math.min(sh.a[0], sh.b[0]), y = Math.min(sh.a[1], sh.b[1]), w = Math.abs(sh.b[0] - sh.a[0]), h = Math.abs(sh.b[1] - sh.a[1]);
      c.save(); c.globalAlpha = 0.3; c.fillRect(x, y, w, h); c.globalAlpha = 0.9; c.lineJoin = 'miter'; c.strokeRect(x, y, w, h); c.restore();
    }
  }
}
cv.addEventListener('pointerdown', e => {
  if (!E.img || E.ptr != null) return;
  if (E.penOnly && e.pointerType === 'touch') return;
  e.preventDefault(); cv.setPointerCapture(e.pointerId); E.ptr = e.pointerId;
  const p = toImg(e);
  if (E.tool === 'pen') E.cur = { t: 'pen', c: E.color, w: lineW(), pts: [p] };
  else if (E.tool === 'arrow' || E.tool === 'dim') E.cur = { t: E.tool, c: E.color, w: lineW(), fs: fontPx(), a: p, b: p };
  else E.cur = { t: 'text', c: E.color, fs: fontPx(), p, text: '' };
  redraw();
});
let rafQ = false;
cv.addEventListener('pointermove', e => {
  if (e.pointerId !== E.ptr || !E.cur) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  if (E.cur.t === 'pen') (evs.length ? evs : [e]).forEach(ev => E.cur.pts.push(toImg(ev)));
  else if (E.cur.t !== 'text') E.cur.b = toImg(e);
  else E.cur.p = toImg(e);
  if (!rafQ) { rafQ = true; requestAnimationFrame(() => { rafQ = false; redraw(); }); }
});
const cvUp = async e => {
  if (e.pointerId !== E.ptr) return;
  E.ptr = null; const sh = E.cur; E.cur = null; if (!sh) return;
  const len = sh.a ? Math.hypot(sh.b[0] - sh.a[0], sh.b[1] - sh.a[1]) : 0;
  if ((sh.t === 'arrow' || sh.t === 'dim') && len < unit() * 15) { redraw(); toast('線を引くように指を動かしてください'); return; }
  if (sh.t === 'dim') {
    E.cur = sh; redraw(); // 入力中も線を表示
    const t = await uiPrompt('寸法を入力（空欄なら寸法線のみ）', '', '例：1,200', 'text');
    E.cur = null;
    if (t == null) { redraw(); return; }
    sh.text = t.trim();
  }
  if (sh.t === 'text') {
    const t = await uiPrompt('書き込む文字', '', '例：ひび割れ W=0.3mm');
    if (!t || !t.trim()) { redraw(); return; }
    sh.text = t;
  }
  E.shapes.push(sh); E.dirty = true; updateEdTitle(); redraw();
};
cv.addEventListener('pointerup', cvUp);
cv.addEventListener('pointercancel', e => { if (e.pointerId === E.ptr) { E.ptr = null; E.cur = null; redraw(); } });

/* ===== 共有・ダウンロード ===== */
async function shareOrDownload(blob, name) {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name;
  document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 10000);
  return true;
}

/* ===== 台帳・印刷 ===== */
let repUrls = [];
$('#bReport').onclick = async () => {
  if (!$('#editor').classList.contains('hidden') && E.dirty) { if (!await saveEditor()) return; closeEditorNow(); }
  $('#report').classList.remove('hidden'); buildReport();
};
$('#bRepClose').onclick = () => { $('#report').classList.add('hidden'); $('#repScroll').innerHTML = ''; repUrls.forEach(u => URL.revokeObjectURL(u)); repUrls = []; };
['rMap', 'rLedger', 'rScope', 'rPer'].forEach(id => $('#' + id).onchange = buildReport);
$('#bPrint').onclick = async () => {
  const imgs = [...document.querySelectorAll('#repScroll img')];
  await Promise.all(imgs.map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  try { window.print(); } catch { uiAlert('この画面では印刷機能が使えません。'); }
};
async function mapImage(d, recs) {
  const im = await loadImg(d.image);
  const k = Math.min(1, 2400 / Math.max(d.w, d.h));
  const c = document.createElement('canvas'); c.width = Math.round(d.w * k); c.height = Math.round(d.h * k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
  URL.revokeObjectURL(im.src);
  if (d.shapes?.length) { x.save(); x.scale(k, k); drawShapes(x, d.shapes); x.restore(); }
  const R =Math.max(c.width, c.height) / 70;
  for (const r of recs) {
    const px = r.x * c.width, py = r.y * c.height, col = PCOL[r.priority || ''];
    if (r.dir != null && r.dir !== '') {
      x.save(); x.translate(px, py); x.rotate(Number(r.dir) * Math.PI / 4);
      x.beginPath(); x.moveTo(0, 0); x.lineTo(-R * 0.9, -R * 2.0); x.quadraticCurveTo(0, -R * 2.4, R * 0.9, -R * 2.0); x.closePath();
      x.globalAlpha = 0.5; x.fillStyle = col; x.fill(); x.globalAlpha = 1; x.strokeStyle = col; x.lineWidth = R / 8; x.stroke(); x.restore();
    }
    x.beginPath(); x.arc(px, py, R, 0, Math.PI * 2); x.fillStyle = col; x.fill(); x.lineWidth = R / 6; x.strokeStyle = '#fff'; x.stroke();
    x.fillStyle = '#fff'; x.font = `bold ${String(r.no).length > 2 ? R * 0.8 : R * 1.05}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(String(r.no), px, py + R * 0.05);
  }
  const b = await toBlob(c, 'image/jpeg', 0.9); c.width = c.height = 0;
  const u = URL.createObjectURL(b); repUrls.push(u); return u;
}
let repToken = 0;
async function buildReport() {
  const token = ++repToken;
  const box = $('#repScroll'); box.innerHTML = '<p style="color:#fff;text-align:center">台帳を作成中…</p>';
  repUrls.forEach(u => URL.revokeObjectURL(u)); repUrls = [];
  const scope = $('#rScope').value, per = +$('#rPer').value, d0 = curDrawing();
  let recs = [...S.records];
  if (scope === 'drw') recs = recs.filter(r => d0 ? r.drawingId === d0.id : !r.drawingId);
  recs.sort((a, b) => a.no - b.no);
  const pname = esc(S.proj.name);
  const pages = [];
  if ($('#rMap').checked) {
    const drs = S.drawings.filter(d => (scope === 'all' || d.id === d0?.id) && (recs.some(r => r.drawingId === d.id) || d.shapes?.length));
    for (const d of drs) {
      const u = await mapImage(d, recs.filter(r => r.drawingId === d.id && r.x != null));
      if (token !== repToken) return;
      pages.push(`<div class="ph"><b>撮影位置図　${esc(d.name)}</b><span>${pname}</span></div><div class="mapimg"><img src="${u}" alt=""></div>
        <div class="leg">○内の数字：撮影番号　扇形：撮影方向　色：改修優先度（<span style="color:${PCOL.A}">●</span>A 緊急対応　<span style="color:${PCOL.B}">●</span>B 早期改修　<span style="color:${PCOL.C}">●</span>C 計画改修　<span style="color:${PCOL.D}">●</span>D 継続使用可能　<span style="color:${PCOL['']}">●</span>未判定）</div>`);
    }
  }
  if ($('#rLedger').checked) {
    const drwName = id => S.drawings.find(x => x.id === id)?.name || '図面なし';
    for (let i = 0; i < recs.length; i += per) {
      const slots = recs.slice(i, i + per).map(r => {
        const ph = S.photos.get(r.photoId); let u = '';
        const b = ph?.annotated || ph?.original; if (b) { u = URL.createObjectURL(b); repUrls.push(u); }
        const row = (k, v) => `<tr><th>${k}</th><td>${esc(v).replace(/\n/g, '<br>')}</td></tr>`;
        return `<div class="slot"><div class="im">${u ? `<img src="${u}" alt="">` : '<span style="color:#999">写真なし</span>'}</div><table>
          ${row('撮影番号', 'No.' + r.no)}${row('撮影場所', r.place || '')}${row('図面', r.drawingId ? drwName(r.drawingId) : '図面なし')}
          ${row('撮影方向', r.dir != null && r.dir !== '' ? DIR_ARROW[r.dir] + ' ' + DIR_NAME[r.dir] + '向き' : '')}${row('調査部位', r.part || '')}${row('現況', r.condition || '')}
          ${row('改修優先度', PRIO_LABEL[r.priority || ''])}${row('所見', r.finding || '')}${row('改修案', r.proposal || '')}${row('調査日', fmtDate(r.date))}</table></div>`;
      });
      while (slots.length < per) slots.push('<div class="slot empty"></div>');
      pages.push(`<div class="ph"><b>写真台帳</b><span>${pname}</span></div>${slots.join('')}`);
    }
  }
  if (token !== repToken) return;
  box.innerHTML = pages.length ? pages.map((p, i) => `<div class="page">${p}<div class="pf">${i + 1} / ${pages.length}</div></div>`).join('')
    : '<p style="color:#fff;text-align:center">出力する記録がありません。</p>';
}

/* ===== Dropbox・バックアップ ===== */
const blobToDataURL = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
function dataURLToBlob(u) {
  if (typeof u !== 'string' || !u.startsWith('data:')) return null;
  const i = u.indexOf(','); const meta = u.slice(5, i); const type = meta.split(';')[0] || 'application/octet-stream';
  if (!/;base64/.test(meta)) return new Blob([decodeURIComponent(u.slice(i + 1))], { type });
  const bin = atob(u.slice(i + 1)); const arr = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
  return new Blob([arr], { type });
}
// 形式：1行目＝物件情報、2行目以降＝図面・記録・写真を1行に1件（JSON）。大量の写真でもメモリを使い過ぎないため。
async function buildBackup(progress) {
  const p = S.proj;
  const drs = await dbByProj('drawings', p.id), recs = await dbByProj('records', p.id), phs = await dbByProj('photos', p.id);
  let blob = new Blob([JSON.stringify({ app: '現調ノート', format: 'gencho-backup', version: 2, appVersion: APP_VERSION, exportedAt: new Date().toISOString(), project: p, counts: { drawings: drs.length, records: recs.length, photos: phs.length } }) + '\n'], { type: 'text/plain' });
  const total = drs.length + phs.length; let n = 0;
  for (const d of drs) { const o = { ...d, image: await blobToDataURL(d.image) }; blob = new Blob([blob, JSON.stringify({ kind: 'drawing', data: o }) + '\n'], { type: 'text/plain' }); progress(++n, total); }
  for (const r of recs) blob = new Blob([blob, JSON.stringify({ kind: 'record', data: r }) + '\n'], { type: 'text/plain' });
  for (const ph of phs) {
    const o = { ...ph };
    for (const k of ['original', 'annotated', 'thumb']) o[k] = ph[k] ? await blobToDataURL(ph[k]) : null;
    blob = new Blob([blob, JSON.stringify({ kind: 'photo', data: o }) + '\n'], { type: 'text/plain' }); progress(++n, total);
  }
  return new Blob([blob, JSON.stringify({ kind: 'end' }) + '\n'], { type: 'text/plain' });
}
async function* readLines(file) {
  const CH = 4 * 1024 * 1024; let rest = '', pos = 0; const dec = new TextDecoder();
  while (pos < file.size) {
    const buf = await file.slice(pos, pos + CH).arrayBuffer(); pos += CH;
    rest += dec.decode(buf, { stream: pos < file.size });
    let i; while ((i = rest.indexOf('\n')) >= 0) { const ln = rest.slice(0, i); rest = rest.slice(i + 1); if (ln.trim()) yield ln; }
  }
  rest += dec.decode(); if (rest.trim()) yield rest;
}
async function restoreBackup(file, progress) {
  const it = readLines(file); const first = (await it.next()).value;
  let head; try { head = JSON.parse(first); } catch { head = null; }
  // 1つのJSONにまとめた形式にも対応（project, drawings, records, photos を持つもの）
  let items = null;
  if (!head?.project && file.size < 300e6) {
    try { const all = JSON.parse(await file.text()); if (all?.project) { head = all; items = [...(all.drawings || []).map(d => ({ kind: 'drawing', data: d })), ...(all.records || []).map(d => ({ kind: 'record', data: d })), ...(all.photos || []).map(d => ({ kind: 'photo', data: d }))]; } } catch {}
  }
  if (!head?.project) throw new Error('現調ノートのバックアップファイルとして読み取れませんでした。');
  const np = { ...head.project, id: uid(), name: `${head.project.name || '物件'}（復元 ${today()}）`, createdAt: Date.now(), updatedAt: Date.now() };
  await dbPut('projects', np);
  const dMap = new Map(), pMap = new Map(), recQ = [];
  const counts = { drawings: 0, records: 0, photos: 0 }; let ended = false, n = 0;
  const total = (head.counts?.drawings || 0) + (head.counts?.photos || 0) + (head.counts?.records || 0);
  const handle = async ({ kind, data }) => {
    if (kind === 'end') { ended = true; return; }
    if (kind === 'drawing') {
      const id = uid(); dMap.set(data.id, id);
      await dbPut('drawings', { ...data, id, projectId: np.id, image: dataURLToBlob(data.image) }); counts.drawings++;
    } else if (kind === 'photo') {
      const id = uid(); pMap.set(data.id, id);
      await dbPut('photos', { ...data, id, projectId: np.id, original: dataURLToBlob(data.original), annotated: dataURLToBlob(data.annotated), thumb: dataURLToBlob(data.thumb) }); counts.photos++;
    } else if (kind === 'record') recQ.push(data);
    progress(++n, total);
  };
  if (items) { for (const x of items) await handle(x); ended = true; }
  else for await (const ln of it) await handle(JSON.parse(ln));
  for (const r of recQ) {
    await dbPut('records', { ...r, id: uid(), projectId: np.id, drawingId: r.drawingId ? dMap.get(r.drawingId) || null : null, photoId: r.photoId ? pMap.get(r.photoId) || null : null });
    counts.records++;
  }
  S.projects.push(np);
  return { project: np, counts, complete: ended };
}
$('#bDropbox').onclick = async () => {
  if (!$('#editor').classList.contains('hidden') && E.dirty) await saveEditor({ silent: true });
  const body = document.createElement('div');
  body.innerHTML = `
  <div class="sec"><h3>① Dropboxへバックアップ保存</h3>
    <p class="small">表示中の物件「${esc(S.proj.name)}」の図面・写真原本・書き込み・調査記録を1つのファイル（.gencho.txt）にまとめます。<br>
    作成後に「共有メニューを開く」→「"ファイル"に保存」→ Dropbox のフォルダを選んで保存してください。</p>
    <button class="btn blue" data-a="make">バックアップファイルを作成</button>
    <div data-a="status" class="small"></div>
    <div data-a="after" class="hidden"><button class="btn blue big" data-a="share">共有メニューを開く（Dropbox・ファイルに保存）</button><button class="btn" data-a="dl">ダウンロード</button></div></div>
  <div class="sec"><h3>② バックアップから復元</h3>
    <p class="small">Dropbox・ファイルアプリに保存した .gencho.txt を選びます。今ある物件は上書きせず、別の物件として追加します。</p>
    <button class="btn" data-a="restore">ファイルを選んで復元</button><div data-a="rstatus" class="small"></div></div>
  <div class="sec"><h3>③ この端末の保存状況</h3><div data-a="storage" class="small">確認中…</div>
    <button class="btn" data-a="persist">データを消えにくくする設定を申請</button></div>`;
  const q = a => body.querySelector(`[data-a="${a}"]`);
  let made = null, madeName = '';
  q('make').onclick = async () => {
    q('make').disabled = true; q('after').classList.add('hidden');
    try {
      made = await buildBackup((n, t) => q('status').textContent = `作成中… ${n}/${t}`);
      const dt = new Date(); madeName = `${fileSafe(S.proj.name)}_${dt.getFullYear()}${pad(dt.getMonth() + 1)}${pad(dt.getDate())}_${pad(dt.getHours())}${pad(dt.getMinutes())}.gencho.txt`;
      q('status').textContent = `作成しました：${madeName}（${fmtBytes(made.size)}）`;
      q('after').classList.remove('hidden');
      setMeta('lastBackup:' + S.proj.id, Date.now());
    } catch (e) { q('status').textContent = '作成できませんでした：' + (e.message || e); }
    q('make').disabled = false;
  };
  q('share').onclick = () => made && shareOrDownload(made, madeName);
  q('dl').onclick = () => { if (!made) return; const a = document.createElement('a'); a.href = URL.createObjectURL(made); a.download = madeName; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 10000); };
  q('restore').onclick = () => {
    const inp = $('#inRestore');
    inp.onchange = async () => {
      const f = inp.files[0]; inp.value = ''; if (!f) return;
      q('rstatus').textContent = '復元中…';
      try {
        const res = await restoreBackup(f, (n, t) => q('rstatus').textContent = `復元中… ${n}${t ? '/' + t : ''}`);
        q('rstatus').textContent = `復元しました：図面${res.counts.drawings}枚・記録${res.counts.records}件・写真${res.counts.photos}枚` + (res.complete ? '' : '（ファイルの終わりが見つかりません。途中までの可能性があります）');
        await loadProject(res.project.id); toast('別物件として復元しました');
      } catch (e) { console.error(e); q('rstatus').textContent = '復元できませんでした：' + (e.message || e); }
    };
    inp.click();
  };
  q('persist').onclick = async () => {
    let ok = false; try { ok = await navigator.storage?.persist?.(); } catch {}
    toast(ok ? '消えにくい保存に設定されました' : 'ブラウザが設定を許可しませんでした（ホーム画面に追加すると許可されやすくなります）', 4000);
    showStorage();
  };
  const showStorage = async () => {
    try {
      const est = await navigator.storage?.estimate?.(); const per = await navigator.storage?.persisted?.();
      const last = await getMeta('lastBackup:' + S.proj.id);
      q('storage').innerHTML = `${est ? `使用量 約${fmtBytes(est.usage || 0)}（上限の目安 約${fmtBytes(est.quota || 0)}）<br>` : ''}保存の種類：${per ? '消えにくい保存' : '通常（長期間使わないとブラウザに消される可能性があります）'}<br>この物件：図面${S.drawings.length}枚・記録${S.records.length}件・写真${S.photos.size}枚<br>前回のバックアップ作成：${last ? new Date(last).toLocaleString('ja-JP') : 'まだありません'}`;
    } catch { q('storage').textContent = '確認できませんでした'; }
  };
  showStorage();
  await dialog({ title: 'Dropbox保存・バックアップ', body, wide: true, buttons: [{ label: '閉じる', value: null }] });
};

/* ===== 画面のずれ防止 ===== */
// iPadで文字入力の後などに画面全体が上にずれたままになるのを戻す
const unshift = () => { if (window.scrollY || document.documentElement.scrollTop || document.body.scrollTop) { window.scrollTo(0, 0); document.documentElement.scrollTop = 0; document.body.scrollTop = 0; } };
document.addEventListener('focusout', () => setTimeout(unshift, 100));
window.addEventListener('scroll', () => { if (!document.activeElement || !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) unshift(); });
window.visualViewport?.addEventListener('resize', () => setTimeout(unshift, 100));

/* ===== 起動 ===== */
(async () => {
  try {
    if (!window.indexedDB) throw new Error('このブラウザではデータを保存できません。');
    await ensureDB();
  } catch (e) {
    markError('保存できません');
    uiAlert('データ保存の準備ができませんでした。プライベートブラウズを使っている場合は通常の画面で開いてください。\n' + (e.message || e), '起動エラー');
    return;
  }
  try {
    S.projects = await dbAll('projects');
    if (!S.projects.length) await createProject('はじめての物件');
    const last = await getMeta('lastProjectId');
    await loadProject(S.projects.some(p => p.id === last) ? last : S.projects[0].id);
    $('#saveState').textContent = '端末内に保存されています';
  } catch (e) { console.error(e); uiAlert('データの読み込みに失敗しました。\n' + (e.message || e), '起動エラー'); }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
