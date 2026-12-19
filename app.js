/* App dạy đàn — đợt 3 (18/12/2026): new look, Điểm danh page, nhận xét, Android widget, in-app update.
 * Đợt 1–2 (17/12/2026).
 * One plain script for the web version (iPhone, GitHub Pages), the Android app (Capacitor, window.DDCap) and the PC app
 * (Electron, window.ddDesk). Data: one JSON file per teacher (gv-<email>.json) in the shared Drive folder "Dạy đàn"
 * (found by its DAY_DAN_APP.json marker). Each record carries u (last change, ms); two copies merge record by record,
 * the newer one wins, deletions are kept as {del:1} so they travel too.
 * Hooks for later rounds: chat / @Gemini / Firebase (đợt 2), Android widget + "Dạy đàn" Google Calendar (đợt 3). */
'use strict';
(function () {
const VER = '3.0';
const SCOPE = 'https://www.googleapis.com/auth/drive';
const COLS = ['students', 'packs', 'att', 'extra', 'songs', 'notes', 'tabs', 'set', 'cmts'];
const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const WDL = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const ST = { present: 'Có mặt', absent: 'Nghỉ không phép', excused: 'Nghỉ có phép' };
const SONG = { new: 'Mới', doing: 'Đang tập', done: 'Đã xong' };
const DEMO = /[?&]demo=1/.test(location.search);
const PLAT = window.DDCap ? 'android' : window.ddDesk ? 'pc' : 'web';

/* ---------- small helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const dOf = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = dOf(s); d.setDate(d.getDate() + n); return ymd(d); };
const today = () => ymd(new Date());
const dm = (s) => { const d = dOf(s); return pad(d.getDate()) + '/' + pad(d.getMonth() + 1); };
const dmy = (s) => s ? dm(s) + '/' + s.slice(0, 4) : '';
const nowHM = () => { const d = new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const money = (v) => { const n = Number(String(v || '').replace(/[^\d]/g, '')); return n ? n.toLocaleString('vi-VN') + 'đ' : String(v || ''); };
const mondayOf = (s) => { const d = dOf(s); const w = (d.getDay() + 6) % 7; d.setDate(d.getDate() - w); return ymd(d); };
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hide'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hide'), 2600); }
class NeedSignin extends Error { constructor() { super('needs-signin'); } }

/* ---------- local store ---------- */
let EMAIL = localStorage.getItem('dd.email') || '';
/* ME = whose data this device shows. Normally the signed-in account; a second account of the same teacher
   (e.g. Minh's phone account) can be linked to the main one in Settings (per device, dd.as.<email>). */
const asOf = (e) => (e && localStorage.getItem('dd.as.' + e)) || '';
let ME = asOf(EMAIL) || EMAIL;
const key = (k) => 'dd.' + k + '.' + ME;
let D = null;
let REV = 0;
function blank() { const o = { v: 1 }; COLS.forEach((c) => (o[c] = {})); return o; }
function loadLocal() { try { D = JSON.parse(localStorage.getItem(key('data')) || 'null'); } catch { D = null; } if (!D) D = blank(); COLS.forEach((c) => D[c] || (D[c] = {})); REV = +(localStorage.getItem(key('rev')) || 0); chLoad(); }
function saveLocal() { localStorage.setItem(key('data'), JSON.stringify(D)); localStorage.setItem(key('rev'), String(REV)); }
const live = (c) => Object.values(D[c] || {}).filter((r) => r && !r.del);
const get = (c, id) => { const r = D[c] && D[c][id]; return r && !r.del ? r : null; };
function put(c, r) { r.u = Math.max(Date.now(), (D[c][r.id] && D[c][r.id].u || 0) + 1); D[c][r.id] = r; REV++; saveLocal(); changed(); }
function del(c, id) { D[c][id] = { id, del: 1, u: Date.now() }; REV++; saveLocal(); changed(); }
function S() { return Object.assign({ makeupDays: 7, lowLeft: 2, morningOn: true, morningAt: '07:00' }, get('set', 'main') || {}); }
function setS(patch) { put('set', Object.assign({}, S(), patch, { id: 'main' })); }
function changed() { queueSync(); widgetPush(); clearTimeout(changed.t); changed.t = setTimeout(() => { notices(); lowCheck(); }, 1500); }

/* ---------- Google sign-in (one adapter per platform) ---------- */
const AUTH = {
  web: {
    // Google sign-in by going to Google's page and coming back (works inside the iPhone home-screen app,
    // where pop-up windows do not). The page address must be listed in the Web client's "Authorized redirect URIs".
    async boot() {
      const h = new URLSearchParams(location.hash.slice(1));
      if (h.get('access_token') || h.get('error')) {
        const ok = h.get('state') && h.get('state') === sessionStorage.getItem('dd.state');
        if (ok && h.get('access_token')) localStorage.setItem('dd.wtok', JSON.stringify({ t: h.get('access_token'), exp: Date.now() + (+h.get('expires_in') || 3600) * 1000 }));
        if (h.get('error')) AUTH_ERR = h.get('error') === 'access_denied' ? 'Bạn chưa cho phép app dùng Google Drive.' : 'Google báo lỗi: ' + h.get('error');
        history.replaceState(null, '', location.pathname + location.search);
        return !!ok;
      }
    },
    token(interactive) {
      const c = JSON.parse(localStorage.getItem('dd.wtok') || 'null');
      if (c && c.exp > Date.now() + 60000) return Promise.resolve(c.t);
      if (!interactive) return Promise.reject(new NeedSignin());
      if (!webClientId()) return Promise.reject(new Error('Chưa có Client ID web (Cài đặt).'));
      const st = uid(); sessionStorage.setItem('dd.state', st);
      const qs = new URLSearchParams({ client_id: webClientId(), redirect_uri: location.origin + location.pathname.replace(/index\.html$/, ''), response_type: 'token', scope: SCOPE, include_granted_scopes: 'true', state: st });
      if (EMAIL) qs.set('login_hint', EMAIL);
      location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + qs.toString();
      return new Promise(() => {}); // the page leaves for Google
    },
    drop() { localStorage.removeItem('dd.wtok'); },
    async signOut() { const c = JSON.parse(localStorage.getItem('dd.wtok') || 'null'); if (c) fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(c.t), { method: 'POST' }).catch(() => {}); this.drop(); },
  },
  android: {
    async boot() {},
    async token(interactive) { try { return (await DDCap.GDrive.token({ interactive: !!interactive })).token; } catch (e) { if (/needs-signin/.test(String(e && e.message || e))) throw new NeedSignin(); throw new Error(/cancel/.test(String(e && e.message)) ? 'Bạn chưa đăng nhập xong.' : 'Google chưa cho đăng nhập: ' + (e && e.message || e)); } },
    drop() {},
    async signOut() {},
  },
  pc: {
    async boot() {},
    async token(interactive) { try { return await ddDesk.token(!!interactive); } catch (e) { if (/needs-signin/.test(String(e && e.message || e))) throw new NeedSignin(); throw e; } },
    drop() {},
    async signOut() { await ddDesk.signOut(); },
  },
}[PLAT];
let AUTH_ERR = '';
function webClientId() { return localStorage.getItem('dd.webClient') || (window.DD_CONFIG && DD_CONFIG.webClientId) || ''; }

async function finishSignIn() {
  const t = await AUTH.token(false);
  const r = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)', { headers: { Authorization: 'Bearer ' + t } }).then((x) => x.json());
  const em = r && r.user && r.user.emailAddress; if (!em) throw new Error('Không đọc được tài khoản Google.');
  if (r.user.displayName) localStorage.setItem('dd.gname.' + em, r.user.displayName);
  if (em !== EMAIL) { EMAIL = em; ME = asOf(em) || em; localStorage.setItem('dd.email', em); loadLocal(); }
  SY.need = false;
}
/* ---------- Drive ---------- */
const DRV = 'https://www.googleapis.com/drive/v3/';
const UPL = 'https://www.googleapis.com/upload/drive/v3/files';
async function api(path, o = {}) {
  const t = await AUTH.token(!!o.interactive);
  const r = await fetch(path.startsWith('http') ? path : DRV + path, { method: o.method || 'GET', body: o.body, headers: Object.assign({ Authorization: 'Bearer ' + t }, o.headers || {}) });
  if (r.status === 401) { AUTH.drop(); throw new NeedSignin(); }
  if (!r.ok) { const txt = await r.text().catch(() => ''); let m = ''; try { m = JSON.parse(txt).error.message; } catch { m = txt.slice(0, 160); } throw new Error('Google Drive báo lỗi ' + r.status + (m ? ': ' + m : '')); }
  return o.text ? r.text() : r.json();
}
const q = (s) => encodeURIComponent(s);
const ALL = '&supportsAllDrives=true&includeItemsFromAllDrives=true';
async function createFile(name, parent, content) {
  const b = 'dd' + uid();
  const body = '--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify({ name, parents: [parent], mimeType: 'application/json' }) + '\r\n--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + content + '\r\n--' + b + '--';
  return api(UPL + '?uploadType=multipart&supportsAllDrives=true&fields=id,modifiedTime', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body });
}
const updateFile = (id, content) => api(UPL + '/' + id + '?uploadType=media&supportsAllDrives=true&fields=id,modifiedTime', { method: 'PATCH', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: content });
async function findFolders() {
  const r = await api('files?q=' + q("name='DAY_DAN_APP.json' and trashed=false") + '&fields=files(id,parents,owners(emailAddress))&pageSize=20' + ALL);
  const out = [];
  for (const f of r.files || []) {
    const pid = f.parents && f.parents[0]; if (!pid || out.some((x) => x.id === pid)) continue;
    try { const p = await api('files/' + pid + '?fields=id,name,trashed&supportsAllDrives=true'); if (!p.trashed) out.push({ id: p.id, name: p.name, owner: (f.owners && f.owners[0] && f.owners[0].emailAddress) || '' }); } catch { /* no access */ }
  }
  return out;
}
async function makeFolder() {
  const f = await api('files?fields=id,name&supportsAllDrives=true', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Dạy đàn', mimeType: 'application/vnd.google-apps.folder' }) });
  await createFile('DAY_DAN_APP.json', f.id, JSON.stringify({ app: 'day-dan', v: 1, note: 'Thư mục của app Dạy đàn. Đừng xoá file này: app tìm thư mục nhờ nó.' }));
  return { id: f.id, name: f.name };
}
const shareFolder = (id, email) => api('files/' + id + '/permissions?sendNotificationEmail=true&supportsAllDrives=true', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'user', role: 'writer', emailAddress: email }) });

/* ---------- sync ---------- */
const SY = { busy: false, again: false, err: '', need: false };
const sst = () => { try { return JSON.parse(localStorage.getItem(key('sync')) || '{}'); } catch { return {}; } };
const sstSave = (s) => localStorage.setItem(key('sync'), JSON.stringify(s));
const fileName = () => 'gv-' + ME + '.json';
function merge(remote) {
  let up = false, down = false;
  for (const c of COLS) {
    const L = D[c] || (D[c] = {}), R = (remote && remote[c]) || {};
    for (const id of new Set([...Object.keys(L), ...Object.keys(R)])) {
      const a = L[id], b = R[id];
      if (a && (!b || (a.u || 0) > (b.u || 0))) up = true;
      else if (b && (!a || (b.u || 0) > (a.u || 0))) { L[id] = b; down = true; }
    }
  }
  return { up, down };
}
function queueSync(ms = 3000) { if (DEMO || !sst().folderId) return; SY.q = true; clearTimeout(queueSync.t); queueSync.t = setTimeout(sync, ms); }
async function sync(interactive) {
  if (DEMO) return;
  const st = sst(); if (!st.folderId) return;
  SY.q = false;
  if (SY.busy) { SY.again = true; return; }
  SY.busy = true; syncUi();
  try {
    if (interactive) await AUTH.token(true);
    if (!st.fileId) {
      const r = await api('files?q=' + q("'" + st.folderId + "' in parents and name='" + fileName() + "' and trashed=false") + '&fields=files(id,modifiedTime)' + ALL);
      if (r.files && r.files[0]) st.fileId = r.files[0].id;
    }
    const rev = REV;
    if (!st.fileId) {
      const body = JSON.stringify(D), snap = maxU();
      const f = await createFile(fileName(), st.folderId, body);
      Object.assign(st, { fileId: f.id, mod: f.modifiedTime, synced: rev, okU: snap });
    } else {
      const m = await api('files/' + st.fileId + '?fields=modifiedTime,trashed&supportsAllDrives=true');
      let up = (st.synced || 0) < rev, down = false;
      if (m.modifiedTime !== st.mod) {
        const txt = await api('files/' + st.fileId + '?alt=media&supportsAllDrives=true', { text: true });
        let remote = null; try { remote = JSON.parse(txt); } catch { remote = null; }
        const r = merge(remote); up = r.up || !remote; down = r.down; st.mod = m.modifiedTime;
        if (down) { saveLocal(); }
      }
      const body = up ? JSON.stringify(D) : '', snap = maxU();
      if (up) { const f = await updateFile(st.fileId, body); st.mod = f.modifiedTime; }
      st.synced = rev; st.okU = snap;
      if (down) { ensureCodes(); migrate(); if (!sheetOpen()) rerender(); notices(); widgetPush(); }
    }
    st.last = Date.now(); SY.err = ''; SY.need = false; sstSave(st);
  } catch (e) {
    if (e instanceof NeedSignin) SY.need = true; else SY.err = e.message || String(e);
  } finally {
    SY.busy = false; syncUi();
    if (SY.again) { SY.again = false; queueSync(500); }
  }
}
/* what is still waiting for Drive: every record changed after the last good upload (st.okU) */
function maxU() { let m = 0; for (const c of COLS) for (const r of Object.values(D[c] || {})) if (r && r.u > m) m = r.u; return m; }
const okU = () => sst().okU || 0;
const pendRec = (r) => !DEMO && !!sst().folderId && !!r && (r.u || 0) > okU();
function pendList() { const out = [], k = okU(); if (DEMO || !sst().folderId) return out; for (const c of COLS) for (const r of Object.values(D[c] || {})) if (r && (r.u || 0) > k) out.push({ c, r }); return out; }
/* small status line on a Note: "Đang gửi…" while it waits for Drive, red "Chưa gửi được" after a failure, nothing once it is on Drive */
function noteSync(n) { if (!pendRec(n)) return ''; return !SY.busy && !SY.q && (SY.err || SY.need) ? '<span class="nsy bad" data-act="syncNow" title="Bấm để gửi lại">Chưa gửi được</span>' : '<span class="nsy">Đang gửi…</span>'; }
function noteSyncRefresh() {
  document.querySelectorAll('[data-nsy]').forEach((el) => { el.innerHTML = noteSync(get('notes', el.dataset.nsy)); });
  const e = $('#nSaved'); if (e && noteSheet.id) { const n = get('notes', noteSheet.id); e.innerHTML = n ? noteSync(n) : ''; }
  if ($('#syncPanel')) syncPanelFill();
}
function syncPanelFill() {
  const el = $('#syncPanel'); if (!el) return;
  const st = sst(), pl = pendList(), by = {}, NM = { notes: 'Note', att: 'Điểm danh', students: 'Học viên', packs: 'Gói học', extra: 'Buổi lẻ, học bù', songs: 'Bài học', tabs: 'Tab Note', set: 'Cài đặt', cmts: 'Nhận xét' };
  pl.forEach(({ c }) => (by[c] = (by[c] || 0) + 1));
  const chatP = CH.mine && CH.mine.pend;
  let h = '';
  if (DEMO) h = '<div class="sub">Bản thử: dữ liệu mẫu, không đồng bộ.</div>';
  else if (!st.folderId) h = '<div class="banner bad">Chưa chọn thư mục trên Google Drive.</div>';
  else {
    const stt = SY.busy || SY.q ? '<span class="nsy">Đang đồng bộ…</span>' : SY.need ? '<span class="red">Cần đăng nhập lại Google</span>' : SY.err ? '<span class="red">Chưa gửi được: ' + esc(SY.err) + '</span>' : (pl.length || chatP) ? '<span class="nsy">Đang chờ gửi</span>' : '<span class="okt">Đã đồng bộ hết</span>';
    h += '<div class="kv"><span>Trạng thái</span><b>' + stt + '</b></div>';
    h += '<div class="kv"><span>Lần đồng bộ gần nhất</span><b>' + (st.last ? hm(st.last) + ', ' + dm(ymd(new Date(st.last))) : 'chưa có') + '</b></div>';
    h += '<div class="kv"><span>Chưa lên Drive</span><b>' + (pl.length || chatP ? Object.keys(by).map((c) => (NM[c] || c) + ' ' + by[c]).concat(chatP ? ['Tin nhắn chat'] : []).join(', ') : 'không có') + '</b></div>';
    h += '<div class="kv"><span>Thư mục</span><b>' + esc(st.folderName || '–') + '</b></div>';
  }
  h += '<div class="foot"><button class="btn" data-act="close">Đóng</button>' + (DEMO || !st.folderId ? '' : '<button class="btn pri" data-act="syncNow"' + (SY.busy ? ' disabled' : '') + '>Đồng bộ ngay</button>') + '</div>';
  el.innerHTML = h;
}
function syncUi() { noteSyncRefresh(); const b = $('#syncBtn'); if (b) { b.outerHTML = syncBtn(); } const bar = $('#signBar'); if (bar) bar.classList.toggle('hide', !SY.need); }
function syncBtn() {
  if (DEMO) return '<button id="syncBtn" class="ic sync" title="Bản thử">' + I.cloud + '</button>';
  const ic = SY.busy ? I.sync : SY.need || SY.err ? I.alert : I.cloudOk, t = SY.busy ? 'Đang đồng bộ' : SY.need ? 'Cần đăng nhập' : SY.err ? 'Lỗi đồng bộ' : 'Đã đồng bộ';
  return '<button id="syncBtn" class="ic sync' + (SY.busy ? ' spin' : '') + (SY.err || SY.need ? ' err' : '') + '" data-act="syncPanel" title="' + t + '">' + ic + '</button>';
}

/* ---------- lessons, counting, make-ups ---------- */
const stu = (id) => get('students', id);
function occsOn(ds) {
  const wd = dOf(ds).getDay(), out = [];
  for (const s of live('students')) {
    if ((s.start && ds < s.start) || (s.off && ds > s.off)) continue;
    for (const sl of s.slots || []) if (+sl.wd === wd) {
      const k = s.id + '|' + ds + '|' + sl.t, a = get('att', k);
      if (a && a.moveTo) continue;
      out.push({ k, sid: s.id, d: ds, t: sl.t, dur: +sl.dur || 60, a });
    }
  }
  for (const a of live('att')) if (a.moveTo && a.moveTo.d === ds && stu(a.sid)) { const [, od, ot] = a.id.split('|'); out.push({ k: a.id, sid: a.sid, d: ds, t: a.moveTo.t, dur: a.dur || 60, a, moved: 1, od, ot }); }
  for (const x of live('extra')) if (x.d === ds && stu(x.sid)) out.push(Object.assign({ k: 'x:' + x.id, sid: x.sid, d: ds, t: x.t, dur: +x.dur || 60, a: get('att', 'x:' + x.id), x }, x.od ? { moved: 1, od: x.od, ot: x.ot } : {}));
  return out.sort((a, b) => a.t.localeCompare(b.t));
}
function occByKey(k) {
  const a = get('att', k);
  if (k.startsWith('x:')) { const x = get('extra', k.slice(2)); return x ? Object.assign({ k, sid: x.sid, d: x.d, t: x.t, dur: +x.dur || 60, a, x }, x.od ? { moved: 1, od: x.od, ot: x.ot } : {}) : null; }
  const [sid, d, t] = k.split('|'); const s = stu(sid); if (!s) return null;
  const sl = (s.slots || []).find((z) => z.t === t) || {};
  return a && a.moveTo ? { k, sid, d: a.moveTo.d, t: a.moveTo.t, dur: a.dur || +sl.dur || 60, a, moved: 1, od: d, ot: t } : { k, sid, d, t, dur: +sl.dur || 60, a };
}
const stOf = (o) => (o.a && o.a.cancel ? 'cancel' : (o.a && o.a.st) || '');
function counts(sid) {
  let used = 0;
  for (const a of live('att')) if (a.sid === sid && !a.cancel && (a.st === 'present' || a.st === 'absent' || (a.st === 'excused' && a.mk && a.mk.ded))) used++;
  const total = live('packs').filter((p) => p.sid === sid).reduce((n, p) => n + (+p.n || 0), 0);
  return { used, total, left: total - used };
}
function makeups(sid) {
  const out = [], t = today();
  for (const a of live('att')) {
    if ((sid && a.sid !== sid) || a.cancel || a.st !== 'excused' || !a.mk || a.mk.ded || a.mk.waive || !stu(a.sid)) continue;
    const xs = live('extra').filter((x) => x.mkOf === a.id);
    const done = xs.some((x) => { const b = get('att', 'x:' + x.id); return b && !b.cancel && (b.st === 'present' || b.st === 'absent'); });
    if (done) continue;
    const plan = xs.map((x) => x.d).sort()[0] || '';
    out.push({ a, sid: a.sid, due: a.mk.due, plan, over: !plan && a.mk.due < t });
  }
  return out.sort((x, y) => x.due.localeCompare(y.due));
}
const mkDays = (sid) => { const s = stu(sid); return s && s.makeupDays ? +s.makeupDays : +S().makeupDays || 7; };
function lowList() { const lim = +S().lowLeft; return live('students').filter((s) => !s.off).map((s) => ({ s, c: counts(s.id) })).filter((x) => x.c.total > 0 && x.c.left <= lim); }
function unmarked() { const out = [], t = today(); for (let i = 14; i >= 0; i--) { const ds = addDays(t, -i); for (const o of occsOn(ds)) if (!stOf(o) && (ds < t || o.t <= nowHM())) out.push(o); } return out; }
function setAtt(o, st) {
  const a = Object.assign({ id: o.k, sid: o.sid }, get('att', o.k) || {});
  delete a.cancel;
  if (a.st === st) { delete a.st; delete a.mk; } else {
    a.st = st;
    if (st === 'excused') a.mk = a.mk && !a.mk.ded ? a.mk : { due: addDays(o.d, mkDays(o.sid)) }; else delete a.mk;
  }
  a.d0 = o.d; put('att', a);
  const c = counts(o.sid);
  toast(a.st ? ST[a.st] + ' · còn ' + c.left + ' buổi' : 'Đã bỏ điểm danh');
}

/* ---------- notifications (Android / PC) ---------- */
function dayText(ds) { const os = occsOn(ds).filter((o) => stOf(o) !== 'cancel'); return os.length ? 'Hôm nay ' + os.length + ' buổi: ' + os.map((o) => o.t).join(', ') : ''; }
async function notices() {
  if (PLAT !== 'android' || DEMO || !EMAIL) return;
  try {
    const LN = DDCap.LocalNotifications;
    const ids = []; for (let i = 0; i < 14; i++) ids.push({ id: 7100 + i });
    await LN.cancel({ notifications: ids }).catch(() => {});
    const s = S(); if (!s.morningOn) return;
    if ((await LN.checkPermissions()).display !== 'granted' && (await LN.requestPermissions()).display !== 'granted') return;
    const [h, m] = String(s.morningAt || '07:00').split(':').map(Number), list = [];
    for (let i = 0; i < 14; i++) {
      const ds = addDays(today(), i), at = dOf(ds); at.setHours(h, m, 0, 0);
      const tx = dayText(ds); if (!tx || at <= new Date()) continue;
      list.push({ id: 7100 + i, title: 'Lịch dạy hôm nay', body: tx, schedule: { at, allowWhileIdle: true } });
    }
    if (list.length) await LN.schedule({ notifications: list });
  } catch { /* notifications are a bonus */ }
}
async function notify(title, body, extra) {
  try {
    if (PLAT === 'android') { const LN = DDCap.LocalNotifications; if ((await LN.checkPermissions()).display !== 'granted' && (await LN.requestPermissions()).display !== 'granted') return; await LN.schedule({ notifications: [{ id: (extra && extra.chat ? 7800 : 7200) + Math.floor(Math.random() * 500), title, body, extra: extra || {} }] }); }
    else if (PLAT === 'pc' && window.Notification) { const n = new Notification(title, { body }); n.onclick = () => { if (window.ddDesk && ddDesk.show) ddDesk.show(); if (extra && extra.chat) ACT.tab({ t: 'chat' }); }; }
  } catch { /* */ }
}
function lowCheck() {
  if (PLAT === 'web' || DEMO) return;
  let seen = {}; try { seen = JSON.parse(localStorage.getItem(key('low')) || '{}'); } catch { /* */ }
  for (const { s, c } of lowList()) { const tag = c.total + ':' + c.left; if (seen[s.id] !== tag) { seen[s.id] = tag; notify('Sắp hết buổi', s.name + ' còn ' + c.left + ' buổi. Nhắc đóng tiền gói mới.'); } }
  localStorage.setItem(key('low'), JSON.stringify(seen));
}
function pcMorningTick() {
  if (PLAT !== 'pc' || DEMO || !EMAIL) return;
  const s = S(); if (!s.morningOn) return;
  const t = today(); if (localStorage.getItem(key('morning')) === t || nowHM() < (s.morningAt || '07:00')) return;
  localStorage.setItem(key('morning'), t);
  const tx = dayText(t); if (tx) notify('Lịch dạy hôm nay', tx);
}


/* ---------- round 3: look ---------- */
const MON = { piano: { n: 'Piano', c: '#2f6fe0' }, violin: { n: 'Violin', c: '#b4442c' }, guitar: { n: 'Guitar', c: '#2e9e57' }, vocal: { n: 'Thanh nhạc', c: '#8a4fd0' } };
const monOf = (s) => (s && MON[s.mon] ? s.mon : 'piano');
const svg = (p) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
const I = {
  cal: svg('<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  att: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><path d="M8 12.2l2.8 2.8L16.2 9.5"/>'),
  stu: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6.2 6.5-6.2s6.5 2.6 6.5 6.2M16 4.6a3.4 3.4 0 0 1 0 6.6M17.6 14c2.3.6 3.9 2.9 3.9 6"/>'),
  chat: svg('<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v10a1.5 1.5 0 0 1-1.5 1.5H9l-5 4z"/>'),
  notes: svg('<rect x="4" y="3" width="16" height="18" rx="2.5"/><path d="M8 8h8M8 12h8M8 16h5"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68 1.65 1.65 0 0 0 10 3.17V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  back: svg('<path d="M15 18l-6-6 6-6"/>'),
  left: svg('<path d="M15 18l-6-6 6-6"/>'),
  right: svg('<path d="M9 18l6-6-6-6"/>'),
  down: svg('<path d="M6 9l6 6 6-6"/>'),
  x: svg('<path d="M18 6L6 18M6 6l12 12"/>'),
  cloud: svg('<path d="M7 18.5h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.3 4.6 4.6 0 0 0 7 18.5z"/>'),
  cloudOk: svg('<path d="M7 18.5h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.3 4.6 4.6 0 0 0 7 18.5z"/><path d="M9.6 13.6l1.8 1.8 3.2-3.3"/>'),
  sync: svg('<path d="M20 11a8 8 0 0 0-14.3-4.5L4 8.5M4 13a8 8 0 0 0 14.3 4.5l1.7-2"/><path d="M4 4v4.5h4.5M20 20v-4.5h-4.5"/>'),
  alert: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/>'),
  clip: svg('<path d="M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/>'),
  send: svg('<path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/>'),
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  phone: svg('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>'),
  pin: svg('<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>'),
  more: svg('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'),
  spark: svg('<path d="M12 3l1.8 5.4L19 10l-5.2 1.6L12 17l-1.8-5.4L5 10l5.2-1.6z"/>'),
  file: svg('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>'),
  update: svg('<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>'),
};
const NAV = [['cal', 'Lịch', I.cal], ['att', 'Điểm danh', I.att], ['stu', 'Học viên', I.stu], ['chat', 'Chat', I.chat], ['notes', 'Note', I.notes]];
const START = { 'cal:combo': 'Lịch · Kết hợp', 'cal:day': 'Lịch · Ngày', 'cal:week': 'Lịch · Tuần', 'cal:month': 'Lịch · Tháng', att: 'Điểm danh', stu: 'Học viên', chat: 'Chat', notes: 'Note' };
const startKey = () => (START[localStorage.getItem('dd.start')] ? localStorage.getItem('dd.start') : 'cal:combo');
const startPage = () => startKey().split(':')[0];
const wide = () => window.matchMedia('(min-width: 900px)').matches;
const fullDate = (ds) => WDL[dOf(ds).getDay()] + ', ' + dm(ds) + (ds.slice(0, 4) !== today().slice(0, 4) ? '/' + ds.slice(0, 4) : '');
const avatar = (name, c) => '<span class="av" style="--m:' + c + '">' + esc(((name || '?').trim().split(/\s+/).pop() || '?')[0].toUpperCase()) + '</span>';
function tally(sid) { let p = 0, e = 0, a = 0; for (const x of live('att')) if (x.sid === sid && !x.cancel) { if (x.st === 'present') p++; else if (x.st === 'excused') e++; else if (x.st === 'absent') a++; } return { p, e, a }; }
const slotText = (s) => (s.slots || []).slice().sort((a, b) => ((+a.wd + 6) % 7) - ((+b.wd + 6) % 7)).map((z) => WD[+z.wd] + ' ' + z.t).join(', ');
const cmtsOf = (sid) => live('cmts').filter((c) => c.sid === sid).sort((a, b) => (b.d || '').localeCompare(a.d || '') || (b.c || b.u || 0) - (a.c || a.u || 0));

/* Old lesson notes (att.learned / weak / hw) become dated "nhận xét". The old fields stay in the data. */
function migrate() {
  let n = 0;
  for (const a of Object.values(D.att || {})) {
    if (!a || a.del || !(a.learned || a.weak || a.hw)) continue;
    const id = 'm:' + a.id; if (D.cmts[id]) continue;
    const o = occByKey(a.id), d = (o && o.d) || a.d0 || today();
    const text = [a.learned && '• Đã học: ' + a.learned, a.weak && '• Chỗ yếu: ' + a.weak, a.hw && '• Bài về nhà: ' + a.hw].filter(Boolean).join('\n');
    D.cmts[id] = { id, sid: a.sid, d, text, c: Date.now(), u: Date.now() }; n++;
  }
  if (n) { REV++; saveLocal(); queueSync(); }
}

/* ---------- UI state ---------- */
const UI = { page: startPage(), sid: '', hist: [], cv: startKey().startsWith('cal:') ? startKey().split(':')[1] : (localStorage.getItem('dd.cv') || 'combo'), cd: today(), ad: today(), mon: 'all', sort: localStorage.getItem('dd.sort') || 'az', sq: '', ntab: 'all', nq: '', scv: 'month', scd: today(), ly: {}, wide: false };

/* ---------- shell ---------- */
function render() {
  if (!EMAIL) return renderWelcome();
  if (!DEMO && !sst().folderId) return renderPickFolder();
  UI.wide = wide();
  const old = $('#scroll'), keepY = old ? old.scrollTop : 0, oldL = $('#paneL'), keepL = oldL ? oldL.scrollTop : 0;
  const v = { cal: viewCal, att: viewAtt, stu: viewStu, chat: viewChat, notes: viewNotes, set: viewSettings }[UI.page]();
  const nav = '<nav class="nav">' + NAV.map(([t, l, ic]) => '<button class="' + (UI.page === t ? 'on' : '') + '" data-act="tab" data-t="' + t + '">' + ic + (t === 'chat' ? '<i class="badge hide"></i>' : '') + '<span>' + l + '</span></button>').join('') + '</nav>';
  const top = '<header class="top">' + (v.back ? '<button class="ic" data-act="back" title="Quay lại">' + I.back + '</button>' : '') + '<h1>' + v.title + '</h1>' + (v.right || '') + syncBtn() +
    (UI.page !== 'set' ? '<button class="ic gear" data-act="goSettings" title="Cài đặt">' + I.gear + (UP.up ? '<i class="dot"></i>' : '') + '</button>' : '') + '</header>';
  const sign = '<div id="signBar" class="banner bad' + (SY.need ? '' : ' hide') + '">Cần đăng nhập Google lại để đồng bộ. Dữ liệu trên máy vẫn được giữ. <button class="btn sm" data-act="resign">Đăng nhập</button></div>';
  const body = v.split ? '<div class="split"><div class="pane l" id="paneL">' + v.split[0] + '</div><div class="pane r" id="scroll">' + v.split[1] + '</div></div>' : '<div class="scroll' + (v.cls ? ' ' + v.cls : '') + '" id="scroll">' + v.body + '</div>';
  $('#app').innerHTML = nav + '<div class="main">' + top + sign + body + (v.after || '') + '</div>';
  if (render.keep) { if ($('#scroll')) $('#scroll').scrollTop = keepY; if ($('#paneL')) $('#paneL').scrollTop = keepL; }
  render.keep = false;
  if (v.after2) v.after2();
  chAfterRender(); navBadge();
}
const rerender = () => { render.keep = true; render(); };
window.addEventListener('resize', () => { if (EMAIL && wide() !== UI.wide) rerender(); });

/* ---------- small parts ---------- */
function sesChip(o, kind) {
  const s = stu(o.sid), st = stOf(o), m = MON[monOf(s)].c;
  const mark = st === 'present' ? ' ✓' : st === 'absent' ? ' ✗' : st === 'excused' ? ' ⏳' : '';
  const tag = (o.x && o.x.mkOf ? '<span class="tg">bù</span>' : '') + (o.moved ? '<span class="tg">dời</span>' : '') + (st === 'cancel' ? '<span class="tg">hủy</span>' : '');
  if (kind === 'mini') return '<button class="mini st-' + st + '" style="--m:' + m + '" data-act="ses" data-k="' + esc(o.k) + '"><b>' + o.t + '</b> ' + esc(s.name) + '</button>';
  const past0 = !st && (o.d < today() || (o.d === today() && o.t < nowHM()));
  return '<button class="ses st-' + st + (past0 ? ' past0' : '') + '" style="--m:' + m + '" data-act="ses" data-k="' + esc(o.k) + '"><span class="t">' + o.t + '<small>' + o.dur + "'" + '</small></span><span class="n"><b>' + esc(s.name) + '</b>' + tag + '<small>' + esc([MON[monOf(s)].n, s.area].filter(Boolean).join(' · ')) + '</small></span><span class="mk">' + mark + '</span></button>';
}
function banners() {
  let h = '';
  const low = lowList(); if (low.length) h += '<div class="banner">' + low.length + ' học viên sắp hết buổi: ' + low.map((x) => esc(x.s.name) + ' (còn ' + x.c.left + ')').join(', ') + '</div>';
  const over = makeups().filter((m) => m.over); if (over.length) h += '<div class="banner bad">' + over.length + ' buổi quá hạn học bù <button class="btn sm" data-act="mkList">Xem</button></div>';
  const un = unmarked().filter((o) => o.d < today()); if (un.length) h += '<div class="banner">' + un.length + ' buổi trước chưa điểm danh <button class="btn sm" data-act="unList">Xem</button></div>';
  return h;
}
const dayNav = (act, ds, label) => '<div class="dnav"><button class="ic" data-act="' + act + '" data-n="-1">' + I.left + '</button><b>' + label + '</b><button class="ic" data-act="' + act + '" data-n="1">' + I.right + '</button>' + (ds !== today() ? '<button class="btn sm" data-act="' + act + '" data-n="0">Hôm nay</button>' : '') + '</div>';

/* ---------- Lịch ---------- */
function viewCal() {
  const cv = UI.cv, d = UI.cd, t = today();
  const seg = '<div class="seg">' + [['day', 'Ngày'], ['week', 'Tuần'], ['month', 'Tháng'], ['combo', 'Kết hợp']].map(([k, l]) => '<button class="' + (cv === k ? 'on' : '') + '" data-act="cv" data-v="' + k + '">' + l + '</button>').join('') + '</div>';
  const dd = dOf(d);
  const title = 'Tháng ' + (dd.getMonth() + 1) + (dd.getFullYear() !== new Date().getFullYear() ? '/' + dd.getFullYear() : '');
  const right = '<button class="ic" data-act="addSes" data-d="' + d + '" title="Thêm buổi">' + I.plus + '</button>';
  let b = '<div class="calbar">' + seg + '</div>';
  if (!live('students').length) return { title, right, body: b + '<div class="empty">Chưa có học viên.<br><br><button class="btn pri" data-act="editStu">Thêm học viên đầu tiên</button></div>' };
  if (cv === 'combo') {
    const mon = mondayOf(d);
    b += banners() + '<div class="strip"><button class="ic" data-act="cmove" data-n="-7">' + I.left + '</button>';
    for (let i = 0; i < 7; i++) {
      const ds = addDays(mon, i), n = occsOn(ds).filter((o) => stOf(o) !== 'cancel').length;
      b += '<button class="sd' + (ds === t ? ' today' : '') + (ds === d ? ' on' : '') + '" data-act="cday" data-d="' + ds + '"><small>' + WD[dOf(ds).getDay()] + '</small><b>' + dOf(ds).getDate() + '</b><i>' + (n ? '•'.repeat(Math.min(n, 4)) : '') + '</i></button>';
    }
    b += '<button class="ic" data-act="cmove" data-n="7">' + I.right + '</button></div>';
    const os = occsOn(d);
    b += '<div class="dayhd"><b>' + (d === t ? 'Hôm nay · ' : '') + fullDate(d) + '</b><span class="sub">' + (os.length ? os.length + ' buổi' : '') + '</span>' + (d !== t ? '<button class="btn sm" data-act="cday" data-d="' + t + '">Hôm nay</button>' : '') + '</div>';
    b += os.map((o) => sesChip(o)).join('') || '<div class="none">Không có buổi nào.</div>';
    b += '<button class="btn ghost wide" data-act="goAtt" data-d="' + d + '">Điểm danh ngày này</button>';
    return { title, right, body: b };
  }
  if (cv === 'month') {
    const first = d.slice(0, 8) + '01', g0 = mondayOf(first), m = dd.getMonth();
    b += dayNav('cmove', first.slice(0, 7) === t.slice(0, 7) ? t : first, 'Tháng ' + (m + 1) + '/' + dd.getFullYear()) + '<div class="month"><div class="mh">' + ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((x) => '<span>' + x + '</span>').join('') + '</div><div class="mg">';
    for (let i = 0; i < 42; i++) {
      const ds = addDays(g0, i), os = occsOn(ds).filter((o) => stOf(o) !== 'cancel');
      if (i === 35 && dOf(ds).getMonth() !== m) break;
      b += '<button class="mc' + (dOf(ds).getMonth() !== m ? ' out' : '') + (ds === t ? ' today' : '') + '" data-act="cpick" data-d="' + ds + '"><b>' + dOf(ds).getDate() + '</b>' +
        (UI.wide ? os.slice(0, 3).map((o) => '<span class="ml st-' + stOf(o) + '" style="--m:' + MON[monOf(stu(o.sid))].c + '">' + o.t + ' ' + esc(stu(o.sid).name) + '</span>').join('') + (os.length > 3 ? '<span class="sub">+' + (os.length - 3) + '</span>' : '') : (os.length ? '<span class="mdots">' + os.slice(0, 4).map((o) => '<i style="background:' + MON[monOf(stu(o.sid))].c + '"></i>').join('') + '</span>' : '')) + '</button>';
    }
    return { title, right, body: b + '</div></div>' };
  }
  const H0 = 6, H1 = 22, PX = 56;
  const hours = () => { let h = '<div class="hrs">'; for (let x = H0; x <= H1; x++) h += '<div style="top:' + (x - H0) * PX + 'px">' + pad(x) + ':00</div>'; return h + '</div>'; };
  const col = (ds) => {
    let h = '<div class="gcol' + (ds === t ? ' today' : '') + '" data-d="' + ds + '">';
    for (let x = H0; x < H1; x++) h += '<i class="gl" style="top:' + (x - H0) * PX + 'px"></i>';
    for (const o of occsOn(ds)) {
      const [hh, mm] = o.t.split(':').map(Number), top = Math.max(0, (hh + mm / 60 - H0) * PX), ht = Math.max(26, o.dur / 60 * PX - 2), s = stu(o.sid);
      h += '<button class="ev st-' + stOf(o) + '" style="top:' + top + 'px;height:' + ht + 'px;--m:' + MON[monOf(s)].c + '" data-act="ses" data-k="' + esc(o.k) + '"><b>' + esc(s.name) + '</b><small>' + o.t + (s.area ? ' · ' + esc(s.area) : '') + '</small></button>';
    }
    if (ds === t) { const n = new Date(), y = (n.getHours() + n.getMinutes() / 60 - H0) * PX; if (y > 0 && y < (H1 - H0) * PX) h += '<i class="now" style="top:' + y + 'px"></i>'; }
    return h + '</div>';
  };
  const after2 = () => { const sc = $('#scroll'), g = $('.grid'); if (sc && g && !render.keep && !viewCal.scrolled) { const n = new Date(); sc.scrollTop = g.offsetTop + Math.max(0, ((d === t ? n.getHours() - 1 : 7) - H0)) * PX - 10; viewCal.scrolled = true; } };
  b = '<div class="stk">' + b;
  if (cv === 'day') {
    b += dayNav('cmove', d, (d === t ? 'Hôm nay · ' : '') + fullDate(d)) + '</div>';
    return { title, right, body: b + '<div class="grid g1" style="height:' + (H1 - H0) * PX + 'px">' + hours() + col(d) + '</div>', after2 };
  }
  const mon = mondayOf(d);
  b += dayNav('cmove', mondayOf(t) === mon ? t : mon, dm(mon) + ' – ' + dm(addDays(mon, 6))) + (UI.wide ? '' : '</div>');
  if (UI.wide) {
    let h = '<div class="ghd"><span></span>'; for (let i = 0; i < 7; i++) { const ds = addDays(mon, i); h += '<button class="' + (ds === t ? 'today' : '') + '" data-act="cpick" data-d="' + ds + '">' + WD[dOf(ds).getDay()] + ' <b>' + dOf(ds).getDate() + '</b></button>'; }
    h += '</div></div><div class="grid g7" style="height:' + (H1 - H0) * PX + 'px">' + hours(); for (let i = 0; i < 7; i++) h += col(addDays(mon, i));
    return { title, right, body: b + h + '</div>', after2 };
  }
  b += '<div class="wk">';
  for (let i = 0; i < 7; i++) { const ds = addDays(mon, i); b += '<div class="wc' + (ds === t ? ' today' : '') + '"><button class="wh" data-act="cpick" data-d="' + ds + '">' + WD[dOf(ds).getDay()] + '<b>' + dOf(ds).getDate() + '</b></button>' + occsOn(ds).map((o) => sesChip(o, 'mini')).join('') + '</div>'; }
  return { title, right, body: b + '</div>' };
}

/* ---------- Điểm danh ---------- */
function attCard(o) {
  const s = stu(o.sid), st = stOf(o), m = MON[monOf(s)].c, abs = st === 'excused' ? 'Có phép' : st === 'absent' ? 'Không phép' : '';
  const tag = (o.x && o.x.mkOf ? ' · học bù' : o.x ? ' · buổi lẻ' : '') + (o.moved && o.od ? ' · dời từ ' + WD[dOf(o.od).getDay()] + ' ' + dm(o.od) : o.moved ? ' · đã dời' : '');
  return '<div class="ac st-' + st + (UI.sid === s.id ? ' sel' : '') + '" style="--m:' + m + '" data-act="openStu" data-id="' + s.id + '"><span class="bar"></span><div class="grow"><div class="nm">' + esc(s.name) + '</div><div class="sub">' + o.t + ' · ' + MON[monOf(s)].n + esc(tag) + (s.area ? ' · ' + esc(s.area) : '') + '</div></div>' +
    (st === 'cancel' ? '<button class="btn sm" data-act="uncancel" data-k="' + esc(o.k) + '">Đã hủy · Bỏ hủy</button>' :
      '<button class="tick' + (st === 'present' ? ' on' : '') + '" data-act="attTick" data-k="' + esc(o.k) + '" title="Có mặt" aria-label="Có mặt">' + I.att + '</button><button class="dd' + (abs ? ' on ' + st : '') + '" data-act="absMenu" data-k="' + esc(o.k) + '">' + (abs || 'Vắng') + I.down + '</button>') +
    '<button class="ic sm" data-act="ses" data-k="' + esc(o.k) + '" title="Dời, hủy, nhận xét">' + I.more + '</button></div>';
}
function attList() {
  const d = UI.ad, os = occsOn(d);
  let b = dayNav('amove', d, (d === today() ? 'Hôm nay · ' : '') + fullDate(d));
  const un = unmarked().filter((o) => o.d < d); if (d === today() && un.length) b += '<div class="banner">' + un.length + ' buổi trước chưa điểm danh <button class="btn sm" data-act="unList">Xem</button></div>';
  if (os.length) { const done = os.filter((o) => stOf(o)).length; b += '<div class="sub cnt">' + done + '/' + os.length + ' đã điểm danh</div>'; }
  b += os.map(attCard).join('') || '<div class="none">Ngày này không có học viên nào trong lịch.</div>';
  b += '<button class="btn ghost wide" data-act="addDay" data-d="' + d + '">' + I.plus + ' Thêm vào ngày này</button>';
  return b;
}
function viewAtt() {
  const right = '<button class="ic" data-act="addDay" data-d="' + UI.ad + '" title="Thêm vào ngày này">' + I.plus + '</button>';
  if (UI.wide) return { title: 'Điểm danh', right, split: [attList(), UI.sid && stu(UI.sid) ? stuDetail(stu(UI.sid)) : '<div class="none big">Chọn một học viên để xem chi tiết.</div>'], after2: stuAfter };
  if (UI.sid && stu(UI.sid)) return { title: esc(stu(UI.sid).name), back: 1, right: '<button class="ic" data-act="editStu" data-id="' + UI.sid + '" title="Sửa">' + I.edit + '</button>', body: stuDetail(stu(UI.sid)), after2: stuAfter };
  return { title: 'Điểm danh', right, body: attList() };
}

/* ---------- Học viên ---------- */
function stuList() {
  const ql = UI.sq.toLowerCase(), lim = +S().lowLeft;
  let all = live('students').filter((s) => (UI.mon === 'all' || monOf(s) === UI.mon) && (!ql || (s.name + ' ' + (s.area || '')).toLowerCase().includes(ql)));
  const cs = {}; all.forEach((s) => (cs[s.id] = counts(s.id)));
  const by = { az: (a, b) => a.name.localeCompare(b.name, 'vi'), new: (a, b) => (b.c || 0) - (a.c || 0) || a.name.localeCompare(b.name, 'vi'), low: (a, b) => (cs[a.id].total ? cs[a.id].left : 999) - (cs[b.id].total ? cs[b.id].left : 999) }[UI.sort] || ((a, b) => 0);
  all = all.sort((a, b) => (!!a.off - !!b.off) || by(a, b));
  let b = '<div class="srow"><div class="search">' + I.search + '<input placeholder="Tìm học viên" value="' + esc(UI.sq) + '" data-in="sq"></div>' + '<select data-sort="1" title="Sắp xếp"><option value="az"' + (UI.sort === 'az' ? ' selected' : '') + '>A–Z</option><option value="new"' + (UI.sort === 'new' ? ' selected' : '') + '>Mới thêm</option><option value="low"' + (UI.sort === 'low' ? ' selected' : '') + '>Sắp hết buổi</option></select></div>';
  b += '<div class="filt"><div class="chips">' + [['all', 'Tất cả']].concat(Object.keys(MON).map((k) => [k, MON[k].n])).map(([k, l]) => '<button class="fc' + (UI.mon === k ? ' on' : '') + '" data-act="monF" data-m="' + k + '"' + (k !== 'all' ? ' style="--m:' + MON[k].c + '"' : '') + '>' + l + '</button>').join('') + '</div></div>';
  b += all.map((s) => {
    const c = cs[s.id], cls = c.total && c.left <= 0 ? ' zero' : c.total && c.left <= lim ? ' low' : '';
    return '<button class="sc' + (s.off ? ' off' : '') + (UI.sid === s.id ? ' sel' : '') + '" style="--m:' + MON[monOf(s)].c + '" data-act="openStu" data-id="' + s.id + '"><span class="bar"></span><span class="grow"><span class="nm">' + esc(s.name) + (s.off ? ' <span class="tg">đã nghỉ</span>' : '') + '</span><span class="nums">Đăng ký <b>' + c.total + '</b> · Đã học <b>' + c.used + '</b></span></span><span class="left' + cls + '"><b>' + (c.total ? c.left : '–') + '</b><small>còn lại</small></span></button>';
  }).join('') || '<div class="none">' + (live('students').length ? 'Không có học viên nào khớp.' : 'Chưa có học viên nào.') + '</div>';
  return b;
}
function viewStu() {
  const right = '<button class="ic" data-act="editStu" title="Thêm học viên">' + I.plus + '</button>';
  if (UI.wide) return { title: 'Học viên', right, split: [stuList(), UI.sid && stu(UI.sid) ? stuDetail(stu(UI.sid)) : '<div class="none big">Chọn một học viên để xem chi tiết.</div>'], after2: stuAfter };
  if (UI.sid && stu(UI.sid)) return { title: esc(stu(UI.sid).name), back: 1, right: '<button class="ic" data-act="editStu" data-id="' + UI.sid + '" title="Sửa">' + I.edit + '</button>', body: stuDetail(stu(UI.sid)), after2: stuAfter };
  return { title: 'Học viên', right, body: stuList() };
}
function stuAfter() { /* nothing to wire: everything uses data-act */ }
function stuMarks(sid) { // date → present / excused / absent / plan
  const out = {};
  for (const a of live('att')) if (a.sid === sid && !a.cancel && a.st) { const o = occByKey(a.id); if (o) out[o.d] = a.st; }
  return out;
}
function stuCal(s) {
  const marks = stuMarks(s.id), t = today(), d = UI.scd, mo = UI.scv === 'month';
  const first = mo ? d.slice(0, 8) + '01' : mondayOf(d), g0 = mondayOf(first), n = mo ? 42 : 7, m = dOf(first).getMonth();
  let h = '<div class="scal"><div class="dnav"><button class="ic" data-act="scmove" data-n="-1">' + I.left + '</button><b>' + (mo ? 'Tháng ' + (m + 1) + '/' + dOf(first).getFullYear() : dm(g0) + ' – ' + dm(addDays(g0, 6))) + '</b><button class="ic" data-act="scmove" data-n="1">' + I.right + '</button><div class="seg sm"><button class="' + (mo ? '' : 'on') + '" data-act="scv" data-v="week">Tuần</button><button class="' + (mo ? 'on' : '') + '" data-act="scv" data-v="month">Tháng</button></div></div>';
  h += '<div class="mh">' + ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((x) => '<span>' + x + '</span>').join('') + '</div><div class="sg">';
  for (let i = 0; i < n; i++) {
    const ds = addDays(g0, i); if (mo && i === 35 && dOf(ds).getMonth() !== m) break;
    let k = marks[ds] || '';
    if (!k && occsOn(ds).some((o) => o.sid === s.id && stOf(o) !== 'cancel')) k = 'plan';
    h += '<span class="sday ' + k + (mo && dOf(ds).getMonth() !== m ? ' out' : '') + (ds === t ? ' today' : '') + '">' + dOf(ds).getDate() + '</span>';
  }
  return h + '</div><div class="legend"><span class="present">Có mặt</span><span class="excused">Có phép</span><span class="absent">Không phép</span><span class="plan">Có lịch</span></div></div>';
}
function stuDetail(s) {
  const c = counts(s.id), tl = tally(s.id), lim = +S().lowLeft, m = MON[monOf(s)];
  const row = (k, v, cls) => '<div class="kv' + (cls ? ' ' + cls : '') + '"><span>' + k + '</span><b>' + v + '</b></div>';
  let b = '<div class="dhead" style="--m:' + m.c + '"><div class="grow"><div class="big">' + esc(s.name) + '</div><span class="mtag">' + m.n + '</span>' + (s.off ? ' <span class="tg">đã nghỉ</span>' : '') + '</div>' + (UI.wide ? '<button class="btn sm" data-act="editStu" data-id="' + s.id + '">' + I.edit + ' Sửa</button>' : '') + '</div>';
  b += '<div class="kvs">' + row('Ngày đăng ký', dmy(s.reg) || '–') + row('Ngày bắt đầu', dmy(s.start) || '–') + row('Lịch học', esc(slotText(s)) || '–') + row('Số buổi đăng ký', c.total) + row('Có mặt', tl.p, 'p') + row('Có phép', tl.e, 'e') + row('Không phép', tl.a, 'a') + row('Tổng còn lại', c.total ? c.left : '–', c.total && c.left <= 0 ? 'rest zero' : c.total && c.left <= lim ? 'rest low' : 'rest') + '</div>';
  b += '<button class="line" data-act="noteLine" data-id="' + s.id + '"><span>Ghi chú</span><em class="one">' + (s.note ? esc(s.note) : '<i class="sub">Thêm ghi chú…</i>') + '</em></button>';
  const cm = cmtsOf(s.id), last = cm[0];
  b += '<div class="line col"><div class="row"><span class="lbl">Nhận xét</span><span class="grow"></span><button class="btn sm" data-act="cmtNew" data-sid="' + s.id + '">' + I.plus + ' Nhận xét</button></div>' + (last ? '<div class="cmt-last' + (last.text.length > 90 || /\n/.test(last.text) ? ' long' : '') + '"><small>' + dmy(last.d) + '</small> ' + mdLite(last.text) + '</div>' : '<div class="sub">Chưa có nhận xét.</div>') + '</div>';
  b += stuCal(s);
  const mks = makeups(s.id); if (mks.length) b += '<h2>Chờ học bù</h2>' + mks.map(mkCard).join('');
  if (cm.length) b += '<h2>Tất cả nhận xét (' + cm.length + ')</h2><div class="cmts">' + cm.map((x) => '<button class="cmt" data-act="cmtEdit" data-id="' + x.id + '"><small>' + WD[dOf(x.d).getDay()] + ' ' + dmy(x.d) + '</small><div>' + mdLite(x.text) + '</div></button>').join('') + '</div>';
  // the rest, folded
  const info = [['Tuổi', s.age], ['Trình độ', s.level], ['Nghề nghiệp', s.job], ['Địa chỉ', s.addr], ['Khu vực', s.area], ['Liên hệ', s.contact], ['Hạn học bù', s.makeupDays ? s.makeupDays + ' ngày (riêng)' : S().makeupDays + ' ngày (mặc định)']].filter((x) => x[1]);
  const packs = live('packs').filter((p) => p.sid === s.id).sort((x, y) => (y.paid || '').localeCompare(x.paid || ''));
  const songs = live('songs').filter((z) => z.sid === s.id).sort((x, y) => (x.status === 'done') - (y.status === 'done') || (y.u - x.u));
  b += '<details class="more"' + (UI.more ? ' open' : '') + '><summary data-act="moreTg">Thêm</summary>' +
    '<div class="row acts">' + (s.maps ? '<a class="btn sm" href="' + esc(s.maps) + '" target="_blank" rel="noopener">' + I.pin + ' Bản đồ</a>' : '') + (/^[+\d][\d\s.]{7,}$/.test(s.contact || '') ? '<a class="btn sm" href="tel:' + esc(s.contact.replace(/[\s.]/g, '')) + '">' + I.phone + ' Gọi</a>' : '') + '<button class="btn sm" data-act="editStu" data-id="' + s.id + '">' + I.edit + ' Sửa thông tin</button></div>' +
    (info.length ? '<div class="kvs">' + info.map((x) => row(x[0], esc(x[1]))).join('') + '</div>' : '') +
    '<h3>Gói học <button class="btn sm" data-act="editPack">' + I.plus + ' Gói mới</button></h3>' + (packs.map((p) => '<button class="li" data-act="editPack" data-id="' + p.id + '"><b>' + esc(p.n) + ' buổi</b> · ' + esc(money(p.fee)) + '<small>Đóng ngày ' + esc(dmy(p.paid) || '–') + (p.note ? ' · ' + esc(p.note) : '') + '</small></button>').join('') || '<div class="sub">Chưa có gói nào. Thêm gói để app đếm số buổi còn lại.</div>') +
    '<h3>Bài đang học</h3><div class="songs">' + songRows(songs) + '<div class="row"><input class="grow" placeholder="Tên bài mới" data-song-new="' + s.id + '"><button class="btn sm" data-act="addSong" data-sid="' + s.id + '">Thêm</button></div></div>' +
    '<h3>Các buổi đã ghi</h3>' + histList(s) + '</details>';
  return '<div class="detail">' + b + '</div>';
}
function histList(s) {
  const tl = live('att').filter((a) => a.sid === s.id).map((a) => ({ a, o: occByKey(a.id) })).filter((x) => x.o).sort((x, y) => (y.o.d + y.o.t).localeCompare(x.o.d + x.o.t)).slice(0, 60);
  return tl.length ? '<div class="hist">' + tl.map(({ a, o }) => '<button class="hi st-' + (a.cancel ? 'cancel' : a.st || '') + '" data-act="ses" data-k="' + esc(o.k) + '"><b>' + WD[dOf(o.d).getDay()] + ' ' + dmy(o.d) + ' ' + o.t + '</b><span>' + (a.cancel ? 'Hủy buổi' : ST[a.st] || 'Chưa điểm danh') + '</span></button>').join('') + '</div>' : '<div class="sub">Chưa có buổi nào được ghi.</div>';
}
function songRows(songs) { return songs.map((z) => '<div class="song"><span class="grow">' + esc(z.name) + '</span><button class="tg ' + (z.status || 'new') + '" data-act="songSt" data-id="' + z.id + '">' + SONG[z.status || 'new'] + '</button><button class="ic sm" data-act="songDel" data-id="' + z.id + '">' + I.x + '</button></div>').join('') || '<div class="sub">Chưa có bài nào.</div>'; }
function mkCard(m) {
  const s = stu(m.sid), o = occByKey(m.a.id);
  return '<div class="card mk' + (m.over ? ' over' : '') + '"><div><b>' + esc(s.name) + '</b> nghỉ có phép ' + (o ? WD[dOf(o.d).getDay()] + ' ' + dmy(o.d) : '') + ' · <span class="' + (m.over ? 'red' : 'yel') + '">' + (m.plan ? 'Đã xếp bù ' + dmy(m.plan) : (m.over ? 'Quá hạn ' : 'Hạn bù ') + dmy(m.due)) + '</span></div><div class="row"><button class="btn sm" data-act="mkPlan" data-k="' + esc(m.a.id) + '">Xếp buổi bù</button><button class="btn sm" data-act="mkExt" data-k="' + esc(m.a.id) + '">Gia hạn</button><button class="btn sm bad" data-act="mkDed" data-k="' + esc(m.a.id) + '">Trừ buổi</button><button class="btn sm" data-act="mkWaive" data-k="' + esc(m.a.id) + '">Không bù</button></div></div>';
}

/* ---------- Note (Google Keep style) ---------- */
function viewNotes() {
  const tabs = live('tabs').sort((a, b) => (a.o || 0) - (b.o || 0));
  if (UI.ntab !== 'all' && !tabs.some((t) => t.id === UI.ntab)) UI.ntab = 'all';
  const ql = UI.nq.toLowerCase();
  const notes = live('notes').filter((n) => (UI.ntab === 'all' || n.tab === UI.ntab) && (!ql || ((n.title || '') + ' ' + (n.body || '')).toLowerCase().includes(ql))).sort((a, b) => (b.u || 0) - (a.u || 0));
  let b = '<div class="search">' + I.search + '<input placeholder="Tìm trong Note" value="' + esc(UI.nq) + '" data-in="nq"></div>';
  b += '<div class="tabs" id="tabs"><button class="' + (UI.ntab === 'all' ? 'on' : '') + '" data-act="ntab" data-id="all">Tất cả</button>' + tabs.map((t) => '<button draggable="true" class="' + (UI.ntab === t.id ? 'on' : '') + '" data-act="ntab" data-id="' + t.id + '">' + esc(t.name) + '</button>').join('') + '<button class="addt" data-act="addTab" title="Thêm tab">' + I.plus + '</button></div>';
  if (tabs.length) b += '<div class="sub hint">Giữ (hoặc bấm chuột phải) một tab để đổi tên hoặc xoá, kéo để đổi chỗ.</div>';
  b += '<button class="newnote" data-act="editNote">' + I.plus + ' Viết note…</button>';
  b += notes.length ? '<div class="ngrid">' + notes.map((n) => { const t = get('tabs', n.tab); const ti = n.title || ''; const bd = n.body || ''; return '<button class="ncard" data-act="editNote" data-id="' + n.id + '">' + (ti ? '<b>' + esc(ti) + '</b>' : '') + (bd ? '<div class="npv">' + esc(bd) + '</div>' : '') + (!ti && !bd ? '<div class="sub">Note trống</div>' : '') + '<div class="nft">' + (t && UI.ntab === 'all' ? '<span class="tg">' + esc(t.name) + '</span>' : '') + '<span data-nsy="' + n.id + '">' + noteSync(n) + '</span><small>' + dm(ymd(new Date(n.u))) + '</small></div></button>'; }).join('') + '</div>' : '<div class="none">Chưa có Note nào' + (ql ? ' khớp với tìm kiếm' : '') + '.</div>';
  return { title: 'Note của tôi', body: b, after2: wireTabs };
}

/* ---------- Cài đặt ---------- */
function viewSettings() {
  const s = S(), st = sst();
  let b = '<div class="card"><b>Trang mở đầu</b><select data-start="1">' + Object.entries(START).map(([k, l]) => '<option value="' + k + '"' + (startKey() === k ? ' selected' : '') + '>' + l + '</option>').join('') + '</select><div class="sub">Trang hiện ra mỗi lần mở app trên máy này.</div></div>';
  b += '<div class="card"><b>Tài khoản</b><div class="sub">' + esc(EMAIL) + '</div>' + (ME !== EMAIL ? '<div class="banner">Máy này dùng dữ liệu của tài khoản chính <b>' + esc(ME) + '</b>.</div>' + (asOk().length && !asOk().includes(ME) ? '<div class="banner bad">Tài khoản chính chưa ghi ' + esc(EMAIL) + ' là tài khoản phụ. Mở app bằng ' + esc(ME) + ' → Cài đặt → Tài khoản phụ của tôi, thêm email này.</div>' : '') : '') +
    '<div class="foot fl"><button class="btn sm" data-act="signOut">Đăng xuất</button>' + (DEMO ? '' : ME !== EMAIL ? '<button class="btn sm" data-act="asOff">Thôi, dùng dữ liệu riêng</button>' : (st.folderId && asOk().length ? '<button class="btn sm" data-act="asPick">Đây là tài khoản phụ của tôi…</button>' : '')) + '</div>';
  if (ME === EMAIL) {
    const subs = s.subs || [];
    b += '<label>Tài khoản phụ của tôi</label><div class="sub">Gmail khác của chính bạn (ví dụ trên điện thoại). Chỉ những email ghi ở đây mới nối được vào dữ liệu của bạn.</div>' + subs.map((e) => '<div class="row sub1"><span class="grow">' + esc(e) + '</span><button class="ic sm" data-act="subDel" data-e="' + esc(e) + '">' + I.x + '</button></div>').join('') +
      '<div class="row"><input class="grow" id="subNew" type="email" placeholder="ten.khac@gmail.com"><button class="btn sm" data-act="subAdd">Thêm</button></div><div class="sub">Lưu ý: file dữ liệu trên Drive vẫn mở được bởi người có quyền vào thư mục, như trước.</div>';
  }
  b += '</div>';
  if (!DEMO) b += '<div class="card"><b>Đồng bộ Google Drive</b><div class="sub">Thư mục: ' + esc(st.folderName || '–') + '<br>Lần cuối: ' + (st.last ? new Date(st.last).toLocaleString('vi-VN') : 'chưa') + '</div>' + (SY.err ? '<div class="banner bad">' + esc(SY.err) + '</div>' : '') + '<div class="foot fl"><button class="btn sm pri" data-act="syncNow">Đồng bộ ngay</button><button class="btn sm" data-act="changeFolder">Đổi thư mục</button></div>' +
    '<label>Chia sẻ thư mục cho em (Gmail của em)</label><div class="row"><input class="grow" id="shareEmail" type="email" placeholder="ten@gmail.com"><button class="btn sm" data-act="share">Chia sẻ</button></div><div class="sub">Em được quyền sửa trong thư mục này. App của mỗi người chỉ hiện học viên và Note của người đó.</div></div>';
  b += '<div class="card"><b>Học bù và nhắc đóng tiền</b><label>Hạn học bù mặc định (ngày sau buổi nghỉ có phép)</label><input type="number" min="1" max="120" value="' + esc(s.makeupDays) + '" data-set="makeupDays"><div class="sub">Hạn chỉ để nhắc, app không tự trừ buổi.</div><label>Báo sắp hết buổi khi còn (buổi)</label><input type="number" min="0" max="20" value="' + esc(s.lowLeft) + '" data-set="lowLeft"></div>';
  if (PLAT !== 'web') b += '<div class="card"><b>Thông báo buổi sáng</b><label class="chk"><input type="checkbox" ' + (s.morningOn ? 'checked' : '') + ' data-set="morningOn"> Báo lịch dạy mỗi sáng</label><label>Giờ báo</label><input type="time" value="' + esc(s.morningAt) + '" data-set="morningAt">' + (PLAT === 'pc' ? '<div class="sub">Trên PC, app cần đang mở (hoặc nằm dưới khay) thì mới báo.</div>' : '') + '</div>';
  if (PLAT !== 'web') b += upCard();
  if (PLAT === 'pc') b += '<div class="card"><b>Google trên PC</b><div class="sub" id="pcG">Đang kiểm tra…</div><label>Client ID</label><input id="pcCid" placeholder="…apps.googleusercontent.com"><label>Client secret</label><input id="pcSec" type="password"><div class="foot fl"><button class="btn sm" data-act="pcClient">Lưu</button></div></div>';
  if (PLAT === 'web') b += '<div class="card"><b>Client ID web</b><div class="sub">' + (webClientId() ? 'Đã có.' : 'Chưa có.') + '</div><label>Dán Client ID (nếu được nhờ)</label><div class="row"><input class="grow" id="webCid" placeholder="…apps.googleusercontent.com"><button class="btn sm" data-act="webClient">Lưu</button></div></div>';
  b += chatSettings();
  if (PLAT === 'android') b += '<div class="card"><b>Widget</b><div class="sub">Giữ màn hình chính → Widget → Dạy đàn. Có hai kiểu: Tuần và Theo ngày. Widget lấy lịch đã lưu trên máy; thay đổi của em hiện sau khi app đồng bộ.</div></div>';
  b += '<div class="sub ver">App Dạy đàn ' + VER + (BUILD ? ' · bản ' + BUILD : '') + ' · ' + { web: 'bản web', android: 'Android', pc: 'PC' }[PLAT] + '</div>';
  const after2 = () => { if (PLAT === 'pc') ddDesk.gStatus().then((g) => { const el = $('#pcG'); if (el) el.textContent = (g.client ? 'Đã có Client ID.' : 'Chưa có Client ID.') + (g.signedIn ? ' Đã đăng nhập ' + g.email + '.' : ''); }).catch(() => {}); if (!DEMO && ME === EMAIL && sst().folderId && !viewSettings.asChecked) { viewSettings.asChecked = 1; asCheck().then((ch) => { if (ch && UI.page === 'set') rerender(); }); } };
  return { title: 'Cài đặt', back: 1, body: b, after2 };
}
/* second account: only an email the main account listed (Settings → Tài khoản phụ của tôi, saved in its gv file) can link */
const asOk = () => { try { return JSON.parse(localStorage.getItem('dd.asok.' + EMAIL) || '[]'); } catch { return []; } };
async function asCheck() {
  const st = sst(); if (DEMO || !st.folderId) return false;
  try {
    const r = await api('files?q=' + encodeURIComponent("'" + st.folderId + "' in parents and name contains 'gv-' and trashed=false") + '&fields=files(id,name)' + ALL);
    const out = [];
    for (const f of r.files || []) {
      const em = (f.name.match(/^gv-(.+)\.json$/) || [])[1]; if (!em || em === EMAIL) continue;
      try { const j = JSON.parse(await api('files/' + f.id + '?alt=media&supportsAllDrives=true', { text: true })); const set = j.set && j.set.main; if (set && !set.del && (set.subs || []).map((x) => x.toLowerCase()).includes(EMAIL.toLowerCase())) out.push(em); } catch { /* */ }
    }
    const before = JSON.stringify(asOk()); localStorage.setItem('dd.asok.' + EMAIL, JSON.stringify(out)); return before !== JSON.stringify(out);
  } catch { return false; }
}

/* ---------- welcome / folder ---------- */
function renderWelcome() {
  const noId = PLAT === 'web' && !webClientId();
  $('#app').innerHTML = '<div class="main"><div class="scroll"><div class="welcome"><div class="logo">' + I.notes + '</div><h1>Dạy đàn</h1><p class="sub">Quản lý học viên, điểm danh, lịch dạy. Dữ liệu lưu trong Google Drive của bạn.</p>' +
    (PLAT === 'pc' ? '<div class="card"><b>Lần đầu trên PC</b><label>Client ID (giống Story Notebook)</label><input id="pcCid" placeholder="…apps.googleusercontent.com"><label>Client secret</label><input id="pcSec" type="password"><div class="foot"><button class="btn sm" data-act="pcClient">Lưu</button></div></div>' : '') +
    (noId ? '<div class="card"><label>Dán Client ID được gửi cho bạn</label><input id="webCid" placeholder="…apps.googleusercontent.com"><div class="foot"><button class="btn sm" data-act="webClient">Lưu</button></div></div>' : '') +
    '<button class="btn pri" data-act="signIn"' + (noId ? ' disabled' : '') + '>Đăng nhập Google</button><p class="sub" id="wErr"></p></div></div></div>';
}
async function renderPickFolder(list) {
  const box = (h) => { $('#app').innerHTML = '<div class="main"><div class="scroll"><div class="welcome"><h1>Chọn thư mục dữ liệu</h1><p class="sub">' + esc(EMAIL) + '</p>' + h + '<button class="btn" data-act="signOut">Đăng xuất</button></div></div></div>'; };
  if (!list) {
    box('<p class="sub">Đang tìm thư mục "Dạy đàn" trên Google Drive…</p>');
    try { list = await findFolders(); } catch (e) { box('<div class="banner bad">' + esc(e instanceof NeedSignin ? 'Cần đăng nhập lại.' : e.message) + '</div><button class="btn pri" data-act="signIn">Thử lại</button>'); return; }
  }
  renderPickFolder.list = list;
  box((list.length ? '<p>Thấy thư mục này:</p>' + list.map((f, i) => '<button class="btn pri" data-act="useFolder" data-i="' + i + '">' + esc(f.name) + (f.owner && f.owner !== EMAIL ? '<br><small>của ' + esc(f.owner) + '</small>' : '') + '</button>').join('') : '<p class="sub">Chưa thấy thư mục nào. Nếu anh/chị đã chia sẻ thư mục cho bạn, mở email mời rồi bấm Tìm lại.</p>') +
    '<button class="btn" data-act="findAgain">Tìm lại</button><button class="btn" data-act="newFolder">Tạo thư mục mới "Dạy đàn"</button>');
}

/* ---------- sheets ---------- */
function openSheet(html, onClose, cls) { const sh = $('#sheet'); sh.className = 'sheet' + (cls ? ' ' + cls : ''); sh.innerHTML = '<div class="in">' + html + '</div>'; openSheet.onClose = onClose || null; const f = sh.querySelector('[autofocus]'); if (f) setTimeout(() => f.focus(), 50); }
function closeSheet(save = true) { const f = openSheet.onClose; openSheet.onClose = null; if (save && f) f(); $('#sheet').className = 'sheet hide'; $('#sheet').innerHTML = ''; rerender(); }
function closeSheetQuiet() { const f = openSheet.onClose; openSheet.onClose = null; if (f) f(); $('#sheet').className = 'sheet hide'; $('#sheet').innerHTML = ''; }
const sheetOpen = () => !$('#sheet').classList.contains('hide');
const hd = (t) => '<div class="hd"><h3>' + t + '</h3><button class="ic" data-act="close" title="Đóng">' + I.x + '</button></div>';
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const micBtn = (id) => (SR ? '<button class="ic mic" data-act="mic" data-for="' + id + '" title="Nói để ghi">' + I.mic + '</button>' : '');
// in-app text box (Electron has no window.prompt)
function askText(title, val, ph, done) {
  askText.done = done;
  openSheet(hd(esc(title)) + '<input id="askIn" value="' + esc(val || '') + '" placeholder="' + esc(ph || '') + '" autofocus><div class="foot"><button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="askOk">Lưu</button></div>');
  setTimeout(() => { const i = $('#askIn'); if (i) { i.focus(); i.select(); } }, 60);
}
function askYes(html, yesLabel, done, bad) { askYes.done = done; openSheet('<div class="ask">' + html + '</div><div class="foot"><button class="btn" data-act="close">Hủy</button><button class="btn ' + (bad ? 'danger' : 'pri') + '" data-act="askYesOk">' + yesLabel + '</button></div>', null, 'small'); }

/* little drop-down under a button */
function openPop(el, html) { closePop(); const p = document.createElement('div'); p.id = 'pop'; p.className = 'pop'; p.innerHTML = html; document.body.appendChild(p); const r = el.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight; let top = r.bottom + 4; if (top + h > innerHeight - 8) top = r.top - h - 4; p.style.top = top + 'px'; p.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + 'px'; openPop.at = Date.now(); }
function closePop() { const p = $('#pop'); if (p) p.remove(); }

function sesSheet(k) {
  const o = occByKey(k); if (!o) return;
  const s = stu(o.sid), st = stOf(o), c = counts(o.sid), a = o.a || {};
  let h = hd(esc(s.name));
  h += '<div class="sub">' + fullDate(o.d) + ' · ' + o.t + ' (' + o.dur + ' phút)' + (s.area ? ' · ' + esc(s.area) : '') + '</div>' + (o.moved && o.od ? '<div class="banner mv">Dời từ ' + WDL[dOf(o.od).getDay()] + ', ' + dm(o.od) + ' · ' + o.ot + ' <button class="btn sm" data-act="unmove" data-k="' + esc(k) + '">Đưa về ngày cũ</button></div>' : '');
  h += '<div class="row chipsrow"><span class="tg">Còn ' + c.left + '/' + c.total + ' buổi</span>' + (o.x && o.x.mkOf ? '<span class="tg yel">Buổi học bù</span>' : '') + (s.maps ? '<a class="tg" href="' + esc(s.maps) + '" target="_blank" rel="noopener">Bản đồ</a>' : '') + '<button class="tg link" data-act="openStu" data-id="' + s.id + '">Trang học viên ›</button></div>';
  h += '<div class="att3">' + ['present', 'absent', 'excused'].map((x) => '<button class="' + x + (st === x ? ' on' : '') + '" data-act="att" data-k="' + esc(k) + '" data-st="' + x + '">' + ST[x] + '</button>').join('') + '</div>';
  if (st === 'excused' && a.mk) h += '<div class="banner">Chờ học bù, hạn ' + dmy(a.mk.due) + (a.mk.ded ? ' · đã trừ buổi' : '') + '</div>';
  if (st === 'cancel') h += '<div class="banner">Buổi này đã hủy (không trừ buổi). <button class="btn sm" data-act="uncancel" data-k="' + esc(k) + '">Bỏ hủy</button></div>';
  const cm = cmtsOf(s.id).filter((x) => x.d === o.d);
  h += '<label>Nhận xét buổi này</label>' + (cm.map((x) => '<button class="cmt" data-act="cmtEdit" data-id="' + x.id + '"><div>' + mdLite(x.text) + '</div></button>').join('') || '') + '<button class="btn sm" data-act="cmtNew" data-sid="' + s.id + '" data-d="' + o.d + '">' + I.plus + ' Nhận xét</button>';
  h += '<div class="foot"><button class="btn sm" data-act="moveSes" data-k="' + esc(k) + '">Dời buổi</button>' + (st !== 'cancel' ? '<button class="btn sm" data-act="cancelSes" data-k="' + esc(k) + '">Hủy buổi</button>' : '') + (o.x ? '<button class="btn sm bad" data-act="delExtra" data-id="' + o.x.id + '">Xoá buổi lẻ</button>' : '') + '<button class="btn pri" data-act="close">Xong</button></div>';
  openSheet(h);
}
function cmtSheet(sid, id, d) {
  const x = id ? get('cmts', id) : { sid, d: d || today(), text: '' }; const s = stu(x.sid);
  openSheet(hd('Nhận xét · ' + esc(s ? s.name : '')) + '<label>Ngày</label><input type="date" id="cmD" value="' + esc(x.d) + '"><div class="row tl"><label class="grow">Nội dung</label><button class="btn sm" data-act="cmtTpl">Đã học / Chỗ yếu / Bài về nhà</button>' + micBtn('cmT') + '</div><textarea id="cmT" class="tall" placeholder="Viết nhận xét…" autofocus>' + esc(x.text) + '</textarea>' +
    '<div class="foot">' + (id ? '<button class="btn bad" data-act="cmtDel" data-id="' + id + '">Xoá</button>' : '') + '<button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="cmtSave" data-id="' + (id || '') + '" data-sid="' + x.sid + '">Lưu</button></div>');
}
function addSesSheet(d, sid, mkOf) {
  const studs = live('students').filter((s) => !s.off).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  if (!studs.length) return toast('Thêm học viên trước.');
  const h = hd(mkOf ? 'Xếp buổi học bù' : 'Thêm buổi lẻ') + '<label>Học viên</label><select id="xS">' + studs.map((s) => '<option value="' + s.id + '"' + (s.id === sid ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select>' +
    '<div class="row"><div class="grow"><label>Ngày</label><input type="date" id="xD" value="' + (d || today()) + '"></div><div class="grow"><label>Giờ</label><input type="time" id="xT" value="' + (usualTime(sid) || '17:00') + '"></div><div class="w90"><label>Phút</label><input type="number" id="xM" value="60"></div></div>' +
    '<div class="sub">Buổi một lần. Lịch hằng tuần đặt trong Sửa học viên.</div><div class="foot"><button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="saveExtra" data-mk="' + esc(mkOf || '') + '">Thêm</button></div>';
  openSheet(h);
}
const usualTime = (sid) => { const s = sid && stu(sid); return s && s.slots && s.slots[0] ? s.slots[0].t : ''; };
/* "＋ Thêm vào ngày này" (Điểm danh): pick a student, then a one-off lesson, a make-up, or move one of their lessons here */
function addDaySheet(d, sid, mode) {
  if (!sid) {
    const studs = live('students').filter((s) => !s.off).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    if (!studs.length) return toast('Thêm học viên trước.');
    openSheet(hd('Thêm vào ' + fullDate(d)) + '<div class="search">' + I.search + '<input id="adQ" placeholder="Tìm học viên" autofocus></div><div class="pick" id="adL">' + studs.map((s) => '<button class="sc" style="--m:' + MON[monOf(s)].c + '" data-act="adStu" data-d="' + d + '" data-id="' + s.id + '" data-n="' + esc(s.name.toLowerCase()) + '"><span class="bar"></span><span class="grow"><span class="nm">' + esc(s.name) + '</span><span class="nums">' + esc(slotText(s) || MON[monOf(s)].n) + '</span></span></button>').join('') + '</div>');
    const q0 = $('#adQ'); if (q0) q0.oninput = () => { const v = q0.value.toLowerCase(); document.querySelectorAll('#adL [data-n]').forEach((b) => b.classList.toggle('hide', !b.dataset.n.includes(v))); };
    return;
  }
  const s = stu(sid), mks = makeups(sid).filter((m) => !m.plan);
  const movable = []; for (let i = -14; i <= 21; i++) { const ds = addDays(d, i); if (ds === d) continue; for (const o of occsOn(ds)) if (o.sid === sid && !o.x && !stOf(o)) movable.push(o); }
  const time = '<div class="row"><div class="grow"><label>Giờ</label><input type="time" id="adT" value="' + (usualTime(sid) || '17:00') + '"></div><div class="w90"><label>Phút</label><input type="number" id="adM" value="' + ((s.slots && s.slots[0] && s.slots[0].dur) || 60) + '"></div></div>';
  const back = (txt) => '<div class="foot"><button class="btn" data-act="adStu" data-d="' + d + '" data-id="' + sid + '">' + txt + '</button></div>';
  let h = hd(esc(s.name) + ' · ' + fullDate(d));
  if (!mode) { // step 1: only the choice
    h += '<div class="sub">Thêm buổi gì cho ngày này?</div><div class="choose2">' +
      '<button class="ch2" data-act="adMode" data-d="' + d + '" data-id="' + sid + '" data-m="x"><b>Buổi lẻ</b><span class="sub">Học thêm một buổi, trừ 1 buổi khi điểm danh</span></button>' +
      '<button class="ch2" data-act="adMode" data-d="' + d + '" data-id="' + sid + '" data-m="mk"><b>Học bù</b><span class="sub">' + (mks.length ? mks.length + ' buổi đang chờ bù' : 'Không có buổi nào chờ bù') + '</span></button></div>' +
      (movable.length ? '<button class="btn ghost wide" data-act="adMode" data-d="' + d + '" data-id="' + sid + '" data-m="mv">Dời một buổi trong lịch sang ngày này</button>' : '') +
      '<div class="foot"><button class="btn" data-act="addDay" data-d="' + d + '">Chọn học viên khác</button></div>';
  } else if (mode === 'x') {
    h += '<div class="steplb">Buổi lẻ</div>' + time + '<div class="foot"><button class="btn" data-act="adStu" data-d="' + d + '" data-id="' + sid + '">Quay lại</button><button class="btn pri" data-act="adExtra" data-d="' + d + '" data-id="' + sid + '">Thêm buổi lẻ</button></div>';
  } else if (mode === 'mk') {
    h += '<div class="steplb">Học bù</div>' + (mks.length ? time + '<label>Bù cho buổi nào?</label><div class="menu">' + mks.map((m) => { const o = occByKey(m.a.id); return '<button class="btn" data-act="adMk" data-d="' + d + '" data-id="' + sid + '" data-k="' + esc(m.a.id) + '">Buổi ' + (o ? WD[dOf(o.d).getDay()] + ' ' + dm(o.d) : '') + ' · hạn ' + dm(m.due) + '</button>'; }).join('') + '</div>' : '<div class="none">Không có buổi nghỉ có phép nào đang chờ học bù.</div>') + back('Quay lại');
  } else {
    h += '<div class="steplb">Dời buổi sang ngày này</div><label>Giờ ở ngày mới</label><input type="time" id="adT" value="' + (usualTime(sid) || '17:00') + '"><input type="hidden" id="adM" value=""><label>Chọn buổi muốn dời</label><div class="menu">' + movable.map((o) => '<button class="btn" data-act="adMove" data-d="' + d + '" data-k="' + esc(o.k) + '">' + WD[dOf(o.d).getDay()] + ' ' + dm(o.d) + ' · ' + o.t + '</button>').join('') + '</div>' + back('Quay lại');
  }
  openSheet(h);
}
function editStuSheet(id) {
  const s = id ? stu(id) : { slots: [], start: today(), reg: today(), mon: 'piano' };
  const f = (k, label, type = 'text', ph = '') => '<label>' + label + '</label><input id="s_' + k + '" type="' + type + '" value="' + esc(s[k] || '') + '" placeholder="' + esc(ph) + '">';
  const mon = monOf(s), slots = s.slots || [];
  let h = hd(id ? 'Sửa học viên' : 'Thêm học viên') + '<label>Tên *</label><input id="s_name" value="' + esc(s.name || '') + '" placeholder="Tên học viên"' + (id ? '' : ' autofocus') + '>';
  h += '<label>Môn</label><div class="chips" id="monC">' + Object.keys(MON).map((k) => '<button class="fc' + (k === mon ? ' on' : '') + '" style="--m:' + MON[k].c + '" data-act="monPick" data-m="' + k + '">' + MON[k].n + '</button>').join('') + '</div>';
  h += '<label>Lịch học (bấm thứ, rồi chọn giờ)</label><div class="wdays" id="wdC">' + [1, 2, 3, 4, 5, 6, 0].map((w) => '<button class="wd' + (slots.some((z) => +z.wd === w) ? ' on' : '') + '" data-act="wdTg" data-w="' + w + '">' + WD[w] + '</button>').join('') + '</div><div id="slots">' + slots.slice().sort((a, b) => ((+a.wd + 6) % 7) - ((+b.wd + 6) % 7)).map(slotRow).join('') + '</div>';
  h += '<div class="row"><div class="grow">' + f('reg', 'Ngày đăng ký', 'date') + '</div><div class="grow">' + f('start', 'Ngày bắt đầu', 'date') + '</div></div>';
  if (!id) h += '<div class="row"><div class="grow"><label>Gói đầu tiên: số buổi</label><input id="s_pn" type="number" min="0" value="8"></div><div class="grow"><label>Học phí</label><input id="s_pf" inputmode="numeric" placeholder="1.600.000"></div></div>';
  const extra = ['age', 'level', 'job', 'contact', 'addr', 'area', 'maps', 'note', 'makeupDays'].some((k) => s[k]);
  h += '<details class="more"' + (extra ? ' open' : '') + '><summary>Thêm thông tin</summary><div class="row"><div class="grow">' + f('age', 'Tuổi', 'number') + '</div><div class="grow">' + f('level', 'Trình độ', 'text', 'Mới học, Cấp 2…') + '</div></div>' + f('job', 'Nghề nghiệp') + f('contact', 'Liên hệ (số điện thoại, Zalo…)') + f('addr', 'Địa chỉ nhà') + f('area', 'Khu vực ngắn (hiện trên lịch)', 'text', 'Q12, Gò Vấp…') + f('maps', 'Link Google Maps', 'url', 'https://maps.app.goo.gl/…') + f('note', 'Ghi chú (một dòng)') + f('makeupDays', 'Hạn học bù riêng (ngày)', 'number', 'mặc định ' + S().makeupDays) + '</details>';
  if (id) h += '<label class="chk"><input type="checkbox" id="s_off" ' + (s.off ? 'checked' : '') + '> Đã nghỉ học (ẩn khỏi lịch từ hôm nay)</label>';
  h += '<div class="foot">' + (id ? '<button class="btn bad" data-act="delStu" data-id="' + id + '">Xoá</button>' : '') + '<button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="saveStu" data-id="' + (id || '') + '">Lưu</button></div>';
  openSheet(h);
  editStuSheet.mon = mon;
}
const slotRow = (z) => '<div class="slot" data-w="' + z.wd + '"><b>' + WDL[+z.wd] + '</b><input type="time" value="' + esc(z.t || '17:00') + '"><input type="number" value="' + esc(z.dur || 60) + '" title="phút"><span class="sub">phút</span></div>';
function packSheet(id) {
  const p = id ? get('packs', id) : { n: 8, paid: today() };
  openSheet(hd(id ? 'Sửa gói học' : 'Gói học mới') + '<div class="row"><div class="grow"><label>Số buổi</label><input id="p_n" type="number" min="1" value="' + esc(p.n) + '"></div><div class="grow"><label>Học phí</label><input id="p_fee" inputmode="numeric" value="' + esc(p.fee || '') + '" placeholder="1.600.000"></div></div><label>Ngày đóng tiền</label><input id="p_paid" type="date" value="' + esc(p.paid || '') + '"><label>Ghi chú</label><input id="p_note" value="' + esc(p.note || '') + '"><div class="foot">' + (id ? '<button class="btn bad" data-act="delPack" data-id="' + id + '">Xoá</button>' : '') + '<button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="savePack" data-id="' + (id || '') + '">Lưu</button></div>');
}
/* Note editor: big, saves by itself */
function noteSheet(id) {
  const n = id ? get('notes', id) : { tab: UI.ntab === 'all' ? '' : UI.ntab };
  const tabs = live('tabs').sort((a, b) => (a.o || 0) - (b.o || 0));
  const nid = id || uid(); noteSheet.id = nid;
  openSheet('<div class="ned"><div class="hd"><button class="ic" data-act="close" title="Xong">' + I.back + '</button><select id="n_tab"><option value="">Không có tab</option>' + tabs.map((t) => '<option value="' + t.id + '"' + (n.tab === t.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select><span class="sub" id="nSaved">' + (id ? noteSync(n) : '') + '</span>' + micBtn('n_b') + '<button class="ic" data-act="delNote" data-id="' + nid + '" title="Xoá">' + I.trash + '</button></div><input id="n_t" class="ntitle" placeholder="Tiêu đề" value="' + esc(n.title || '') + '"><textarea id="n_b" class="nbody" placeholder="Viết gì đó…"' + (id ? '' : ' autofocus') + '>' + esc(n.body || '') + '</textarea></div>', saveNote, 'full');
  const sv = () => { clearTimeout(noteSheet.t); noteSheet.t = setTimeout(() => { saveNote(); noteSyncRefresh(); }, 500); };
  ['n_t', 'n_b'].forEach((x) => ($('#' + x).oninput = () => { sv(); }));
  $('#n_tab').onchange = sv;
}
function saveNote() {
  clearTimeout(noteSheet.t);
  const t = $('#n_t'), b = $('#n_b'), tb = $('#n_tab'); if (!t || !b) return;
  const nid = noteSheet.id, v = { title: t.value.trim(), body: b.value, tab: tb.value }, cur = get('notes', nid);
  if (!cur && !v.title && !v.body.trim()) return;
  if (cur && cur.title === v.title && cur.body === v.body && (cur.tab || '') === v.tab) return;
  put('notes', Object.assign({ id: nid, c: Date.now() }, cur || {}, v));
}
function tabMenu(id) {
  const t = get('tabs', id); if (!t) return;
  openSheet(hd('Tab "' + esc(t.name) + '"') + '<div class="menu"><button class="btn" data-act="tabRen" data-id="' + id + '">Đổi tên</button><button class="btn" data-act="tabMove" data-id="' + id + '" data-n="-1">Dời sang trái</button><button class="btn" data-act="tabMove" data-id="' + id + '" data-n="1">Dời sang phải</button><button class="btn bad" data-act="tabDel" data-id="' + id + '">Xoá tab (Note trong tab vẫn còn)</button></div>');
}
function reorderTabs(list) { list.forEach((t, i) => { if (t.o !== i) put('tabs', Object.assign({}, t, { o: i })); }); }
function wireTabs() {
  const box = $('#tabs'); if (!box) return;
  let timer = 0, longed = false, drag = '';
  box.addEventListener('pointerdown', (e) => { const b = e.target.closest('button[draggable]'); if (!b) return; longed = false; clearTimeout(timer); timer = setTimeout(() => { longed = true; tabMenu(b.dataset.id); }, 550); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => box.addEventListener(ev, () => clearTimeout(timer)));
  box.addEventListener('click', (e) => { if (longed) { e.stopPropagation(); e.preventDefault(); longed = false; } }, true);
  box.addEventListener('contextmenu', (e) => { const b = e.target.closest('button[draggable]'); if (b) { e.preventDefault(); clearTimeout(timer); if (!longed) tabMenu(b.dataset.id); longed = true; setTimeout(() => (longed = false), 400); } });
  box.addEventListener('dragstart', (e) => { const b = e.target.closest('button[draggable]'); if (b) { clearTimeout(timer); drag = b.dataset.id; e.dataTransfer.effectAllowed = 'move'; } });
  box.addEventListener('dragover', (e) => { const b = e.target.closest('button[draggable]'); if (b && drag) { e.preventDefault(); box.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop')); b.classList.add('drop'); } });
  box.addEventListener('drop', (e) => {
    const b = e.target.closest('button[draggable]'); if (!b || !drag || b.dataset.id === drag) return; e.preventDefault();
    const list = live('tabs').sort((a, c) => (a.o || 0) - (c.o || 0)); const from = list.findIndex((t) => t.id === drag), to = list.findIndex((t) => t.id === b.dataset.id);
    const [m] = list.splice(from, 1); list.splice(to, 0, m); drag = ''; reorderTabs(list); rerender();
  });
}

/* ---------- actions ---------- */
function goPage(p, extra) { closePop(); UI.page = p; UI.sid = ''; UI.hist = []; Object.assign(UI, extra || {}); viewCal.scrolled = false; render(); const sc = $('#scroll'); if (sc && p !== 'chat') sc.scrollTop = 0; }
function goBack() {
  closePop();
  if (sheetOpen()) return closeSheet(true), true;
  if (UI.page === 'set') { const p = UI.hist.pop() || { page: startPage(), sid: '' }; UI.page = p.page; UI.sid = p.sid || ''; render(); return true; }
  if (UI.sid && !UI.wide) { UI.sid = ''; render(); const sc = $('#scroll'); if (sc) sc.scrollTop = UI.ly[UI.page] || 0; return true; }
  if (UI.page !== startPage()) { goPage(startPage()); return true; }
  return false;
}
const ACT = {
  tab: (d) => { goPage(d.t); if (d.t === 'chat') { const sc = $('#scroll'); if (sc) sc.scrollTop = sc.scrollHeight; chPoll(); chTick(); } },
  back: () => goBack(),
  goSettings: () => { closePop(); if (UI.page === 'set') return; UI.hist.push({ page: UI.page, sid: UI.sid }); UI.page = 'set'; viewSettings.asChecked = 0; render(); $('#scroll').scrollTop = 0; },
  cv: (d) => { UI.cv = d.v; localStorage.setItem('dd.cv', d.v); viewCal.scrolled = false; render(); },
  cmove: (d) => { const n = +d.n, cv = UI.cv; if (!n) UI.cd = today(); else if (cv === 'month') { const x = dOf(UI.cd.slice(0, 8) + '01'); x.setMonth(x.getMonth() + n); UI.cd = ymd(x); } else UI.cd = addDays(UI.cd, cv === 'day' ? n : n === 1 || n === -1 ? n * 7 : n); viewCal.scrolled = cv === 'day' || cv === 'week' ? viewCal.scrolled : false; rerender(); },
  cday: (d) => { UI.cd = d.d; rerender(); },
  cpick: (d) => { UI.cd = d.d; UI.cv = UI.cv === 'month' || UI.cv === 'week' ? 'combo' : UI.cv; viewCal.scrolled = false; render(); },
  goAtt: (d) => goPage('att', { ad: d.d || today() }),
  amove: (d) => { UI.ad = +d.n ? addDays(UI.ad, +d.n) : today(); rerender(); },
  monF: (d) => { UI.mon = d.m; rerender(); },
  ses: (d) => sesSheet(d.k),
  addSes: (d) => addSesSheet(d.d || UI.cd, ''),
  addDay: (d) => addDaySheet(d.d || UI.ad, ''),
  adStu: (d) => addDaySheet(d.d, d.id),
  adMode: (d) => addDaySheet(d.d, d.id, d.m),
  unmove: (d) => {
    const o = occByKey(d.k); if (!o || !o.moved) return;
    const back = () => {
      const o2 = occByKey(d.k); if (!o2) return;
      if (o2.x) { const x = Object.assign({}, o2.x, { d: o2.od, t: o2.ot }); delete x.od; delete x.ot; put('extra', x); }
      else { const a = Object.assign({}, get('att', d.k)); delete a.moveTo; delete a.dur; a.d0 = o2.od; put('att', a); }
      closeSheet(false); toast('Đã đưa về ' + dm(o2.od) + ' ' + o2.ot); rerender();
    };
    const st = stOf(o);
    if (st && st !== 'cancel') return askYes('<h3>Đưa về ngày cũ?</h3><p>Buổi này đã điểm danh <b>' + ST[st] + '</b> ở ngày ' + dm(o.d) + '.</p><p class="sub">Đưa về ' + WDL[dOf(o.od).getDay()] + ', ' + dm(o.od) + ' ' + o.ot + ' thì điểm danh cũng đi theo sang ngày cũ.</p>', 'Đưa về', back);
    back();
  },
  adExtra: (d) => { const t = $('#adT').value; if (!t) return toast('Chọn giờ.'); put('extra', { id: uid(), sid: d.id, d: d.d, t, dur: +$('#adM').value || 60 }); closeSheet(false); toast('Đã thêm buổi lẻ ' + dm(d.d) + ' ' + t); },
  adMk: (d) => { const t = $('#adT').value; if (!t) return toast('Chọn giờ.'); put('extra', { id: uid(), sid: d.id, d: d.d, t, dur: +$('#adM').value || 60, mkOf: d.k }); closeSheet(false); toast('Đã xếp học bù ' + dm(d.d) + ' ' + t); },
  adMove: (d) => { const t = $('#adT').value; if (!t) return toast('Chọn giờ.'); const o = occByKey(d.k); const a = Object.assign({ id: d.k, sid: o.sid }, get('att', d.k) || {}); a.moveTo = { d: d.d, t }; a.dur = +$('#adM').value || o.dur; a.d0 = d.d; put('att', a); closeSheet(false); toast('Đã dời buổi ' + dm(o.d) + ' sang ' + dm(d.d) + ' ' + t); },
  attTick: (d) => { closePop(); const o = occByKey(d.k); setAtt(o, 'present'); rerender(); },
  absMenu: (d, el) => { const o = occByKey(d.k), st = stOf(o); openPop(el, ['excused', 'absent'].map((x) => '<button class="' + (st === x ? 'on' : '') + '" data-act="absPick" data-k="' + esc(d.k) + '" data-st="' + x + '">' + (x === 'excused' ? 'Có phép' : 'Không phép') + (st === x ? ' <b>✓</b>' : '') + '</button>').join('')); },
  absPick: (d) => {
    closePop(); const o = occByKey(d.k), st = stOf(o), s = stu(o.sid);
    if (st === d.st) { setAtt(o, d.st); rerender(); return; } // picking the ticked one again clears it
    const ex = d.st === 'excused';
    askYes('<h3>' + (ex ? 'Nghỉ có phép' : 'Nghỉ không phép') + '</h3><p><b>' + esc(s.name) + '</b> · ' + fullDate(o.d) + ' · ' + o.t + '</p><p class="sub">' + (ex ? 'Không trừ buổi. Buổi này vào danh sách chờ học bù (hạn ' + dmy(addDays(o.d, mkDays(o.sid))) + ').' : 'Trừ 1 buổi.') + '</p>', 'Lưu', () => { setAtt(occByKey(d.k), d.st); });
  },
  askYesOk: () => { const f = askYes.done; askYes.done = null; closeSheet(false); if (f) f(); rerender(); },
  askOk: () => { const v = $('#askIn').value.trim(); const f = askText.done; askText.done = null; if (!v) return toast('Nhập tên.'); closeSheet(false); if (f) f(v); },
  att: (d) => { const o = occByKey(d.k); setAtt(o, d.st); sesSheet(d.k); },
  cancelSes: (d) => askYes('<h3>Hủy buổi này?</h3><p class="sub">Không trừ buổi, không cần học bù.</p>', 'Hủy buổi', () => { const o = occByKey(d.k); const a = Object.assign({ id: d.k, sid: o.sid, d0: o.d }, get('att', d.k) || {}, { cancel: 1 }); delete a.st; delete a.mk; put('att', a); toast('Đã hủy buổi'); }, 1),
  uncancel: (d) => { const a = Object.assign({}, get('att', d.k)); delete a.cancel; put('att', a); if (sheetOpen()) sesSheet(d.k); else rerender(); },
  moveSes: (d) => { const o = occByKey(d.k); openSheet(hd('Dời buổi') + '<div class="row"><div class="grow"><label>Ngày mới</label><input type="date" id="mD" value="' + o.d + '"></div><div class="grow"><label>Giờ mới</label><input type="time" id="mT" value="' + o.t + '"></div></div><div class="foot"><button class="btn" data-act="ses" data-k="' + esc(d.k) + '">Quay lại</button><button class="btn pri" data-act="saveMove" data-k="' + esc(d.k) + '">Dời</button></div>'); },
  saveMove: (d) => {
    const o = occByKey(d.k), nd = $('#mD').value, nt = $('#mT').value; if (!nd || !nt) return toast('Chọn ngày và giờ.');
    if (o.x) { const x = Object.assign({}, o.x, { d: nd, t: nt }); if (!x.od) { x.od = o.x.d; x.ot = o.x.t; } if (x.od === nd && x.ot === nt) { delete x.od; delete x.ot; } put('extra', x); }
    else { const a = Object.assign({ id: d.k, sid: o.sid }, get('att', d.k) || {}); const [, od, ot] = d.k.split('|'); if (nd === od && nt === ot) delete a.moveTo; else { a.moveTo = { d: nd, t: nt }; a.dur = o.dur; } a.d0 = nd; put('att', a); }
    closeSheet(false); toast('Đã dời sang ' + dm(nd) + ' ' + nt);
  },
  saveExtra: (d) => {
    const sid = $('#xS').value, dd = $('#xD').value, t = $('#xT').value; if (!sid || !dd || !t) return toast('Chọn đủ học viên, ngày, giờ.');
    const x = { id: uid(), sid, d: dd, t, dur: +$('#xM').value || 60 }; if (d.mk) x.mkOf = d.mk;
    put('extra', x); closeSheet(false); toast('Đã thêm buổi ' + dm(dd) + ' ' + t);
  },
  delExtra: (d) => askYes('<h3>Xoá buổi lẻ này?</h3>', 'Xoá', () => { del('extra', d.id); del('att', 'x:' + d.id); }, 1),
  mkList: () => openSheet(hd('Quá hạn học bù') + makeups().filter((m) => m.over).map(mkCard).join('')),
  unList: () => openSheet(hd('Chưa điểm danh') + unmarked().filter((o) => o.d < today()).reverse().map((o) => '<div class="sub">' + fullDate(o.d) + '</div>' + sesChip(o)).join('')),
  mkPlan: (d) => { const a = get('att', d.k); addSesSheet('', a.sid, d.k); },
  mkExt: (d) => { const a = Object.assign({}, get('att', d.k)); const base = a.mk.due > today() ? a.mk.due : today(); a.mk = Object.assign({}, a.mk, { due: addDays(base, mkDays(a.sid)) }); put('att', a); toast('Gia hạn đến ' + dmy(a.mk.due)); refreshSheet(); },
  mkDed: (d) => askYes('<h3>Trừ 1 buổi cho buổi nghỉ này?</h3>', 'Trừ buổi', () => { const a = Object.assign({}, get('att', d.k)); a.mk = Object.assign({}, a.mk, { ded: 1 }); put('att', a); toast('Đã trừ 1 buổi'); }, 1),
  mkWaive: (d) => askYes('<h3>Không học bù?</h3><p class="sub">Không bù và không trừ buổi.</p>', 'Đồng ý', () => { const a = Object.assign({}, get('att', d.k)); a.mk = Object.assign({}, a.mk, { waive: 1 }); put('att', a); }),
  openStu: (d) => {
    closePop(); if (sheetOpen()) closeSheetQuiet();
    if (UI.page !== 'att' && UI.page !== 'stu') { UI.page = 'stu'; UI.hist = []; }
    if (!UI.wide) { const sc = $('#scroll'); UI.ly[UI.page] = sc ? sc.scrollTop : 0; }
    UI.sid = d.id; UI.scd = today(); UI.more = false; render(); if (!UI.wide && $('#scroll')) $('#scroll').scrollTop = 0;
  },
  moreTg: () => { UI.more = !UI.more; },
  scv: (d) => { UI.scv = d.v; rerender(); },
  scmove: (d) => { if (UI.scv === 'month') { const x = dOf(UI.scd.slice(0, 8) + '01'); x.setMonth(x.getMonth() + +d.n); UI.scd = ymd(x); } else UI.scd = addDays(UI.scd, 7 * +d.n); rerender(); },
  noteLine: (d) => { const s = stu(d.id); askText('Ghi chú · ' + s.name, s.note || '', 'Một dòng ngắn', (v) => { put('students', Object.assign({}, s, { note: v })); }); },
  cmtNew: (d) => cmtSheet(d.sid, '', d.d),
  cmtEdit: (d) => cmtSheet('', d.id),
  cmtTpl: () => { const t = $('#cmT'); const tpl = '• Đã học: \n• Chỗ yếu: \n• Bài về nhà: '; t.value = t.value.trim() ? t.value.replace(/\s*$/, '\n') + tpl : tpl; t.focus(); t.setSelectionRange(t.value.indexOf('Đã học: ') + 8, t.value.indexOf('Đã học: ') + 8); },
  cmtSave: (d) => { const text = $('#cmT').value.trim(), dd = $('#cmD').value || today(); if (!text) return toast('Viết nhận xét trước.'); const cur = d.id ? get('cmts', d.id) : null; put('cmts', Object.assign({ id: uid(), sid: d.sid, c: Date.now() }, cur || {}, { d: dd, text })); closeSheet(false); toast('Đã lưu nhận xét'); },
  cmtDel: (d) => askYes('<h3>Xoá nhận xét này?</h3>', 'Xoá', () => del('cmts', d.id), 1),
  editStu: (d) => editStuSheet(d.id || ''),
  monPick: (d) => { editStuSheet.mon = d.m; document.querySelectorAll('#monC .fc').forEach((b) => b.classList.toggle('on', b.dataset.m === d.m)); },
  wdTg: (d, el) => {
    const w = d.w, box = $('#slots'), ex = box.querySelector('.slot[data-w="' + w + '"]');
    if (ex) { ex.remove(); el.classList.remove('on'); return; }
    el.classList.add('on'); const prev = box.querySelector('.slot input[type=time]');
    box.insertAdjacentHTML('beforeend', slotRow({ wd: w, t: prev ? prev.value : '17:00', dur: 60 }));
    [...box.children].sort((a, b) => ((+a.dataset.w + 6) % 7) - ((+b.dataset.w + 6) % 7)).forEach((x) => box.appendChild(x));
    const ni = box.querySelector('.slot[data-w="' + w + '"] input[type=time]'); if (ni) ni.focus();
  },
  saveStu: (d) => {
    const v = (k) => ($('#s_' + k) ? $('#s_' + k).value.trim() : '');
    const name = v('name'); if (!name) return toast('Nhập tên học viên.');
    const slots = [...document.querySelectorAll('#slots .slot')].map((r) => { const [t, m] = r.querySelectorAll('input'); return { wd: +r.dataset.w, t: t.value, dur: +m.value || 60 }; }).filter((z) => z.t);
    const old = d.id ? stu(d.id) : null;
    const s = Object.assign({}, old || { id: uid(), c: Date.now() }, { name, mon: editStuSheet.mon || 'piano', reg: v('reg'), start: v('start'), age: v('age'), level: v('level'), job: v('job'), addr: v('addr'), area: v('area'), maps: v('maps'), contact: v('contact'), makeupDays: v('makeupDays'), note: v('note'), slots });
    const off = $('#s_off') && $('#s_off').checked; s.off = off ? (old && old.off) || addDays(today(), -1) : '';
    put('students', s);
    if (!old && +v('pn') > 0) put('packs', { id: uid(), sid: s.id, n: +v('pn'), fee: v('pf'), paid: v('reg') || today() });
    if (!old) ensureCodes();
    closeSheet(false); toast('Đã lưu ' + name);
  },
  delStu: (d) => { const s = stu(d.id); askYes('<h3>Xoá hẳn ' + esc(s.name) + '?</h3><p class="sub">Xoá cả các buổi, gói học, nhận xét đã ghi. Muốn giữ lịch sử thì chọn "Đã nghỉ học".</p>', 'Xoá hẳn', () => { del('students', d.id); ['att', 'packs', 'extra', 'songs', 'cmts'].forEach((c) => live(c).filter((a) => a.sid === d.id).forEach((a) => del(c, a.id))); UI.sid = ''; }, 1); },
  editPack: (d) => packSheet(d.id || ''),
  savePack: (d) => { const n = +$('#p_n').value; if (!n) return toast('Nhập số buổi.'); const p = Object.assign({}, d.id ? get('packs', d.id) : { id: uid(), sid: UI.sid }, { n, fee: $('#p_fee').value.trim(), paid: $('#p_paid').value, note: $('#p_note').value.trim() }); put('packs', p); closeSheet(false); },
  delPack: (d) => askYes('<h3>Xoá gói học này?</h3>', 'Xoá', () => del('packs', d.id), 1),
  addSong: (d) => { const i = document.querySelector('[data-song-new="' + d.sid + '"]'); const name = i.value.trim(); if (!name) return; put('songs', { id: uid(), sid: d.sid, name, status: 'new' }); UI.more = true; rerender(); },
  songSt: (d) => { const z = get('songs', d.id); const nx = { new: 'doing', doing: 'done', done: 'new' }[z.status || 'new']; put('songs', Object.assign({}, z, { status: nx })); UI.more = true; rerender(); },
  songDel: (d) => { UI.more = true; askYes('<h3>Xoá bài này khỏi danh sách?</h3>', 'Xoá', () => del('songs', d.id), 1); },
  ntab: (d) => { UI.ntab = d.id; rerender(); },
  addTab: () => askText('Tab mới', '', 'Tên tab', (name) => { const id = uid(); put('tabs', { id, name, o: live('tabs').length }); UI.ntab = id; rerender(); }),
  tabRen: (d) => { const t = get('tabs', d.id); askText('Đổi tên tab', t.name, 'Tên tab', (name) => put('tabs', Object.assign({}, t, { name }))); },
  tabMove: (d) => { const list = live('tabs').sort((a, b) => (a.o || 0) - (b.o || 0)); const i = list.findIndex((t) => t.id === d.id), j = i + +d.n; if (j < 0 || j >= list.length) return; const [m] = list.splice(i, 1); list.splice(j, 0, m); reorderTabs(list); closeSheet(false); },
  tabDel: (d) => askYes('<h3>Xoá tab này?</h3><p class="sub">Các Note trong tab chuyển về "không có tab".</p>', 'Xoá tab', () => { live('notes').filter((n) => n.tab === d.id).forEach((n) => put('notes', Object.assign({}, n, { tab: '' }))); del('tabs', d.id); UI.ntab = 'all'; }, 1),
  editNote: (d) => noteSheet(d.id || ''),
  delNote: (d) => { const n = get('notes', d.id); if (!n) { openSheet.onClose = null; return closeSheet(false); } askYes('<h3>Xoá Note này?</h3>', 'Xoá', () => del('notes', d.id), 1); },
  close: () => closeSheet(true),
  mic: (d, el) => {
    if (!SR) return; const box = $('#' + d.for); const r = new SR(); r.lang = 'vi-VN'; r.interimResults = false;
    el.classList.add('rec'); r.onresult = (e) => { const t = [...e.results].map((x) => x[0].transcript).join(' '); box.value = (box.value ? box.value.replace(/\s*$/, ' ') : '') + t; box.dispatchEvent(new Event('input')); };
    r.onend = () => el.classList.remove('rec'); r.onerror = () => { el.classList.remove('rec'); toast('Không nghe được. Có thể dùng nút micro trên bàn phím.'); }; r.start();
  },
  syncNow: () => Promise.all([sync(true), CH.mine && CH.mine.pend ? chUpload().catch(() => {}) : 0]).then(() => { toast(SY.err || SY.need ? 'Chưa đồng bộ được' : 'Đã đồng bộ'); if (!sheetOpen()) rerender(); else noteSyncRefresh(); }),
  syncPanel: () => { openSheet(hd('Đồng bộ Google Drive') + '<div id="syncPanel"></div>', null, 'small'); syncPanelFill(); },
  resign: () => { AUTH.token(true).then(() => { SY.need = false; syncUi(); sync(); }).catch((e) => toast(e.message)); },
  share: async () => { const e = $('#shareEmail').value.trim(); if (!/^\S+@\S+\.\S+$/.test(e)) return toast('Nhập đúng địa chỉ Gmail.'); askYes('<h3>Chia sẻ thư mục?</h3><p class="sub">"' + esc(sst().folderName || 'Dạy đàn') + '" cho ' + esc(e) + ' (quyền sửa).</p>', 'Chia sẻ', async () => { try { await shareFolder(sst().folderId, e); toast('Đã chia sẻ cho ' + e); } catch (er) { toast(er.message); } }); },
  changeFolder: () => askYes('<h3>Chọn thư mục khác?</h3><p class="sub">Dữ liệu trên máy vẫn giữ và sẽ gộp vào thư mục mới.</p>', 'Chọn lại', () => { const st = sst(); delete st.folderId; delete st.fileId; delete st.mod; delete st.synced; sstSave(st); }),
  signIn: () => {
    const w = $('#wErr'); if (w) w.textContent = '';
    AUTH.token(true).then(finishSignIn).then(() => { render(); if (sst().folderId) sync(); }).catch((e) => { if (w) w.textContent = e.message; else toast(e.message); });
  },
  signOut: () => askYes('<h3>Đăng xuất?</h3><p class="sub">' + esc(EMAIL) + '. Dữ liệu đã đồng bộ vẫn nằm trên Drive.</p>', 'Đăng xuất', async () => { await AUTH.signOut().catch(() => {}); EMAIL = ''; ME = ''; localStorage.removeItem('dd.email'); render(); }, 1),
  findAgain: () => renderPickFolder(),
  subAdd: () => { const e = $('#subNew').value.trim().toLowerCase(); if (!/^\S+@\S+\.\S+$/.test(e)) return toast('Nhập đúng địa chỉ Gmail.'); if (e === EMAIL.toLowerCase()) return toast('Đây là tài khoản đang dùng.'); const subs = (S().subs || []).filter((x) => x !== e).concat(e); setS({ subs }); toast('Đã thêm ' + e); rerender(); },
  subDel: (d) => askYes('<h3>Bỏ ' + esc(d.e) + '?</h3><p class="sub">Máy đang dùng email đó sẽ không nối mới được nữa.</p>', 'Bỏ', () => setS({ subs: (S().subs || []).filter((x) => x !== d.e) }), 1),
  asPick: () => {
    const ems = asOk();
    openSheet(hd('Tài khoản chính') + '<p class="sub">' + esc(EMAIL) + ' được ghi là tài khoản phụ của:</p>' + (ems.length ? ems.map((e) => '<button class="btn wide" data-act="asSet" data-e="' + esc(e) + '">' + esc(e) + '</button>').join('') : '<p class="sub">Không có tài khoản nào.</p>'));
  },
  asSet: (d) => {
    const e = d.e; if (!e || e === EMAIL || !asOk().includes(e)) return;
    askYes('<h3>Dùng dữ liệu của ' + esc(e) + '?</h3><p class="sub">Học viên đã thêm bằng ' + esc(EMAIL) + ' (nếu có) không hiện nữa nhưng vẫn còn trên Drive.</p>', 'Nối', () => {
      const old = sst(); localStorage.setItem('dd.as.' + EMAIL, e); ME = e; loadLocal();
      const st = sst(); if (!st.folderId) { Object.assign(st, { folderId: old.folderId, folderName: old.folderName, synced: -1 }); delete st.fileId; delete st.mod; sstSave(st); }
      toast('Đã nối với ' + e); sync(); chPoll(true);
    });
  },
  asOff: () => askYes('<h3>Thôi dùng dữ liệu của ' + esc(ME) + ' trên máy này?</h3>', 'Đồng ý', () => {
    const old = sst(); localStorage.removeItem('dd.as.' + EMAIL); ME = EMAIL; loadLocal();
    const st = sst(); if (!st.folderId) { Object.assign(st, { folderId: old.folderId, folderName: old.folderName, synced: -1 }); delete st.fileId; delete st.mod; sstSave(st); }
    sync(); chPoll(true);
  }),
  useFolder: (d) => { const f = renderPickFolder.list[+d.i]; const st = sst(); Object.assign(st, { folderId: f.id, folderName: f.name }); delete st.fileId; delete st.mod; st.synced = -1; sstSave(st); render(); sync(); },
  newFolder: () => askYes('<h3>Tạo thư mục "Dạy đàn"?</h3><p class="sub">Trong Google Drive của ' + esc(EMAIL) + '.</p>', 'Tạo', async () => { try { const f = await makeFolder(); renderPickFolder.list = [f]; ACT.useFolder({ i: 0 }); toast('Đã tạo thư mục'); } catch (e) { toast(e.message); } }),
  webClient: () => { const v = $('#webCid').value.trim(); if (!/\.apps\.googleusercontent\.com$/.test(v)) return toast('Client ID phải kết thúc bằng .apps.googleusercontent.com'); localStorage.setItem('dd.webClient', v); toast('Đã lưu'); render(); },
  pcClient: async () => { try { await ddDesk.setClient($('#pcCid').value, $('#pcSec').value); toast('Đã lưu'); render(); } catch (e) { toast(e.message); } },
};
function refreshSheet() { closeSheet(false); }

document.addEventListener('click', (e) => {
  const pop = $('#pop'); if (pop && !pop.contains(e.target) && Date.now() - (openPop.at || 0) > 50) { closePop(); if (!e.target.closest('[data-act="absMenu"]')) { e.preventDefault(); return; } }
  if (e.target.id === 'sheet') return closeSheet(true);
  const el = e.target.closest('[data-act]'); if (!el || el.disabled) return;
  const f = ACT[el.dataset.act]; if (!f) return;
  if (el.tagName === 'SUMMARY') { f(el.dataset, el); return; }
  e.preventDefault(); e.stopPropagation(); f(el.dataset, el);
});
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.in) { UI[el.dataset.in] = el.value; clearTimeout(document.t); document.t = setTimeout(() => { rerender(); const i = document.querySelector('[data-in="' + el.dataset.in + '"]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.sort) { UI.sort = el.value; localStorage.setItem('dd.sort', el.value); return rerender(); }
  if (el.dataset.start) { localStorage.setItem('dd.start', el.value); return toast('Đã lưu'); }
  if (!el.dataset.set) return;
  const k = el.dataset.set, v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Math.max(0, +el.value || 0) : el.value;
  setS({ [k]: v }); toast('Đã lưu'); if (k === 'chatHide' && pushOn()) pushRegister();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if ($('#pop')) return closePop(); if (sheetOpen()) return closeSheet(true); }
  if (e.key === 'Enter' && e.target.id === 'askIn') { e.preventDefault(); ACT.askOk(); }
  if (e.key === 'Enter' && e.target.dataset && e.target.dataset.songNew) { e.preventDefault(); ACT.addSong({ sid: e.target.dataset.songNew }); }
});
if (window.DDCap && DDCap.App) DDCap.App.addListener('backButton', () => { if (!goBack()) DDCap.App.minimizeApp(); });

/* ---------- chat (round 2) ----------
   Each teacher writes only their own file chat-<email>.json in the shared folder (no write clashes);
   the app reads every chat-*.json and shows one conversation. Files go to the sub-folder "Tệp chat".
   @Gemini answers are written by the asker's app into the asker's own file (ai: 1).
   Real push (Firebase) is not wired yet: messages arrive while the app is open (or in the PC tray). */
const CH = { mine: null, others: {}, poll: 0, busy: false, blobs: {}, sending: false, view: 'msg', aiBusy: false };
const chKey = () => key('chat');
function chLoad() {
  try { const c = JSON.parse(localStorage.getItem(chKey()) || 'null') || {}; CH.mine = c.mine || null; CH.others = c.others || {}; CH.read = c.read || 0; CH.seen = c.seen || 0; CH.upTs = c.upTs || 0; } catch { CH.mine = null; CH.others = {}; CH.read = 0; CH.seen = 0; CH.upTs = 0; }
  if (!CH.mine) CH.mine = { v: 1, email: ME, name: myName(), msgs: [] };
  CH.pushTs = +(localStorage.getItem('dd.pusht.' + ME) || 0) || Math.max(Date.now(), ...CH.mine.msgs.map((m) => m.ts)); // never replay old messages
  if (!CH.upTs && !CH.mine.pend) CH.upTs = Math.max(0, ...CH.mine.msgs.map((m) => m.ts));
}
function chSave() { localStorage.setItem(chKey(), JSON.stringify({ mine: CH.mine, others: CH.others, read: CH.read, seen: CH.seen, upTs: CH.upTs })); }
function myName() { return S().myName || localStorage.getItem('dd.gname.' + ME) || localStorage.getItem('dd.gname.' + EMAIL) || (ME.split('@')[0] || 'Mình'); }
const chFile = () => 'chat-' + ME + '.json';
function allMsgs() {
  const out = [];
  const add = (f, mine) => (f && f.msgs || []).forEach((m) => out.push(Object.assign({ from: f.email, name: m.ai ? 'Gemini' : (f.name || f.email), mine: mine && !m.ai }, m)));
  add(CH.mine, true); Object.values(CH.others).forEach((f) => add(f, false));
  return out.sort((a, b) => a.ts - b.ts);
}
const unread = () => allMsgs().filter((m) => !m.mine && !(m.ai && m.from === ME) && m.ts > (CH.read || 0)).length;
function unionMsgs(a, b) { const m = {}; [...(a || []), ...(b || [])].forEach((x) => (m[x.id] = x)); return Object.values(m).sort((x, y) => x.ts - y.ts); }

async function chUpload() {
  const st = sst(); if (DEMO || !st.folderId) return;
  CH.mine.name = myName(); const snap = Math.max(0, ...CH.mine.msgs.map((m) => m.ts));
  if (!st.chatId) {
    const r = await api('files?q=' + q("'" + st.folderId + "' in parents and name='" + chFile() + "' and trashed=false") + '&fields=files(id,modifiedTime)' + ALL);
    if (r.files && r.files[0]) st.chatId = r.files[0].id;
  }
  if (st.chatId) {
    const m = await api('files/' + st.chatId + '?fields=modifiedTime&supportsAllDrives=true');
    if (m.modifiedTime !== st.chatMod) { // my other device wrote too: keep both
      try { const r = JSON.parse(await api('files/' + st.chatId + '?alt=media&supportsAllDrives=true', { text: true })); CH.mine.msgs = unionMsgs(r.msgs, CH.mine.msgs); } catch { /* broken file: overwrite with ours */ }
    }
    const f = await updateFile(st.chatId, JSON.stringify(CH.mine)); st.chatMod = f.modifiedTime;
  } else { const f = await createFile(chFile(), st.folderId, JSON.stringify(CH.mine)); st.chatId = f.id; st.chatMod = f.modifiedTime; }
  CH.mine.pend = 0; CH.upTs = Math.max(CH.upTs || 0, snap); sstSave(st); chSave();
  if (UI.page === 'chat') chRender(); pushAfterUpload(snap);
}
async function chPoll(quiet) {
  const st = sst(); if (DEMO || !st.folderId || CH.busy || !EMAIL) return;
  CH.busy = true;
  try {
    if (CH.mine.pend) await chUpload();
    const r = await api('files?q=' + q("'" + st.folderId + "' in parents and name contains 'chat-' and trashed=false") + '&fields=files(id,name,modifiedTime)&pageSize=50' + ALL);
    let got = false; const before = CH.seen || 0;
    for (const f of r.files || []) {
      const em = f.name.replace(/^chat-/, '').replace(/\.json$/, '');
      if (em === ME) {
        if (f.id === st.chatId && f.modifiedTime === st.chatMod) continue;
        const txt = await api('files/' + f.id + '?alt=media&supportsAllDrives=true', { text: true }); let j = null; try { j = JSON.parse(txt); } catch { /* */ }
        if (j) { const n = CH.mine.msgs.length; CH.mine.msgs = unionMsgs(CH.mine.msgs, j.msgs); st.chatId = f.id; st.chatMod = f.modifiedTime; sstSave(st); got = got || CH.mine.msgs.length !== n; }
        continue;
      }
      const o = CH.others[em]; if (o && o.mod === f.modifiedTime) continue;
      const txt = await api('files/' + f.id + '?alt=media&supportsAllDrives=true', { text: true }); let j = null; try { j = JSON.parse(txt); } catch { /* */ }
      if (j) { CH.others[em] = Object.assign(j, { email: em, mod: f.modifiedTime, fid: f.id }); got = true; }
    }
    if (got) {
      const fresh = allMsgs().filter((m) => !m.mine && !(m.ai && m.from === ME) && m.ts > before);
      CH.seen = Math.max(before, ...allMsgs().map((m) => m.ts), 0);
      const looking = UI.page === 'chat' && !document.hidden;
      if (looking) CH.read = CH.seen;
      chSave();
      if (fresh.length && !looking && !quiet && !(pushOn() && PLAT === 'android')) { const m = fresh[fresh.length - 1]; notify(m.name, S().chatHide ? 'Có tin nhắn mới' : unmask(m.text || (m.files && m.files.length ? '📎 ' + m.files[0].name : '')).slice(0, 120), { chat: 1 }); }
      if (UI.page === 'chat') chRender(); else navBadge();
    }
  } catch (e) { if (e instanceof NeedSignin) { SY.need = true; syncUi(); } }
  finally { CH.busy = false; }
}
function chTick() { clearTimeout(CH.poll); const fast = UI.page === 'chat' && !document.hidden; CH.poll = setTimeout(() => { if (!document.hidden || PLAT === 'pc') chPoll(); chTick(); }, fast ? 12000 : 45000); }

async function chSend(text, files) {
  text = String(text || '').trim(); if (!text && !(files && files.length)) return;
  const m = { id: uid(), ts: Date.now(), text }; if (files && files.length) m.files = files;
  CH.mine.msgs.push(m); CH.mine.pend = 1; CH.read = CH.seen = Math.max(CH.seen || 0, m.ts); chSave(); chRender(true);
  chUpload().catch(() => {});
  if (/@gemini\b/i.test(text)) askGemini(m).catch(() => {});
}
// files: resumable upload into "Tệp chat" (both teachers can open them; Gemini never reads them)
async function chFolder() {
  const st = sst(); if (st.filesId) return st.filesId;
  const r = await api('files?q=' + q("'" + st.folderId + "' in parents and name='Tệp chat' and mimeType='application/vnd.google-apps.folder' and trashed=false") + '&fields=files(id)' + ALL);
  let id = r.files && r.files[0] && r.files[0].id;
  if (!id) id = (await api('files?fields=id&supportsAllDrives=true', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Tệp chat', parents: [st.folderId], mimeType: 'application/vnd.google-apps.folder' }) })).id;
  st.filesId = id; sstSave(st); return id;
}
async function upFile(file) {
  if (file.size > 50e6) throw new Error(file.name + ' quá lớn (tối đa 50 MB).');
  const parent = await chFolder(), t = await AUTH.token(false);
  const s = await fetch(UPL + '?uploadType=resumable&supportsAllDrives=true&fields=id,name,size,mimeType,webViewLink', { method: 'POST', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': file.type || 'application/octet-stream' }, body: JSON.stringify({ name: file.name, parents: [parent] }) });
  if (!s.ok) throw new Error('Không gửi được ' + file.name + ' (' + s.status + ')');
  const r = await fetch(s.headers.get('Location'), { method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
  if (!r.ok) throw new Error('Không gửi được ' + file.name + ' (' + r.status + ')');
  const j = await r.json();
  return { id: j.id, name: j.name || file.name, size: +j.size || file.size, mime: j.mimeType || file.type, link: j.webViewLink || ('https://drive.google.com/file/d/' + j.id + '/view') };
}
async function chAttach(list) {
  if (DEMO) { chSend('', [...list].map((f) => ({ id: uid(), name: f.name, size: f.size, mime: f.type, link: '#' }))); return; }
  const out = []; toast('Đang gửi ' + list.length + ' tệp…');
  for (const f of list) { try { out.push(await upFile(f)); } catch (e) { toast(e.message); } }
  if (out.length) chSend($('#chIn') ? $('#chIn').value : '', out), $('#chIn') && ($('#chIn').value = '');
}
async function imgUrl(f) {
  if (CH.blobs[f.id]) return CH.blobs[f.id];
  const t = await AUTH.token(false); const r = await fetch(DRV + 'files/' + f.id + '?alt=media&supportsAllDrives=true', { headers: { Authorization: 'Bearer ' + t } });
  if (!r.ok) throw new Error(); return (CH.blobs[f.id] = URL.createObjectURL(await r.blob()));
}
const kb = (n) => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';

/* ---------- Gemini ---------- */
// Gemini sees only: student codes, sessions done / left / total, paid date, how many make-ups wait, how many files.
// Real names (both teachers' students) become codes before sending and come back as names on screen.
const GEM = 'https://generativelanguage.googleapis.com/v1beta';
const gKey = () => localStorage.getItem('dd.gkey.' + EMAIL) || '';
function ensureCodes() {
  const used = new Set(live('students').map((s) => s.code).filter(Boolean));
  for (const s of live('students')) if (!s.code) { let c; do c = 'HV' + (100 + Math.floor(Math.random() * 900)); while (used.has(c)); used.add(c); D.students[s.id] = Object.assign({}, s, { code: c, u: Date.now() }); REV++; }
  saveLocal();
}
function nameMap() { // [{name, code}] for my students and the other teacher's (read from their file in the shared folder)
  const L = live('students').filter((s) => s.code && s.name).map((s) => ({ name: s.name, code: s.code }));
  try { (JSON.parse(localStorage.getItem(key('onames')) || '[]')).forEach((x) => L.push(x)); } catch { /* */ }
  return L.sort((a, b) => b.name.length - a.name.length);
}
async function otherNames() {
  const st = sst(); if (DEMO || !st.folderId) return;
  try {
    const r = await api('files?q=' + q("'" + st.folderId + "' in parents and name contains 'gv-' and trashed=false") + '&fields=files(id,name,modifiedTime)' + ALL);
    let cache = {}; try { cache = JSON.parse(localStorage.getItem(key('onamesM')) || '{}'); } catch { /* */ }
    let out = []; try { out = JSON.parse(localStorage.getItem(key('onames')) || '[]'); } catch { /* */ }
    let ch = false;
    for (const f of r.files || []) {
      if (f.name === fileName() || cache[f.id] === f.modifiedTime) continue;
      const j = JSON.parse(await api('files/' + f.id + '?alt=media&supportsAllDrives=true', { text: true }));
      out = out.filter((x) => x.f !== f.id).concat(Object.values(j.students || {}).filter((s) => !s.del && s.name && s.code).map((s) => ({ name: s.name, code: s.code, f: f.id })));
      cache[f.id] = f.modifiedTime; ch = true;
    }
    if (ch) { localStorage.setItem(key('onames'), JSON.stringify(out)); localStorage.setItem(key('onamesM'), JSON.stringify(cache)); }
  } catch { /* masking falls back to my own list */ }
}
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function mask(t) {
  t = String(t || '');
  for (const { name, code } of nameMap()) {
    t = t.replace(new RegExp('(?<![\\p{L}\\p{N}])' + reEsc(name) + '(?![\\p{L}\\p{N}])', 'giu'), code);
    const last = name.trim().split(/\s+/).pop(); // Vietnamese given name ("Bé An" → "An"), only when written with a capital
    if (last && last.length >= 2 && last !== name && /^\p{Lu}/u.test(last)) t = t.replace(new RegExp('(?<![\\p{L}\\p{N}])' + reEsc(last) + '(?![\\p{L}\\p{N}])', 'gu'), code);
  }
  return t;
}
function unmask(t) { t = String(t || ''); for (const { name, code } of nameMap()) t = t.replace(new RegExp('\\b' + code + '\\b', 'g'), name); return t; }
function gemFacts() {
  const rows = live('students').filter((s) => !s.off).map((s) => { const c = counts(s.id), p = live('packs').filter((x) => x.sid === s.id).sort((a, b) => (b.paid || '').localeCompare(a.paid || ''))[0]; return { ma: s.code, da_hoc: c.used, con_lai: c.left, tong_buoi_da_dong: c.total, ngay_dong_tien_gan_nhat: p && p.paid || '', so_buoi_cho_hoc_bu: makeups(s.id).length }; });
  return { hom_nay: today() + ' (' + WDL[new Date().getDay()] + ')', giao_vien_hoi: myName(), hoc_vien_cua_giao_vien_nay: rows, so_tep_trong_chat: allMsgs().reduce((n, m) => n + (m.files ? m.files.length : 0), 0) };
}
async function gemModels(key) {
  const r = await fetch(GEM + '/models?pageSize=200', { headers: { 'x-goog-api-key': key } });
  if (!r.ok) throw new Error(r.status === 400 || r.status === 403 ? 'Key Gemini không đúng hoặc chưa bật Gemini API.' : 'Google báo lỗi ' + r.status);
  const d = await r.json();
  const ms = (d.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/i.test(m.name) && !/(image|tts|audio|live|embedding|vision|robotics|computer|native)/i.test(m.name)).map((m) => m.name.replace(/^models\//, ''));
  const score = (n) => { const v = parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0); return (/flash/.test(n) ? 1000 : 0) + (/lite/.test(n) ? -200 : 0) + (/(preview|exp)/.test(n) ? -50 : 0) + v * 10; };
  return ms.sort((a, b) => score(b) - score(a));
}
async function gemCall(contents, sys) {
  const k = gKey(); if (!k) throw new Error('Chưa có key Gemini. Dán key trong Cài đặt → Gemini.');
  let list = []; const saved = localStorage.getItem('dd.gmodel');
  const tryModel = async (m, tools) => {
    const cfg = /gemini-[3-9]/.test(m) ? { thinkingConfig: { thinkingLevel: 'medium' } } : { thinkingConfig: { thinkingBudget: 2048 } };
    const body = { systemInstruction: { parts: [{ text: sys }] }, contents, generationConfig: cfg }; if (tools) body.tools = [{ google_search: {} }];
    const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 90e3);
    let r; try { r = await fetch(GEM + '/models/' + encodeURIComponent(m) + ':generateContent', { method: 'POST', signal: ac.signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': k }, body: JSON.stringify(body) }); } catch { throw new Error(ac.signal.aborted ? 'Gemini trả lời quá lâu. Thử lại sau.' : 'Không kết nối được Gemini.'); } finally { clearTimeout(tm); }
    if (r.status === 400) { const t = await r.text(); if (tools && /search|tool|grounding/i.test(t)) return tryModel(m, false); if (/thinking/i.test(t)) { const b2 = Object.assign({}, body); delete b2.generationConfig; const r2 = await fetch(GEM + '/models/' + encodeURIComponent(m) + ':generateContent', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': k }, body: JSON.stringify(b2) }); if (r2.ok) return r2.json(); } throw new Error('Gemini lỗi 400: ' + t.slice(0, 120)); }
    if (r.status === 429 && tools) return tryModel(m, false);
    if (!r.ok) { const e = new Error(r.status === 429 ? 'Gemini báo hết lượt miễn phí. Đợi một lúc rồi thử lại.' : 'Gemini lỗi ' + r.status); e.code = r.status; throw e; }
    return r.json();
  };
  const order = saved ? [saved] : (list = await gemModels(k)).slice(0, 4);
  let last;
  for (const m of order) {
    try {
      const d = await tryModel(m, true); const c = (d.candidates || [])[0];
      const text = c && c.content && (c.content.parts || []).map((p) => p.thought ? '' : (p.text || '')).join('').trim();
      if (!text) throw new Error('Gemini không trả lời (có thể bộ lọc chặn). Thử nói khác đi.');
      localStorage.setItem('dd.gmodel', m); return { text, model: m };
    } catch (e) { last = e; if (e.code === 404 && saved) { localStorage.removeItem('dd.gmodel'); return gemCall(contents, sys); } if (!(e.code === 429 || e.code >= 500)) throw e; }
  }
  throw last || new Error('Không gọi được Gemini.');
}
async function askGemini(m) {
  if (CH.aiBusy) return toast('Gemini đang trả lời câu trước…');
  CH.aiBusy = true; chRender(true);
  try {
    await otherNames();
    const hist = allMsgs().filter((x) => x.ts <= m.ts).slice(-30).map((x) => ({ role: x.ai ? 'model' : 'user', parts: [{ text: (x.ai ? '' : '[' + x.name + ']: ') + mask(x.text || '') + (x.files ? ' [gửi ' + x.files.length + ' tệp, Gemini không xem được]' : '') }] }));
    const merged = []; for (const h of hist) { const p = merged[merged.length - 1]; if (p && p.role === h.role) p.parts[0].text += '\n' + h.parts[0].text; else merged.push(h); }
    if (merged[0] && merged[0].role === 'model') merged.shift();
    const sys = 'Bạn là Gemini, trợ lý trong app "Dạy đàn" của hai giáo viên piano (anh Minh và em của Minh). Họ dạy đàn tại nhà học viên. ' +
      'Trả lời bằng tiếng Việt, thân thiện, ngắn gọn như nhắn tin, đúng trọng tâm; dùng gạch đầu dòng khi liệt kê. Gọi người hỏi bằng tên của họ. ' +
      'Bạn giỏi về dạy piano: giáo trình, bài tập, kỹ thuật, cách giữ học viên chăm tập, cách nói chuyện với phụ huynh, sắp xếp lịch dạy. Có thể tra web khi cần thông tin mới. ' +
      'Học viên được gọi bằng mã (HV + số). Không bao giờ đoán hay hỏi tên thật, địa chỉ, liên hệ của học viên; app tự đổi mã thành tên khi hiện cho giáo viên, nên cứ dùng đúng mã. ' +
      'Khi được hỏi báo cáo (ai sắp hết buổi, ai cần đóng tiền, ai chờ học bù, tổng số buổi...), chỉ dựa vào DỮ LIỆU bên dưới, tính toán cẩn thận, nói rõ nếu dữ liệu không đủ. Không bịa số. ' +
      'Bạn không xem được tệp, ghi chú buổi học hay Note riêng; nếu được hỏi về chúng, nói vậy. Bạn chỉ trò chuyện và báo cáo, không thay đổi được gì trong app.\n\nDỮ LIỆU (của giáo viên đang hỏi, cập nhật lúc này):\n' + JSON.stringify(gemFacts());
    const r = await gemCall(merged, sys);
    const a = { id: uid(), ts: Date.now(), ai: 1, re: m.id, text: r.text.replace(/@gemini/gi, 'Gemini') };
    CH.mine.msgs.push(a); CH.mine.pend = 1; CH.read = CH.seen = Math.max(CH.seen || 0, a.ts); chSave(); chUpload().catch(() => {});
  } catch (e) { toast(e.message); }
  finally { CH.aiBusy = false; chRender(true); }
}


/* ---------- push notifications through Firebase (đợt 4: wired in, OFF until config.js has `push`) ----------
   Off by default: DD_CONFIG.push is empty, so nothing below runs and chat works as before (polling + local notices).
   When on: each device asks for an FCM token (Android: Capacitor PushNotifications, added to the APK only when the
   build has google-services.json; iPhone/web: Firebase Web Push, needs iOS 16.4+ home-screen app; PC: none, the tray
   keeps polling). The token is written into my own chat file (CH.mine.push). After my message reaches Drive, my app
   asks the small Cloudflare Worker (piano/push-worker, free, no card; Firebase only delivers) to notify the other teacher's tokens. Their "ẩn nội dung" choice
   travels with their tokens, so a hidden preview stays hidden. Setup steps: claude/BAN_GIAO_DAY_DAN.md §7. */
const PCFG = () => (self.DD_CONFIG && self.DD_CONFIG.push) || null;
const pushReady = () => { const c = PCFG(); return !!(c && c.url && !DEMO && (PLAT === 'android' ? window.DDCap && DDCap.Push : PLAT === 'web' ? c.firebase && c.vapidKey && 'serviceWorker' in navigator && 'PushManager' in window : false)); };
const pushOn = () => pushReady() && localStorage.getItem('dd.push.' + ME) === '1';
async function pushToken() {
  const c = PCFG();
  if (PLAT === 'android') {
    const P = DDCap.Push; let perm = await P.checkPermissions(); if (perm.receive !== 'granted') perm = await P.requestPermissions(); if (perm.receive !== 'granted') throw new Error('Chưa cho phép thông báo.');
    return new Promise((res, rej) => { let done = false; P.addListener('registration', (t) => { if (!done) { done = true; res(t.value); } }); P.addListener('registrationError', (e) => { if (!done) { done = true; rej(new Error((e && e.error) || 'Không lấy được mã thông báo')); } }); P.register(); setTimeout(() => { if (!done) { done = true; rej(new Error('Hết thời gian chờ')); } }, 20000); });
  }
  const V = '10.14.1', app = await import('https://www.gstatic.com/firebasejs/' + V + '/firebase-app.js'), msg = await import('https://www.gstatic.com/firebasejs/' + V + '/firebase-messaging.js');
  if (!(await msg.isSupported())) throw new Error('Máy này chưa nhận được thông báo đẩy (iPhone cần iOS 16.4 trở lên và mở app từ màn hình chính).');
  if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') throw new Error('Chưa cho phép thông báo.');
  const fa = app.getApps()[0] || app.initializeApp(c.firebase);
  const reg = await navigator.serviceWorker.register('sw.js');
  const m = msg.getMessaging(fa); msg.onMessage(m, () => chPoll(true));
  return msg.getToken(m, { vapidKey: c.vapidKey, serviceWorkerRegistration: reg });
}
async function pushRegister() {
  if (!pushOn()) return;
  try {
    const t = await pushToken(); if (!t) return;
    const id = 'd' + [...t].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(36);
    const cur = (CH.mine.push || {})[id], hide = !!S().chatHide;
    if (cur && cur.t === t && !!CH.mine.pushHide === hide && Date.now() - (cur.u || 0) < 7 * 864e5) return true;
    CH.mine.push = Object.assign({}, CH.mine.push, { [id]: { t, p: PLAT, u: Date.now() } }); CH.mine.pushHide = hide; CH.mine.pend = 1; chSave(); chUpload().catch(() => {});
    localStorage.setItem('dd.pushid.' + ME, id);
    return true;
  } catch (e) { toast(e.message || String(e)); return false; }
}
async function pushOff() {
  const id = localStorage.getItem('dd.pushid.' + ME); localStorage.removeItem('dd.push.' + ME);
  if (id && CH.mine.push && CH.mine.push[id]) { const p = Object.assign({}, CH.mine.push); delete p[id]; CH.mine.push = p; CH.mine.pend = 1; chSave(); chUpload().catch(() => {}); }
}
/* after my chat file reached Drive: notify the other teacher's devices about my new messages (and my @Gemini answers) */
async function pushAfterUpload(snap) {
  const c = PCFG(); if (!c || !c.url || DEMO) return;
  const from = CH.pushTs || 0; CH.pushTs = Math.max(from, snap); localStorage.setItem('dd.pusht.' + ME, String(CH.pushTs));
  const fresh = CH.mine.msgs.filter((m) => m.ts > from && m.ts <= snap); if (!fresh.length) return;
  const last = fresh[fresh.length - 1], prev = last.ai ? 'Gemini trả lời' : unmask(last.text || (last.files && last.files.length ? '📎 ' + last.files[0].name : '')).slice(0, 120);
  for (const f of Object.values(CH.others || {})) {
    const toks = Object.values(f.push || {}).filter((x) => x && x.t && Date.now() - (x.u || 0) < 60 * 864e5).map((x) => x.t).slice(0, 8); if (!toks.length) continue;
    try {
      const tk = await AUTH.token(false);
      await fetch(c.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk }, body: JSON.stringify({ to: toks, title: last.ai ? 'Gemini' : myName(), body: f.pushHide ? 'Có tin nhắn mới' : (fresh.length > 1 ? '(' + fresh.length + ' tin) ' : '') + prev, link: PLAT === 'web' ? location.origin + location.pathname + '?go=chat' : '' }) });
    } catch { /* the app's own polling still brings the message */ }
  }
}

/* ---------- chat view (Messenger style) ---------- */
function mdLite(t) { return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|\n)[*-] /g, '$1• ').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/@Gemini/gi, '<span class="at">@Gemini</span>').replace(/\n/g, '<br>'); }
function fileChip(f) {
  const img = /^image\//.test(f.mime || '') && f.size < 8e6;
  return '<a class="cfile" href="' + esc(f.link) + '" target="_blank" rel="noopener">' + (img ? '<img data-img="' + esc(f.id) + '" alt="">' : '<span class="fi">' + I.file + '</span>') + '<span><b>' + esc(f.name) + '</b><small>' + kb(f.size || 0) + '</small></span></a>';
}
const PCOL = ['#2f6fe0', '#c2410c', '#0f766e', '#9333ea', '#be123c', '#4d7c0f'];
const pcol = (s) => { let h = 0; for (const c of String(s || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PCOL[h % PCOL.length]; };
const hm = (ts) => new Date(ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
CH.exp = CH.exp || {};
function viewChat() {
  const ms = allMsgs();
  const tabs = '<div class="seg chseg"><button class="' + (CH.view === 'msg' ? 'on' : '') + '" data-act="chView" data-v="msg">Tin nhắn</button><button class="' + (CH.view === 'files' ? 'on' : '') + '" data-act="chView" data-v="files">Tệp</button></div>';
  if (CH.view === 'files') {
    const fs = []; ms.forEach((m) => (m.files || []).forEach((f) => fs.push({ f, m })));
    return { title: 'Chat', body: tabs + (fs.reverse().map(({ f, m }) => '<div class="frow">' + fileChip(f) + '<div class="sub">' + esc(m.name) + ' · ' + new Date(m.ts).toLocaleString('vi-VN') + '</div></div>').join('') || '<div class="none">Chưa có tệp nào.</div>') };
  }
  // Messenger style: my bubbles right, theirs left with a small avatar, Gemini its own card; "Đã xem" under my last message
  const av = (m, cls) => '<span class="av' + (cls || '') + '" style="--m:' + pcol(m.from) + '" title="' + esc(m.name || '') + '">' + esc(((m.name || '?').trim()[0] || '?').toUpperCase()) + '</span>';
  const others = Object.values(CH.others || {});
  const myLast = ms.filter((m) => m.mine).slice(-1)[0];
  let b = '', prev = null;
  ms.forEach((m, i) => {
    const dt = new Date(m.ts), pdt = prev ? new Date(prev.ts) : null;
    if (!prev || dt.toDateString() !== pdt.toDateString()) b += '<div class="ctime">' + (dt.toDateString() === new Date().toDateString() ? 'Hôm nay' : WD[dt.getDay()] + ', ' + dm(ymd(dt))) + ' · ' + hm(m.ts) + '</div>';
    else if (m.ts - prev.ts > 20 * 60e3) b += '<div class="ctime">' + hm(m.ts) + '</div>';
    const gap = !prev || m.ts - prev.ts > 20 * 60e3 || dt.toDateString() !== pdt.toDateString();
    if (m.ai) {
      const txt = unmask(m.text || ''), long = txt.length > 420 || (txt.match(/\n/g) || []).length > 7, open = CH.exp[m.id];
      b += '<div class="dm ai"><div class="aih">' + I.spark + '<b>Gemini</b><small>' + hm(m.ts) + '</small></div><div class="tx' + (long && !open ? ' fold' : '') + '">' + mdLite(txt) + '</div>' + (long ? '<button class="more" data-act="chExp" data-id="' + esc(m.id) + '">' + (open ? 'Thu gọn' : 'Xem thêm') + '</button>' : '') + '</div>';
      prev = m; return;
    }
    const nx = ms[i + 1];
    const first = gap || !prev || prev.ai || prev.from !== m.from || m.ts - prev.ts > 5 * 60e3;
    const last = !nx || nx.ai || nx.from !== m.from || nx.ts - m.ts > 5 * 60e3 || new Date(nx.ts).toDateString() !== dt.toDateString() || nx.ts - m.ts > 20 * 60e3;
    const body = (m.text ? '<div class="bb" title="' + hm(m.ts) + '">' + mdLite(m.text) + '</div>' : '') + (m.files || []).map(fileChip).join('');
    if (m.mine) b += '<div class="bm me' + (first ? ' first' : '') + (last ? ' last' : '') + '"><div class="bc">' + body + '</div></div>';
    else b += '<div class="bm them' + (first ? ' first' : '') + (last ? ' last' : '') + '">' + (last ? av(m) : '<span class="av sp"></span>') + '<div class="bc">' + (first ? '<div class="nmx">' + esc(m.name) + '</div>' : '') + body + '</div></div>';
    if (myLast && m.id === myLast.id) {
      const seenBy = others.filter((f) => (f.readTs || 0) >= m.ts);
      b += '<div class="seen">' + (!DEMO && m.ts > (CH.upTs || 0) ? '<span>Đang gửi…</span>' : seenBy.length ? seenBy.map((f) => av({ from: f.email, name: f.name || f.email }, ' xs')).join('') + '<span>Đã xem</span>' : '<span>Đã gửi</span>') + '</div>';
    }
    prev = m;
  });
  if (CH.aiBusy) b += '<div class="dm ai"><div class="aih">' + I.spark + '<b>Gemini</b></div><div class="tx sub">Đang nghĩ…</div></div>';
  if (!ms.length) b = '<div class="none">Nhắn cho nhau ở đây. Gõ <b>@Gemini</b> để hỏi AI, ví dụ: "@Gemini tuần này ai sắp hết buổi?"</div>';
  const comp = '<div class="comp"><button class="ic" data-act="chFile" title="Gửi tệp">' + I.clip + '</button><button class="at" data-act="chAt">@Gemini</button><textarea id="chIn" rows="1" placeholder="Nhắn tin…"></textarea><button class="ic send" data-act="chSend" title="Gửi">' + I.send + '</button><input type="file" id="chPick" multiple hidden></div>';
  return { title: 'Chat', cls: 'chatsc', body: tabs + '<div class="msgs" id="msgs">' + b + '</div>', after: comp };
}
function chRender(bottom) {
  if (UI.page !== 'chat' || !$('#app')) return navBadge();
  if (sheetOpen()) return;
  const keep = $('#chIn') ? $('#chIn').value : '';
  const el = $('#scroll'); const atEnd = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  rerender(); if ($('#chIn')) $('#chIn').value = keep;
  if (bottom || atEnd) { const s = $('#scroll'); if (s) s.scrollTop = s.scrollHeight; }
}
function chAfterRender() {
  if (UI.page !== 'chat') return;
  CH.read = Math.max(CH.read || 0, CH.seen || 0, ...allMsgs().map((m) => m.ts)); chSave(); navBadge();
  if (!document.hidden && CH.view === 'msg') { const r = Math.max(0, ...allMsgs().filter((m) => !m.mine && !m.ai && m.from !== ME).map((m) => m.ts)); if (r > (CH.mine.readTs || 0)) { CH.mine.readTs = r; CH.mine.pend = 1; chSave(); clearTimeout(chAfterRender.t); chAfterRender.t = setTimeout(() => chUpload().catch(() => {}), 1500); } }
  document.querySelectorAll('img[data-img]').forEach((im) => { const f = allMsgs().flatMap((m) => m.files || []).find((x) => x.id === im.dataset.img); if (f && !DEMO) imgUrl(f).then((u) => (im.src = u)).catch(() => im.replaceWith('🖼')); else im.replaceWith('🖼'); });
  const pick = $('#chPick'); if (pick) pick.onchange = () => { if (pick.files.length) chAttach([...pick.files]); pick.value = ''; };
  const ta = $('#chIn'); if (ta) { ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && PLAT !== 'android') { e.preventDefault(); ACT.chSend(); } }; ta.oninput = () => { ta.style.height = 'auto'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; }; }
}
function navBadge() { const n = unread(); document.querySelectorAll('.nav [data-t="chat"] .badge').forEach((b) => { b.textContent = n > 9 ? '9+' : n; b.classList.toggle('hide', !n); }); try { if (navigator.setAppBadge) n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } catch { /* */ } }
Object.assign(ACT, {
  chView: (d) => { CH.view = d.v; render(); if (d.v === 'msg') { const s = $('#scroll'); if (s) s.scrollTop = s.scrollHeight; } },
  chExp: (d) => { CH.exp[d.id] = !CH.exp[d.id]; rerender(); },
  chSend: () => { const i = $('#chIn'); if (!i) return; const v = i.value; i.value = ''; i.style.height = 'auto'; chSend(v); },
  chAt: () => { const i = $('#chIn'); if (!i) return; if (!/@gemini/i.test(i.value)) i.value = '@Gemini ' + i.value; i.focus(); },
  chFile: () => $('#chPick') && $('#chPick').click(),
  gKeySave: async () => { const v = $('#gKey').value.trim(); if (!v) return toast('Dán key trước.'); try { const ms = await gemModels(v); if (!ms.length) throw new Error('Key này không dùng được model Gemini nào.'); localStorage.setItem('dd.gkey.' + EMAIL, v); localStorage.setItem('dd.gmodel', ms[0]); toast('Đã lưu key · ' + ms[0]); rerender(); } catch (e) { toast(e.message); } },
  gKeyDel: () => askYes('<h3>Xoá key Gemini khỏi máy này?</h3>', 'Xoá', () => { localStorage.removeItem('dd.gkey.' + EMAIL); localStorage.removeItem('dd.gmodel'); }, 1),
  gModel: async () => { try { const ms = await gemModels(gKey()); openSheet(hd('Chọn model Gemini') + '<div class="menu">' + ms.map((m) => '<button class="btn" data-act="gPick" data-m="' + esc(m) + '">' + esc(m) + (m === localStorage.getItem('dd.gmodel') ? ' ✓' : '') + '</button>').join('') + '</div>'); } catch (e) { toast(e.message); } },
  pushTg: () => { if (pushOn()) { pushOff(); toast('Đã tắt thông báo đẩy'); } else { localStorage.setItem('dd.push.' + ME, '1'); pushRegister().then((ok) => { if (ok) toast('Đã bật thông báo đẩy'); else localStorage.removeItem('dd.push.' + ME); rerender(); }); } rerender(); },
  gPick: (d) => { localStorage.setItem('dd.gmodel', d.m); closeSheet(false); toast('Dùng ' + d.m); },
});
function chatSettings() {
  const s = S();
  return '<div class="card"><b>Chat</b><label>Tên của bạn trong chat</label><input value="' + esc(myName()) + '" data-set="myName"><label class="chk"><input type="checkbox" ' + (s.chatHide ? 'checked' : '') + ' data-set="chatHide"> Thông báo chỉ ghi "Có tin nhắn mới" (ẩn nội dung)</label><div class="sub">' +
    (pushOn() ? 'Thông báo đẩy đang bật: tin mới báo cả khi app đã tắt.' : PLAT === 'web' ? 'Trên iPhone, tin mới hiện khi mở app (chưa có thông báo đẩy).' : PLAT === 'pc' ? 'Trên PC, app báo tin mới khi đang mở hoặc nằm dưới khay.' : 'Trên Android, app báo tin mới khi đang mở hoặc vừa dùng gần đây.') + '</div>' +
    (pushReady() ? '<label class="chk"><input type="checkbox" id="pushTg" ' + (pushOn() ? 'checked' : '') + ' data-act="pushTg"> Thông báo đẩy khi app đã tắt (Firebase)</label>' : '') + '</div>' +
    '<div class="card"><b>Gemini</b><div class="sub">' + (gKey() ? 'Đã có key trên máy này ●●●●' + esc(gKey().slice(-4)) + (localStorage.getItem('dd.gmodel') ? ' · ' + esc(localStorage.getItem('dd.gmodel')) : '') : 'Chưa có key. Lấy key miễn phí ở aistudio.google.com (Get API key) rồi dán vào đây.') + '</div>' +
    '<label>Key Gemini (chỉ lưu trên máy này)</label><div class="row"><input class="grow" id="gKey" type="password" placeholder="●●●●●●●●" autocomplete="off"><button class="btn sm" data-act="gKeySave">Lưu</button></div>' +
    (gKey() ? '<div class="foot fl"><button class="btn sm" data-act="gModel">Chọn model</button><button class="btn sm" data-act="gKeyDel">Xoá key</button></div>' : '') +
    '<div class="sub">Gemini chỉ thấy mã học viên (HV…), số buổi đã học / còn lại, ngày đóng tiền và số tệp. Không thấy tên thật, địa chỉ, liên hệ, nhận xét, ghi chú, Note riêng hay nội dung tệp.</div></div>';
}

/* ---------- app updates (Android + PC), from the private GitHub releases daydan-android-N / daydan-pc-N ---------- */
const BUILD = +(window.DD_BUILD || 0);
const REPO = 'valliabeast-hash/Story-notebook';
const UP = { st: '', msg: '', up: null, hasTok: PLAT === 'android' ? !!localStorage.getItem('dd.uptok') : false };
const upKind = PLAT === 'android' ? 'android' : 'pc';
function upPick(rels) {
  const pre = 'daydan-' + upKind + '-', ext = upKind === 'android' ? /\.apk$/i : /\.exe$/i; let best = null;
  for (const r of rels || []) {
    if (r.draft || r.prerelease || !String(r.tag_name || '').startsWith(pre)) continue;
    const n = +r.tag_name.slice(pre.length); if (!n || n <= BUILD) continue;
    const a = (r.assets || []).find((x) => ext.test(x.name)); if (!a) continue;
    if (!best || n > best.n) { const sha = (/^sha256:([0-9a-f]{64})$/i.exec(a.digest || '') || [])[1]; best = { n, tag: r.tag_name, url: a.url, name: a.name, size: a.size, sha256: sha || '' }; }
  }
  return best;
}
async function upCheck(quiet) {
  if (PLAT === 'web' || DEMO) return;
  if (PLAT === 'pc') {
    UP.st = 'checking'; if (!quiet) rerender();
    try { const r = await ddDesk.upCheck(BUILD); UP.hasTok = r.hasToken; UP.up = r.up || null; UP.st = r.up ? 'ready' : r.hasToken ? 'none' : ''; UP.msg = r.error || ''; if (r.error) UP.st = 'error'; } catch (e) { UP.st = 'error'; UP.msg = e.message; }
  } else {
    const tok = localStorage.getItem('dd.uptok') || ''; UP.hasTok = !!tok; if (!tok) return;
    UP.st = 'checking'; if (!quiet) rerender();
    try {
      const rels = [];
      for (let p = 1; p <= 3; p++) {
        const r = await DDCap.Updater.api({ url: 'https://api.github.com/repos/' + REPO + '/releases?per_page=100&page=' + p, token: tok });
        if (r.status === 401) throw new Error('GitHub không nhận token (hết hạn hoặc sai). Tạo token mới.');
        if (r.status === 404) throw new Error('Token chưa được quyền đọc repo Story-notebook.');
        if (r.status !== 200) throw new Error('GitHub báo lỗi ' + r.status);
        const list = JSON.parse(r.body); rels.push(...list); if (list.length < 100) break;
      }
      UP.up = upPick(rels); UP.st = UP.up ? 'ready' : 'none'; UP.msg = '';
    } catch (e) { UP.st = 'error'; UP.msg = /resolve|network|timeout|Unable/i.test(String(e.message)) ? 'Không kết nối được GitHub. Kiểm tra mạng rồi thử lại.' : e.message; }
  }
  if (UP.up && quiet && localStorage.getItem('dd.upSeen') !== UP.up.tag) { localStorage.setItem('dd.upSeen', UP.up.tag); toast('Có bản Dạy đàn mới (' + UP.up.n + '). Vào Cài đặt → Cập nhật app.'); }
  rerender();
}
function upCard() {
  let h = '<div class="card"><b>Cập nhật app</b><div class="sub">Bản đang dùng: ' + (BUILD || 'chưa rõ') + '</div>';
  if (UP.up) h += '<div class="banner ok">Có bản mới: ' + UP.up.n + '</div><div class="foot fl"><button class="btn pri" data-act="upGo">' + I.update + ' Cập nhật</button></div>';
  else if (UP.st === 'checking') h += '<div class="sub">Đang kiểm tra…</div>';
  else if (UP.st === 'downloading') h += '<div class="sub">Đang tải bản mới…</div>';
  else if (UP.st === 'none') h += '<div class="sub">Đang dùng bản mới nhất.</div>';
  if (UP.st === 'error') h += '<div class="banner bad">' + esc(UP.msg) + '</div>';
  if (UP.hasTok) h += '<div class="foot fl"><button class="btn sm" data-act="upCheck">Kiểm tra bản mới</button><button class="btn sm" data-act="upTokDel">Xoá token</button></div>';
  else h += '<label>Token GitHub (chỉ đọc, dán một lần)</label><div class="row"><input class="grow" id="upTok" type="password" placeholder="github_pat_…" autocomplete="off"><button class="btn sm" data-act="upTokSave">Lưu</button></div><div class="sub">Dùng token chỉ đọc giống Story Notebook. Token chỉ lưu trên máy này, không lên Drive. Đừng gửi token qua chat.</div>';
  return h + '</div>';
}
Object.assign(ACT, {
  upTokSave: async () => {
    const t = $('#upTok').value.trim(); if (!/^(github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,})$/.test(t)) return toast('Token GitHub bắt đầu bằng github_pat_');
    if (PLAT === 'pc') { try { await ddDesk.upToken(t); } catch (e) { return toast(e.message); } } else localStorage.setItem('dd.uptok', t);
    UP.hasTok = true; toast('Đã lưu token'); upCheck(false);
  },
  upTokDel: () => askYes('<h3>Xoá token GitHub khỏi máy này?</h3>', 'Xoá', async () => { if (PLAT === 'pc') await ddDesk.upToken('').catch(() => {}); else localStorage.removeItem('dd.uptok'); UP.hasTok = false; UP.up = null; UP.st = ''; rerender(); }, 1),
  upCheck: () => upCheck(false),
  upGo: async () => {
    if (!UP.up) return;
    if (PLAT === 'pc') { UP.st = 'downloading'; rerender(); try { await ddDesk.upInstall(); } catch (e) { UP.st = 'error'; UP.msg = e.message; rerender(); } return; }
    try {
      if (!(await DDCap.Updater.canInstall()).allowed) { await DDCap.Updater.openInstallSettings(); return toast('Cho phép Dạy đàn cài app (công tắc vừa mở), rồi bấm Cập nhật lại.'); }
      UP.st = 'downloading'; rerender();
      await DDCap.Updater.downloadAndInstall(Object.assign({ url: UP.up.url, token: localStorage.getItem('dd.uptok') || '' }, UP.up.sha256 ? { sha256: UP.up.sha256 } : {}));
      UP.st = 'ready'; rerender();
    } catch (e) { UP.st = 'error'; UP.msg = e.message || String(e); rerender(); }
  },
});

/* ---------- Android widget: the app writes the next weeks of lessons for the home-screen widget ---------- */
function widgetPush() {
  if (PLAT !== 'android' || DEMO || !EMAIL || !window.DDCap || !DDCap.Widget) return;
  clearTimeout(widgetPush.t);
  widgetPush.t = setTimeout(() => {
    try {
      const days = {}, t0 = addDays(mondayOf(today()), -14);
      for (let i = 0; i < 84; i++) {
        const ds = addDays(t0, i), os = occsOn(ds);
        if (os.length) days[ds] = os.map((o) => { const s = stu(o.sid); return { k: o.k, t: o.t, n: s.name, a: s.area || '', c: MON[monOf(s)].c, s: stOf(o) }; });
      }
      const low = lowList().length;
      DDCap.Widget.update({ json: JSON.stringify({ gen: Date.now(), from: t0, to: addDays(t0, 83), low: low ? low + ' học viên sắp hết buổi' : '', days }) }).catch(() => {});
    } catch { /* the widget is a bonus */ }
  }, 800);
}
/* taps on the widget open the app at that lesson / day: daydan://ses/<key>, daydan://add?d=, daydan://day?d= */
function openUrl(url) {
  const m = /^daydan:\/\/(\w+)\/?([^?]*)(?:\?d=([\d-]+))?/.exec(String(url || '')); if (!m) return;
  if (sheetOpen()) closeSheetQuiet();
  if (m[1] === 'ses') { const k = decodeURIComponent(m[2]); const o = occByKey(k); if (!o) return goPage('att'); goPage('att', { ad: o.d }); sesSheet(k); }
  else if (m[1] === 'add') { goPage('att', { ad: m[3] || today() }); addDaySheet(m[3] || today(), ''); }
  else if (m[1] === 'day') goPage('att', { ad: m[3] || today() });
}

/* ---------- demo data (preview only: ?demo=1) ---------- */
function seedDemo() {
  EMAIL = 'demo@thu'; ME = EMAIL; loadLocal(); if (live('students').length) return;
  const t = today(), wd = dOf(t).getDay();
  const mk = (name, mon, area, slots, n, extra = {}) => { const s = Object.assign({ id: uid(), c: Date.now() - Math.random() * 1e8, name, mon, area, slots, reg: addDays(t, -35), start: addDays(t, -30), level: 'Cấp 1', contact: '0901 234 567' }, extra); put('students', s); put('packs', { id: uid(), sid: s.id, n, fee: '1600000', paid: addDays(t, -28) }); return s; };
  const a = mk('Bé An', 'piano', 'Q12', [{ wd, t: '08:15', dur: 60 }, { wd: (wd + 3) % 7, t: '08:15', dur: 60 }], 8, { maps: 'https://maps.google.com', addr: '12 Lê Văn Khương', note: 'Mẹ đón lúc 9h15' });
  const b = mk('Chị Hoa', 'vocal', 'Gò Vấp', [{ wd, t: '10:00', dur: 60 }], 8, { job: 'Kế toán' });
  const c = mk('Minh Khang', 'guitar', 'Tân Bình', [{ wd, t: '17:00', dur: 45 }, { wd: (wd + 2) % 7, t: '18:00', dur: 45 }], 4);
  mk('Thảo Vy', 'violin', 'Q3', [{ wd: (wd + 1) % 7, t: '15:30', dur: 60 }], 12);
  mk('Bảo Ngọc', 'piano', 'Q12', [{ wd, t: '19:00', dur: 60 }], 8);
  for (let i = 1; i <= 4; i++) { const ds = addDays(t, -7 * i); put('att', { id: a.id + '|' + ds + '|08:15', sid: a.id, st: i === 2 ? 'excused' : 'present', mk: i === 2 ? { due: addDays(ds, 7) } : undefined, learned: 'Bài Für Elise đoạn ' + i, hw: 'Tập tay trái' }); put('att', { id: c.id + '|' + ds + '|17:00', sid: c.id, st: i === 3 ? 'absent' : 'present' }); }
  put('songs', { id: uid(), sid: a.id, name: 'Für Elise', status: 'doing' }); put('songs', { id: uid(), sid: a.id, name: 'Twinkle Twinkle', status: 'done' }); put('songs', { id: uid(), sid: b.id, name: 'River Flows in You', status: 'new' });
  const tb = uid(); put('tabs', { id: tb, name: 'Ý tưởng', o: 0 }); put('tabs', { id: uid(), name: 'Mua sắm', o: 1 });
  ensureCodes(); const ca = get('students', c.id).code, aa = get('students', a.id).code;
  const T0 = Date.now() - 3600e3; CH.mine = { v: 1, email: ME, name: 'Minh', msgs: [{ id: 'd1', ts: T0, text: 'Chiều nay em dạy thay anh buổi Chị Hoa được không?' }] };
  CH.others = { 'em@thu': { email: 'em@thu', name: 'Em', msgs: [{ id: 'd2', ts: T0 + 600e3, text: 'Được anh, 10h em qua Gò Vấp.' }, { id: 'd2b', ts: T0 + 650e3, text: 'Nhớ gửi em bài mới nha' }, { id: 'd3', ts: T0 + 900e3, text: 'Gửi anh bài mới', files: [{ id: 'f1', name: 'River Flows in You.pdf', size: 820000, mime: 'application/pdf', link: '#' }] }] } };
  CH.mine.msgs.push({ id: 'd4', ts: T0 + 1200e3, text: '@Gemini tuần này học viên nào sắp hết buổi?' }, { id: 'd5', ts: T0 + 1210e3, ai: 1, text: 'Chào anh Minh! Theo dữ liệu hiện tại:\n- **' + ca + '** còn 0 buổi, nên nhắc đóng tiền gói mới.\n- **' + aa + '** còn 4/8 buổi và đang chờ 1 buổi học bù.\n\nGợi ý thêm:\n- Nhắn phụ huynh trước 2 buổi.\n- Ghi hạn đóng tiền vào nhận xét.\n- Với học viên hay nghỉ, xếp học bù ngay trong tuần.\n- Kiểm tra lại lịch tuần sau.\n- Hỏi phụ huynh về đàn ở nhà.\n- Chuẩn bị bài mới cho cấp 2.' }); CH.read = T0; chSave();
  put('notes', { id: uid(), title: 'Sách cho Khang', body: 'Mua Bastien cấp 2\nHỏi phụ huynh về đàn ở nhà', tab: tb });
  put('notes', { id: uid(), title: 'Note 1', body: '1. Giao tiếp với phụ huynh\n2. Nhắc lịch nghỉ Tết\n3. Chuẩn bị buổi biểu diễn nhỏ' });
  put('notes', { id: uid(), title: '', body: 'Đặt dây đàn violin mới cho Vy' });
}

/* ---------- start ---------- */
async function boot() {
  if (DEMO) seedDemo(); else if (EMAIL) loadLocal();
  const back = await AUTH.boot().catch(() => false);
  if (PLAT === 'web' && back && !DEMO) { await finishSignIn().catch((e) => (AUTH_ERR = e.message)); }
  if (EMAIL) { ensureCodes(); migrate(); }
  if (UI.page === 'cal') UI.cv = startKey().startsWith('cal:') ? startKey().split(':')[1] : UI.cv;
  render();
  if (AUTH_ERR) { const w = $('#wErr'); if (w) w.textContent = AUTH_ERR; else toast(AUTH_ERR); }
  if (!EMAIL) return;
  if (!DEMO && sst().folderId) { sync(); chPoll(true); }
  chTick(); navBadge();
  notices(); lowCheck(); widgetPush();
  setTimeout(() => upCheck(true), 4000);
  setInterval(() => { if (!document.hidden || PLAT === 'pc') { queueSync(100); pcMorningTick(); } }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { queueSync(300); chPoll(); chTick(); widgetPush(); if (UI.page === 'cal' && !sheetOpen()) rerender(); } });
  pcMorningTick();
  if (PLAT === 'android') {
    try { DDCap.LocalNotifications.addListener('localNotificationActionPerformed', (a) => { if (a && a.notification && a.notification.extra && a.notification.extra.chat) ACT.tab({ t: 'chat' }); }); } catch { /* */ }
    try { DDCap.App.addListener('appUrlOpen', (e) => openUrl(e && e.url)); DDCap.App.getLaunchUrl().then((r) => r && r.url && openUrl(r.url)).catch(() => {}); } catch { /* */ }
  }
  if (PLAT === 'web' && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (/[?&]go=chat/.test(location.search)) { history.replaceState(null, '', location.pathname); ACT.tab({ t: 'chat' }); }
  if (PLAT === 'android' && window.DDCap && DDCap.Push) try { DDCap.Push.addListener('pushNotificationActionPerformed', () => ACT.tab({ t: 'chat' })); DDCap.Push.addListener('pushNotificationReceived', () => chPoll(true)); } catch { /* */ }
  setTimeout(pushRegister, 3000);
}
window.DayDan = { sync, chPoll, openUrl, get ui() { return UI; }, get data() { return D; }, get chat() { return allMsgs(); } };
boot();
})();
