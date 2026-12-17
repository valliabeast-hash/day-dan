/* App dạy đàn — đợt 1 (17/12/2026).
 * One plain script for the web version (iPhone, GitHub Pages), the Android app (Capacitor, window.DDCap) and the PC app
 * (Electron, window.ddDesk). Data: one JSON file per teacher (gv-<email>.json) in the shared Drive folder "Dạy đàn"
 * (found by its DAY_DAN_APP.json marker). Each record carries u (last change, ms); two copies merge record by record,
 * the newer one wins, deletions are kept as {del:1} so they travel too.
 * Hooks for later rounds: chat / @Gemini / Firebase (đợt 2), Android widget + "Dạy đàn" Google Calendar (đợt 3). */
'use strict';
(function () {
const VER = '2.1';
const SCOPE = 'https://www.googleapis.com/auth/drive';
const COLS = ['students', 'packs', 'att', 'extra', 'songs', 'notes', 'tabs', 'set'];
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
function changed() { queueSync(); clearTimeout(changed.t); changed.t = setTimeout(() => { notices(); lowCheck(); }, 1500); }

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
function queueSync(ms = 3000) { if (DEMO || !sst().folderId) return; clearTimeout(queueSync.t); queueSync.t = setTimeout(sync, ms); }
async function sync(interactive) {
  if (DEMO) return;
  const st = sst(); if (!st.folderId) return;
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
      const f = await createFile(fileName(), st.folderId, JSON.stringify(D));
      Object.assign(st, { fileId: f.id, mod: f.modifiedTime, synced: rev });
    } else {
      const m = await api('files/' + st.fileId + '?fields=modifiedTime,trashed&supportsAllDrives=true');
      let up = (st.synced || 0) < rev, down = false;
      if (m.modifiedTime !== st.mod) {
        const txt = await api('files/' + st.fileId + '?alt=media&supportsAllDrives=true', { text: true });
        let remote = null; try { remote = JSON.parse(txt); } catch { remote = null; }
        const r = merge(remote); up = r.up || !remote; down = r.down; st.mod = m.modifiedTime;
        if (down) { saveLocal(); }
      }
      if (up) { const f = await updateFile(st.fileId, JSON.stringify(D)); st.mod = f.modifiedTime; }
      st.synced = rev;
      if (down) { ensureCodes(); render(); notices(); }
    }
    st.last = Date.now(); SY.err = ''; SY.need = false; sstSave(st);
  } catch (e) {
    if (e instanceof NeedSignin) SY.need = true; else SY.err = e.message || String(e);
  } finally {
    SY.busy = false; syncUi();
    if (SY.again) { SY.again = false; queueSync(500); }
  }
}
function syncUi() { const b = $('#syncBtn'); if (b) { b.outerHTML = syncBtn(); } const bar = $('#signBar'); if (bar) bar.classList.toggle('hide', !SY.need); }
function syncBtn() {
  if (DEMO) return '<button id="syncBtn" class="sync">Thử</button>';
  const t = SY.busy ? '⟳ Đang đồng bộ' : SY.need ? '⚠ Cần đăng nhập' : SY.err ? '⚠ Lỗi đồng bộ' : '☁ ✓';
  return '<button id="syncBtn" class="sync' + (SY.err || SY.need ? ' err' : '') + '" data-act="goSettings" title="Đồng bộ Google Drive">' + t + '</button>';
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
  for (const a of live('att')) if (a.moveTo && a.moveTo.d === ds && stu(a.sid)) out.push({ k: a.id, sid: a.sid, d: ds, t: a.moveTo.t, dur: a.dur || 60, a, moved: 1 });
  for (const x of live('extra')) if (x.d === ds && stu(x.sid)) out.push({ k: 'x:' + x.id, sid: x.sid, d: ds, t: x.t, dur: +x.dur || 60, a: get('att', 'x:' + x.id), x });
  return out.sort((a, b) => a.t.localeCompare(b.t));
}
function occByKey(k) {
  const a = get('att', k);
  if (k.startsWith('x:')) { const x = get('extra', k.slice(2)); return x ? { k, sid: x.sid, d: x.d, t: x.t, dur: +x.dur || 60, a, x } : null; }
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

/* ---------- UI state ---------- */
const UI = { tab: 'cal', view: localStorage.getItem('dd.view') || 'day', back: 0, ahead: 28, week: mondayOf(today()), sid: '', ntab: 'all', nq: '', sq: '' };

/* ---------- views ---------- */
function shell(title, body, topRight = '', after = '') {
  const nb = (t, ic, label) => '<button class="' + (UI.tab === t ? 'on' : '') + '" data-act="tab" data-t="' + t + '"><b>' + ic + (t === 'chat' ? '<i class="nb hide"></i>' : '') + '</b>' + label + '</button>';
  return '<div class="main"><div class="top"><h1>' + title + '</h1>' + topRight + syncBtn() + '</div>' +
    '<div id="signBar" class="banner bad' + (SY.need ? '' : ' hide') + '" style="margin:8px 12px 0">Cần đăng nhập Google lại để đồng bộ. Dữ liệu trên máy vẫn được giữ. <button class="btn sm" data-act="resign">Đăng nhập</button></div>' +
    '<div class="scroll" id="scroll">' + body + '</div>' + after + '</div>' +
    '<nav class="nav">' + nb('cal', '📅', 'Lịch') + nb('stu', '👥', 'Học viên') + nb('chat', '💬', 'Chat') + nb('notes', '📝', 'Note') + nb('set', '⚙️', 'Cài đặt') + '</nav>';
}
function render() {
  if (!EMAIL) return renderWelcome();
  if (!DEMO && !sst().folderId) return renderPickFolder();
  const keepY = $('#scroll') ? $('#scroll').scrollTop : 0;
  const v = { cal: viewCal, stu: UI.sid ? viewStudent : viewStudents, chat: viewChat, notes: viewNotes, set: viewSettings }[UI.tab]();
  $('#app').innerHTML = shell(v.title, v.body, v.right || '', v.after || '');
  if (render.keep) $('#scroll').scrollTop = keepY; render.keep = false;
  if (UI.tab === 'notes') wireTabs();
  chAfterRender(); navBadge();
}
const rerender = () => { render.keep = true; render(); };

function sesCard(o, cls) {
  const s = stu(o.sid), st = stOf(o), past0 = !st && (o.d < today() || (o.d === today() && o.t < nowHM()));
  const mark = st === 'present' ? '✓' : st === 'absent' ? '✗' : st === 'excused' ? '⏳' : st === 'cancel' ? 'hủy' : '';
  if (cls === 'w') return '<button class="wses st-' + st + '" data-act="ses" data-k="' + esc(o.k) + '"><b>' + o.t + ' ' + mark + '</b>' + esc(s.name) + '</button>';
  return '<button class="ses st-' + st + (past0 ? ' past0' : '') + '" data-act="ses" data-k="' + esc(o.k) + '"><span class="t">' + o.t + '</span><span class="n">' + esc(s.name) + (o.x && o.x.mkOf ? ' <span class="chip warn">học bù</span>' : '') + (o.moved ? ' <span class="chip gray">đã dời</span>' : '') + '</span><span class="a">' + esc(s.area || '') + '</span>' + (mark ? '<span class="a">' + mark + '</span>' : '') + '</button>';
}
function banners() {
  let h = '';
  const low = lowList(); if (low.length) h += '<div class="banner">💰 ' + low.length + ' học viên sắp hết buổi: ' + low.map((x) => esc(x.s.name) + ' (còn ' + x.c.left + ')').join(', ') + '</div>';
  const over = makeups().filter((m) => m.over); if (over.length) h += '<div class="banner bad">⏰ ' + over.length + ' buổi quá hạn học bù <button class="btn sm" data-act="mkList">Xem</button></div>';
  const un = unmarked(); if (un.length) h += '<div class="banner">✎ ' + un.length + ' buổi chưa điểm danh <button class="btn sm" data-act="unList">Xem</button></div>';
  return h;
}
function viewCal() {
  const t = today(), d0 = dOf(UI.view === 'week' ? UI.week : t);
  const title = 'Tháng ' + (d0.getMonth() + 1) + (d0.getFullYear() !== new Date().getFullYear() ? '/' + d0.getFullYear() : '');
  const right = '<div class="seg"><button class="' + (UI.view === 'day' ? 'on' : '') + '" data-act="view" data-v="day">Ngày</button><button class="' + (UI.view === 'week' ? 'on' : '') + '" data-act="view" data-v="week">Tuần</button></div><button class="ic" data-act="addSes" title="Thêm buổi">＋</button>';
  let body = banners();
  if (!live('students').length) body += '<div class="empty">Chưa có học viên.<br><br><button class="btn pri" data-act="editStu">＋ Thêm học viên đầu tiên</button></div>';
  if (UI.view === 'week') {
    body += '<div class="row" style="margin:6px 0"><button class="btn sm" data-act="wk" data-n="-7">‹</button><b class="grow" style="text-align:center">' + dm(UI.week) + ' – ' + dm(addDays(UI.week, 6)) + '</b><button class="btn sm" data-act="wk" data-n="0">Hôm nay</button><button class="btn sm" data-act="wk" data-n="7">›</button></div><div class="week">';
    for (let i = 0; i < 7; i++) {
      const ds = addDays(UI.week, i), dd = dOf(ds);
      body += '<div class="wcol' + (ds === t ? ' today' : '') + '"><div class="wh" data-act="addSes" data-d="' + ds + '">' + WD[dd.getDay()] + '<b>' + dd.getDate() + '</b></div>' + occsOn(ds).map((o) => sesCard(o, 'w')).join('') + '</div>';
    }
    return { title, right, body: body + '</div>' };
  }
  body += '<button class="btn sm" data-act="more" data-w="back" style="margin:4px 0">‹ Xem 7 ngày trước</button>';
  for (let i = -UI.back; i < UI.ahead; i++) {
    const ds = addDays(t, i), os = occsOn(ds); if (!os.length && ds !== t) continue;
    const dd = dOf(ds);
    body += '<div class="day' + (ds === t ? ' today' : '') + '" id="d' + ds + '"><div class="dl" data-act="addSes" data-d="' + ds + '">' + WD[dd.getDay()] + '<b>' + dd.getDate() + '</b>' + (dd.getDate() === 1 || i === -UI.back ? 'th' + (dd.getMonth() + 1) : '') + '</div><div class="dr">' + (os.length ? os.map((o) => sesCard(o)).join('') : '<div class="none">Hôm nay không có buổi</div>') + '</div></div>';
  }
  body += '<button class="btn sm" data-act="more" data-w="ahead" style="margin:10px 0">Xem thêm các ngày sau</button>';
  return { title, right, body };
}
function viewStudents() {
  const all = live('students').sort((a, b) => (!!a.off - !!b.off) || a.name.localeCompare(b.name, 'vi'));
  const ql = UI.sq.toLowerCase(), list = all.filter((s) => !ql || (s.name + ' ' + (s.area || '')).toLowerCase().includes(ql));
  let body = '<input placeholder="🔍 Tìm học viên" value="' + esc(UI.sq) + '" data-in="sq">';
  body += list.map((s) => {
    const c = counts(s.id), lim = +S().lowLeft, cls = c.total && c.left <= 0 ? ' zero' : c.total && c.left <= lim ? ' low' : '';
    const mk = makeups(s.id).length;
    return '<button class="li" data-act="openStu" data-id="' + s.id + '"><span class="av">' + esc((s.name || '?').trim().split(/\s+/).pop()[0] || '?') + '</span><span class="grow"><span class="nm">' + esc(s.name) + '</span>' + (s.off ? ' <span class="chip gray">đã nghỉ</span>' : '') + '<br><span class="sub">' + esc([s.level, s.area, slotText(s)].filter(Boolean).join(' · ')) + '</span>' + (mk ? ' <span class="chip warn">' + mk + ' chờ học bù</span>' : '') + '</span><span class="left' + cls + '">' + (c.total ? c.left : '–') + '<small>còn buổi</small></span></button>';
  }).join('') || '<div class="empty">Chưa có học viên nào.</div>';
  return { title: 'Học viên', right: '<button class="ic" data-act="editStu" title="Thêm học viên">＋</button>', body };
}
const slotText = (s) => (s.slots || []).slice().sort((a, b) => ((+a.wd + 6) % 7) - ((+b.wd + 6) % 7)).map((z) => WD[+z.wd] + ' ' + z.t).join(', ');
function viewStudent() {
  const s = stu(UI.sid); if (!s) { UI.sid = ''; return viewStudents(); }
  const c = counts(s.id), lim = +S().lowLeft;
  let b = '<button class="btn sm" data-act="backStu">‹ Học viên</button>';
  b += '<div class="card"><div class="row"><div class="grow"><div style="font-size:20px;font-weight:700">' + esc(s.name) + '</div><div class="sub">' + esc([s.level && 'Trình độ: ' + s.level, s.area].filter(Boolean).join(' · ')) + '</div></div><div class="left' + (c.total && c.left <= 0 ? ' zero' : c.total && c.left <= lim ? ' low' : '') + '">' + (c.total ? c.left + '/' + c.total : '–') + '<small>còn / đã đăng ký</small></div></div>';
  b += '<div class="row" style="margin-top:10px"><button class="btn pri" data-act="todaySes">＋ Buổi hôm nay</button><button class="btn" data-act="editStu" data-id="' + s.id + '">✏️ Sửa</button>' + (s.maps ? '<a class="btn" href="' + esc(s.maps) + '" target="_blank" rel="noopener">📍 Bản đồ</a>' : '') + (/^[+\d][\d\s.]{7,}$/.test(s.contact || '') ? '<a class="btn" href="tel:' + esc(s.contact.replace(/[\s.]/g, '')) + '">📞 Gọi</a>' : '') + '</div></div>';
  const info = [['Tuổi', s.age], ['Nghề nghiệp', s.job], ['Địa chỉ', s.addr], ['Liên hệ', s.contact], ['Lịch học', slotText(s)], ['Bắt đầu', dmy(s.start)], ['Hạn học bù', s.makeupDays ? s.makeupDays + ' ngày (riêng)' : S().makeupDays + ' ngày (mặc định)'], ['Ghi chú', s.note]].filter((x) => x[1]);
  b += '<div class="card">' + info.map((x) => '<div class="row" style="margin:3px 0"><span class="sub" style="width:96px">' + x[0] + '</span><span class="grow">' + esc(x[1]) + '</span></div>').join('') + '</div>';
  const mks = makeups(s.id);
  if (mks.length) b += '<h2>Chờ học bù</h2>' + mks.map(mkCard).join('');
  const packs = live('packs').filter((p) => p.sid === s.id).sort((x, y) => (y.paid || '').localeCompare(x.paid || ''));
  b += '<h2>Gói học <button class="btn sm" data-act="editPack">＋ Gói mới</button></h2>' + (packs.map((p) => '<button class="li" data-act="editPack" data-id="' + p.id + '"><span class="grow"><b>' + esc(p.n) + ' buổi</b> · ' + esc(money(p.fee)) + '<br><span class="sub">Đóng ngày ' + esc(dmy(p.paid) || '–') + (p.note ? ' · ' + esc(p.note) : '') + '</span></span></button>').join('') || '<div class="sub">Chưa có gói nào. Thêm gói để app đếm số buổi còn lại.</div>');
  const songs = live('songs').filter((z) => z.sid === s.id).sort((x, y) => (x.status === 'done') - (y.status === 'done') || (y.u - x.u));
  b += '<h2>Bài đang học</h2><div class="card songs">' + songRows(songs) + '<div class="row" style="margin-top:8px"><input class="grow" placeholder="Tên bài mới" data-song-new="' + s.id + '"><button class="btn sm" data-act="addSong" data-sid="' + s.id + '">＋ Thêm</button></div></div>';
  const tl = live('att').filter((a) => a.sid === s.id).map((a) => ({ a, o: occByKey(a.id) })).filter((x) => x.o).sort((x, y) => (y.o.d + y.o.t).localeCompare(x.o.d + x.o.t));
  b += '<h2>Các buổi đã học</h2>' + (tl.length ? '<div class="tl">' + tl.map(({ a, o }) => '<div class="it st-' + (a.cancel ? 'cancel' : a.st || '') + '" data-act="ses" data-k="' + esc(o.k) + '" style="cursor:pointer"><b>' + WD[dOf(o.d).getDay()] + ' ' + dmy(o.d) + ' ' + o.t + '</b> · ' + (a.cancel ? 'Hủy buổi' : ST[a.st] || 'Chưa điểm danh') + (a.learned ? '<br>📖 ' + esc(a.learned) : '') + (a.weak ? '<br>⚠ ' + esc(a.weak) : '') + (a.hw ? '<br>🏠 ' + esc(a.hw) : '') + '</div>').join('') + '</div>' : '<div class="sub">Chưa có buổi nào được ghi.</div>');
  return { title: s.name, body: b };
}
function songRows(songs) { return songs.map((z) => '<div class="song"><span class="grow">' + esc(z.name) + '</span><button class="chip ' + (z.status === 'done' ? 'ok' : z.status === 'doing' ? '' : 'gray') + '" data-act="songSt" data-id="' + z.id + '" style="border:0">' + SONG[z.status || 'new'] + '</button><button class="ic" data-act="songDel" data-id="' + z.id + '" style="font-size:14px">✕</button></div>').join('') || '<div class="sub">Chưa có bài nào.</div>'; }
function mkCard(m) {
  const s = stu(m.sid), o = occByKey(m.a.id);
  return '<div class="card"' + (m.over ? ' style="border-color:var(--bad)"' : '') + '><div class="row"><div class="grow"><b>' + esc(s.name) + '</b> nghỉ có phép ' + (o ? WD[dOf(o.d).getDay()] + ' ' + dmy(o.d) : '') + '<br><span class="' + (m.over ? 'chip bad' : 'chip warn') + '">' + (m.plan ? 'Đã xếp bù ' + dmy(m.plan) : (m.over ? 'Quá hạn ' : 'Hạn bù ') + dmy(m.due)) + '</span></div></div><div class="row" style="margin-top:8px"><button class="btn sm" data-act="mkPlan" data-k="' + esc(m.a.id) + '">📅 Xếp buổi bù</button><button class="btn sm" data-act="mkExt" data-k="' + esc(m.a.id) + '">Gia hạn</button><button class="btn sm bad" data-act="mkDed" data-k="' + esc(m.a.id) + '">Trừ buổi</button><button class="btn sm" data-act="mkWaive" data-k="' + esc(m.a.id) + '">Không bù</button></div></div>';
}
function viewNotes() {
  const tabs = live('tabs').sort((a, b) => (a.o || 0) - (b.o || 0));
  if (UI.ntab !== 'all' && !tabs.some((t) => t.id === UI.ntab)) UI.ntab = 'all';
  const ql = UI.nq.toLowerCase();
  const notes = live('notes').filter((n) => (UI.ntab === 'all' || n.tab === UI.ntab) && (!ql || ((n.title || '') + ' ' + (n.body || '')).toLowerCase().includes(ql))).sort((a, b) => (b.u || 0) - (a.u || 0));
  let b = '<input placeholder="🔍 Tìm trong Note" value="' + esc(UI.nq) + '" data-in="nq">';
  b += '<div class="tabs" id="tabs"><button class="' + (UI.ntab === 'all' ? 'on' : '') + '" data-act="ntab" data-id="all">Tất cả</button>' + tabs.map((t) => '<button draggable="true" class="' + (UI.ntab === t.id ? 'on' : '') + '" data-act="ntab" data-id="' + t.id + '">' + esc(t.name) + '</button>').join('') + '<button data-act="addTab" title="Thêm tab">＋</button></div>';
  if (tabs.length) b += '<div class="sub" style="margin:-4px 2px 4px">Giữ một tab để đổi tên hoặc xoá, kéo để đổi chỗ.</div>';
  b += notes.map((n) => { const t = get('tabs', n.tab); return '<button class="note" data-act="editNote" data-id="' + n.id + '"><div class="row"><span class="nt grow">' + esc(n.title || (n.body || '').split('\n')[0] || 'Note trống') + '</span>' + (t && UI.ntab === 'all' ? '<span class="chip gray">' + esc(t.name) + '</span>' : '') + '<span class="sub">' + dm(ymd(new Date(n.u))) + '</span></div><div class="nb">' + esc((n.title ? n.body : (n.body || '').split('\n').slice(1).join('\n')) || '') + '</div></button>'; }).join('') || '<div class="empty">Chưa có Note nào' + (ql ? ' khớp với tìm kiếm' : '') + '.</div>';
  return { title: 'Note của tôi', right: '<button class="ic" data-act="editNote" title="Note mới">＋</button>', body: b };
}
function viewSettings() {
  const s = S(), st = sst();
  let b = '<div class="card"><b>Tài khoản</b><div class="sub">' + esc(EMAIL) + '</div>' +
    (ME !== EMAIL ? '<div class="banner">Máy này dùng dữ liệu của tài khoản chính <b>' + esc(ME) + '</b>: học viên, Note và chat hiện như của tài khoản đó.</div>' : '') +
    '<div class="foot" style="justify-content:flex-start"><button class="btn sm" data-act="signOut">Đăng xuất</button>' +
    (DEMO ? '' : ME !== EMAIL ? '<button class="btn sm" data-act="asOff">Thôi, dùng dữ liệu riêng</button>' : (st.folderId ? '<button class="btn sm" data-act="asPick">Đây là tài khoản phụ của tôi…</button>' : '')) + '</div></div>';
  if (!DEMO) b += '<div class="card"><b>Đồng bộ Google Drive</b><div class="sub">Thư mục: ' + esc(st.folderName || '–') + '<br>Lần cuối: ' + (st.last ? new Date(st.last).toLocaleString('vi-VN') : 'chưa') + '</div>' + (SY.err ? '<div class="banner bad">' + esc(SY.err) + '</div>' : '') + '<div class="foot" style="justify-content:flex-start"><button class="btn sm pri" data-act="syncNow">Đồng bộ ngay</button><button class="btn sm" data-act="changeFolder">Đổi thư mục</button></div>' +
    '<label>Chia sẻ thư mục cho em (Gmail của em)</label><div class="row"><input class="grow" id="shareEmail" type="email" placeholder="ten@gmail.com"><button class="btn sm" data-act="share">Chia sẻ</button></div><div class="sub" style="margin-top:4px">Em được quyền sửa trong thư mục này. App của mỗi người chỉ hiện học viên và Note của người đó.</div></div>';
  b += '<div class="card"><b>Học bù và nhắc đóng tiền</b><label>Hạn học bù mặc định (ngày sau buổi nghỉ có phép)</label><input type="number" min="1" max="120" value="' + esc(s.makeupDays) + '" data-set="makeupDays"><div class="sub">Hạn chỉ để nhắc, app không tự trừ buổi. Sửa riêng cho từng học viên trong trang Sửa học viên.</div><label>Báo sắp hết buổi khi còn (buổi)</label><input type="number" min="0" max="20" value="' + esc(s.lowLeft) + '" data-set="lowLeft"></div>';
  if (PLAT !== 'web') b += '<div class="card"><b>Thông báo buổi sáng</b><label><input type="checkbox" style="width:auto" ' + (s.morningOn ? 'checked' : '') + ' data-set="morningOn"> Báo lịch dạy mỗi sáng</label><label>Giờ báo</label><input type="time" value="' + esc(s.morningAt) + '" data-set="morningAt">' + (PLAT === 'pc' ? '<div class="sub">Trên PC, app cần đang mở (hoặc thu nhỏ xuống khay) thì mới báo.</div>' : '') + '</div>';
  if (PLAT === 'pc') b += '<div class="card"><b>Google trên PC</b><div class="sub" id="pcG">Đang kiểm tra…</div><label>Client ID</label><input id="pcCid" placeholder="…apps.googleusercontent.com"><label>Client secret</label><input id="pcSec" type="password"><div class="foot" style="justify-content:flex-start"><button class="btn sm" data-act="pcClient">Lưu</button></div><div class="sub">Dùng cùng Client ID / secret với Story Notebook trên PC.</div></div>';
  if (PLAT === 'web') b += '<div class="card"><b>Client ID web</b><div class="sub">' + (webClientId() ? 'Đã có.' : 'Chưa có.') + '</div><label>Dán Client ID (nếu được nhờ)</label><div class="row"><input class="grow" id="webCid" placeholder="…apps.googleusercontent.com"><button class="btn sm" data-act="webClient">Lưu</button></div></div>';
  b += chatSettings();
  b += '<div class="card"><b>Sắp có</b><div class="sub">Thông báo tin nhắn đẩy tới máy ngay cả khi tắt app (cần Firebase).<br>Đợt 3: widget Android, lịch "Dạy đàn" trên Google Calendar.</div></div>';
  b += '<div class="sub" style="text-align:center;margin:16px">App Dạy đàn ' + VER + ' · ' + { web: 'bản web', android: 'Android', pc: 'PC' }[PLAT] + '</div>';
  if (PLAT === 'pc') setTimeout(async () => { try { const g = await ddDesk.gStatus(); const el = $('#pcG'); if (el) el.textContent = (g.client ? 'Đã có Client ID.' : 'Chưa có Client ID.') + (g.signedIn ? ' Đã đăng nhập ' + g.email + '.' : ''); } catch { /* */ } }, 0);
  return { title: 'Cài đặt', body: b };
}
function renderWelcome() {
  const noId = PLAT === 'web' && !webClientId();
  $('#app').innerHTML = '<div class="main"><div class="scroll"><div class="welcome"><div style="font-size:54px">🎹</div><h1>Dạy đàn</h1><p class="sub">Quản lý học viên, điểm danh, lịch dạy. Dữ liệu lưu trong Google Drive của bạn.</p>' +
    (PLAT === 'pc' ? '<div class="card" style="text-align:left"><b>Lần đầu trên PC</b><label>Client ID (giống Story Notebook)</label><input id="pcCid" placeholder="…apps.googleusercontent.com"><label>Client secret</label><input id="pcSec" type="password"><div class="foot"><button class="btn sm" data-act="pcClient">Lưu</button></div></div>' : '') +
    (noId ? '<div class="card" style="text-align:left"><label>Dán Client ID được gửi cho bạn</label><input id="webCid" placeholder="…apps.googleusercontent.com"><div class="foot"><button class="btn sm" data-act="webClient">Lưu</button></div></div>' : '') +
    '<button class="btn pri" data-act="signIn"' + (noId ? ' disabled' : '') + '>Đăng nhập Google</button><p class="sub" id="wErr"></p></div></div></div>';
}
async function renderPickFolder(list) {
  const box = (h) => { $('#app').innerHTML = '<div class="main"><div class="scroll"><div class="welcome"><div style="font-size:44px">📁</div><h1>Chọn thư mục dữ liệu</h1><p class="sub">' + esc(EMAIL) + '</p>' + h + '<button class="btn" data-act="signOut">Đăng xuất</button></div></div></div>'; };
  if (!list) {
    box('<p class="sub">Đang tìm thư mục "Dạy đàn" trên Google Drive…</p>');
    try { list = await findFolders(); } catch (e) { box('<div class="banner bad">' + esc(e instanceof NeedSignin ? 'Cần đăng nhập lại.' : e.message) + '</div><button class="btn pri" data-act="signIn">Thử lại</button>'); return; }
  }
  renderPickFolder.list = list;
  box((list.length ? '<p>Thấy thư mục này:</p>' + list.map((f, i) => '<button class="btn pri" data-act="useFolder" data-i="' + i + '">📁 ' + esc(f.name) + (f.owner && f.owner !== EMAIL ? '<br><small>của ' + esc(f.owner) + '</small>' : '') + '</button>').join('') : '<p class="sub">Chưa thấy thư mục nào. Nếu anh/chị đã chia sẻ thư mục cho bạn, mở email mời rồi bấm Tìm lại.</p>') +
    '<button class="btn" data-act="findAgain">🔍 Tìm lại</button><button class="btn" data-act="newFolder">＋ Tạo thư mục mới "Dạy đàn"</button>');
}

/* ---------- sheets ---------- */
function openSheet(html, onClose) { const sh = $('#sheet'); sh.innerHTML = '<div class="in">' + html + '</div>'; sh.classList.remove('hide'); openSheet.onClose = onClose || null; }
function closeSheet(save = true) { const f = openSheet.onClose; openSheet.onClose = null; if (save && f) f(); $('#sheet').classList.add('hide'); $('#sheet').innerHTML = ''; rerender(); }
const hd = (t) => '<div class="hd"><h3>' + t + '</h3><button class="ic" data-act="close">✕</button></div>';
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const ta = (id, label, v, ph) => '<label>' + label + '</label><div class="row" style="flex-wrap:nowrap;align-items:flex-start"><textarea id="' + id + '" placeholder="' + esc(ph || '') + '">' + esc(v || '') + '</textarea>' + (SR ? '<button class="btn mic" data-act="mic" data-for="' + id + '" title="Nói để ghi">🎤</button>' : '') + '</div>';

function sesSheet(k) {
  const o = occByKey(k); if (!o) return;
  const s = stu(o.sid), a = o.a || {}, st = stOf(o), c = counts(o.sid);
  let h = hd(esc(s.name));
  h += '<div class="sub">' + WDL[dOf(o.d).getDay()] + ' ' + dmy(o.d) + ' · ' + o.t + ' (' + o.dur + ' phút)' + (s.area ? ' · ' + esc(s.area) : '') + (o.moved ? ' · dời từ ' + dm(o.od) + ' ' + o.ot : '') + '</div>';
  h += '<div class="row" style="margin-top:6px"><span class="chip">Còn ' + c.left + '/' + c.total + ' buổi</span>' + (o.x && o.x.mkOf ? '<span class="chip warn">Buổi học bù</span>' : '') + (s.maps ? '<a class="chip" href="' + esc(s.maps) + '" target="_blank" rel="noopener">📍 Bản đồ</a>' : '') + '<button class="chip" style="border:0" data-act="openStu" data-id="' + s.id + '">Trang học viên ›</button></div>';
  h += '<div class="att">' + ['present', 'absent', 'excused'].map((x) => '<button class="' + x + (st === x ? ' on' : '') + '" data-act="att" data-k="' + esc(k) + '" data-st="' + x + '">' + ST[x] + '</button>').join('') + '</div>';
  if (st === 'excused' && a.mk) h += '<div class="banner">Chờ học bù, hạn ' + dmy(a.mk.due) + (a.mk.ded ? ' · đã trừ buổi' : '') + '</div>';
  if (st === 'cancel') h += '<div class="banner">Buổi này đã hủy (không trừ buổi). <button class="btn sm" data-act="uncancel" data-k="' + esc(k) + '">Bỏ hủy</button></div>';
  h += ta('fLearn', 'Hôm nay đã học gì', a.learned, 'Bài, đoạn, kỹ thuật…') + ta('fWeak', 'Chỗ còn yếu', a.weak) + ta('fHw', 'Bài về nhà', a.hw);
  const songs = live('songs').filter((z) => z.sid === s.id && z.status !== 'done');
  h += '<label>Tiến độ bài (bấm để đổi)</label><div class="card songs" style="margin:0">' + songRows(songs) + '<div class="row" style="margin-top:8px"><input class="grow" placeholder="Tên bài mới" data-song-new="' + s.id + '"><button class="btn sm" data-act="addSong" data-sid="' + s.id + '">＋</button></div></div>';
  h += '<div class="foot"><button class="btn sm" data-act="moveSes" data-k="' + esc(k) + '">Dời buổi</button>' + (st !== 'cancel' ? '<button class="btn sm" data-act="cancelSes" data-k="' + esc(k) + '">Hủy buổi</button>' : '') + (o.x ? '<button class="btn sm bad" data-act="delExtra" data-id="' + o.x.id + '">Xoá buổi lẻ</button>' : '') + '<button class="btn pri" data-act="close">Lưu</button></div>';
  openSheet(h, () => {
    const f = { learned: $('#fLearn').value.trim(), weak: $('#fWeak').value.trim(), hw: $('#fHw').value.trim() };
    const cur = get('att', k) || {};
    if (['learned', 'weak', 'hw'].some((x) => (cur[x] || '') !== f[x])) put('att', Object.assign({ id: k, sid: o.sid, d0: o.d }, cur, f));
  });
}
function addSesSheet(d, sid, mkOf) {
  const studs = live('students').filter((s) => !s.off).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  if (!studs.length) return toast('Thêm học viên trước.');
  const h = hd(mkOf ? 'Xếp buổi học bù' : 'Thêm buổi') + '<label>Học viên</label><select id="xS">' + studs.map((s) => '<option value="' + s.id + '"' + (s.id === sid ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</select>' +
    '<div class="row"><div class="grow"><label>Ngày</label><input type="date" id="xD" value="' + (d || today()) + '"></div><div class="grow"><label>Giờ</label><input type="time" id="xT" value="' + (d ? '17:00' : nowHM()) + '"></div><div style="width:90px"><label>Phút</label><input type="number" id="xM" value="60"></div></div>' +
    '<div class="sub" style="margin-top:6px">Buổi lẻ (một lần). Lịch hằng tuần đặt trong trang Sửa học viên.</div><div class="foot"><button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="saveExtra" data-mk="' + esc(mkOf || '') + '">Thêm</button></div>';
  openSheet(h);
}
function editStuSheet(id) {
  const s = id ? stu(id) : { slots: [], start: today() };
  const f = (k, label, type = 'text', ph = '') => '<label>' + label + '</label><input id="s_' + k + '" type="' + type + '" value="' + esc(s[k] || '') + '" placeholder="' + esc(ph) + '">';
  let h = hd(id ? 'Sửa học viên' : 'Thêm học viên') + f('name', 'Tên *') + '<div class="row"><div class="grow">' + f('age', 'Tuổi', 'number') + '</div><div class="grow">' + f('level', 'Trình độ', 'text', 'Mới học, Cấp 2…') + '</div></div>' + f('job', 'Nghề nghiệp') + f('addr', 'Địa chỉ nhà') + f('area', 'Khu vực ngắn (hiện trên lịch)', 'text', 'Q12, Gò Vấp…') + f('maps', 'Link Google Maps', 'url', 'https://maps.app.goo.gl/…') + f('contact', 'Liên hệ (số điện thoại, Zalo…)');
  h += '<label>Lịch học trong tuần</label><div id="slots">' + (s.slots || []).map(slotRow).join('') + '</div><button class="btn sm" data-act="addSlot">＋ Thêm giờ học</button>';
  h += '<div class="row"><div class="grow">' + f('start', 'Bắt đầu học từ', 'date') + '</div><div class="grow">' + f('makeupDays', 'Hạn học bù riêng (ngày)', 'number', 'mặc định ' + S().makeupDays) + '</div></div>';
  h += '<label>Ghi chú</label><textarea id="s_note">' + esc(s.note || '') + '</textarea>';
  if (id) h += '<label><input type="checkbox" id="s_off" style="width:auto" ' + (s.off ? 'checked' : '') + '> Đã nghỉ học (ẩn khỏi lịch từ hôm nay)</label>';
  h += '<div class="foot">' + (id ? '<button class="btn bad" data-act="delStu" data-id="' + id + '">Xoá</button>' : '') + '<button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="saveStu" data-id="' + (id || '') + '">Lưu</button></div>';
  openSheet(h);
}
const slotRow = (z = { wd: 1, t: '17:00', dur: 60 }) => '<div class="slot"><select>' + [1, 2, 3, 4, 5, 6, 0].map((w) => '<option value="' + w + '"' + (+z.wd === w ? ' selected' : '') + '>' + WDL[w] + '</option>').join('') + '</select><input type="time" value="' + esc(z.t) + '"><input type="number" value="' + esc(z.dur || 60) + '" style="max-width:76px" title="phút"><button class="ic" data-act="rmSlot">✕</button></div>';
function packSheet(id) {
  const p = id ? get('packs', id) : { n: 8, paid: today() };
  openSheet(hd(id ? 'Sửa gói học' : 'Gói học mới') + '<div class="row"><div class="grow"><label>Số buổi</label><input id="p_n" type="number" min="1" value="' + esc(p.n) + '"></div><div class="grow"><label>Học phí</label><input id="p_fee" inputmode="numeric" value="' + esc(p.fee || '') + '" placeholder="1.600.000"></div></div><label>Ngày đóng tiền</label><input id="p_paid" type="date" value="' + esc(p.paid || '') + '"><label>Ghi chú</label><input id="p_note" value="' + esc(p.note || '') + '"><div class="foot">' + (id ? '<button class="btn bad" data-act="delPack" data-id="' + id + '">Xoá</button>' : '') + '<button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="savePack" data-id="' + (id || '') + '">Lưu</button></div>');
}
function noteSheet(id) {
  const n = id ? get('notes', id) : { tab: UI.ntab === 'all' ? '' : UI.ntab };
  const tabs = live('tabs').sort((a, b) => (a.o || 0) - (b.o || 0));
  const nid = id || uid();
  openSheet(hd(id ? 'Note' : 'Note mới') + '<input id="n_t" placeholder="Tiêu đề" value="' + esc(n.title || '') + '" style="font-weight:600">' + '<div class="row" style="flex-wrap:nowrap;align-items:flex-start;margin-top:8px"><textarea id="n_b" style="min-height:220px" placeholder="Viết gì đó…">' + esc(n.body || '') + '</textarea>' + (SR ? '<button class="btn mic" data-act="mic" data-for="n_b">🎤</button>' : '') + '</div><label>Tab</label><select id="n_tab"><option value="">(không có tab)</option>' + tabs.map((t) => '<option value="' + t.id + '"' + (n.tab === t.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</select><div class="foot">' + (id ? '<button class="btn bad" data-act="delNote" data-id="' + id + '">Xoá</button>' : '') + '<button class="btn pri" data-act="close">Xong</button></div>', () => {
    const v = { title: $('#n_t').value.trim(), body: $('#n_b').value, tab: $('#n_tab').value };
    const cur = get('notes', nid);
    if (!cur && !v.title && !v.body.trim()) return;
    if (cur && cur.title === v.title && cur.body === v.body && (cur.tab || '') === v.tab) return;
    put('notes', Object.assign({ id: nid, c: Date.now() }, cur || {}, v));
  });
}
function tabMenu(id) {
  const t = get('tabs', id); if (!t) return;
  openSheet(hd('Tab "' + esc(t.name) + '"') + '<div class="menu"><button class="btn" data-act="tabRen" data-id="' + id + '">✏️ Đổi tên</button><button class="btn" data-act="tabMove" data-id="' + id + '" data-n="-1">← Dời sang trái</button><button class="btn" data-act="tabMove" data-id="' + id + '" data-n="1">Dời sang phải →</button><button class="btn bad" data-act="tabDel" data-id="' + id + '">🗑 Xoá tab (Note trong tab vẫn còn)</button></div>');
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
const ACT = {
  tab: (d) => { UI.tab = d.t; UI.sid = ''; render(); if (d.t === 'chat') { const sc = $('#scroll'); if (sc) sc.scrollTop = sc.scrollHeight; chPoll(); chTick(); } },
  view: (d) => { UI.view = d.v; localStorage.setItem('dd.view', d.v); render(); },
  wk: (d) => { UI.week = +d.n ? addDays(UI.week, +d.n) : mondayOf(today()); render(); },
  more: (d) => { if (d.w === 'back') UI.back += 7; else UI.ahead += 28; rerender(); },
  goSettings: () => { UI.tab = 'set'; UI.sid = ''; render(); },
  ses: (d) => sesSheet(d.k),
  addSes: (d) => addSesSheet(d.d, UI.tab === 'stu' ? UI.sid : ''),
  att: (d) => { const o = occByKey(d.k); setAtt(o, d.st); const keep = { l: $('#fLearn').value, w: $('#fWeak').value, h: $('#fHw').value }; sesSheet(d.k); $('#fLearn').value = keep.l; $('#fWeak').value = keep.w; $('#fHw').value = keep.h; },
  cancelSes: (d) => { if (!confirm('Hủy buổi này? Không trừ buổi, không cần học bù.')) return; const o = occByKey(d.k); const a = Object.assign({ id: d.k, sid: o.sid, d0: o.d }, get('att', d.k) || {}, { cancel: 1 }); delete a.st; delete a.mk; put('att', a); closeSheet(false); toast('Đã hủy buổi'); },
  uncancel: (d) => { const a = Object.assign({}, get('att', d.k)); delete a.cancel; put('att', a); sesSheet(d.k); },
  moveSes: (d) => { const o = occByKey(d.k); openSheet(hd('Dời buổi') + '<div class="row"><div class="grow"><label>Ngày mới</label><input type="date" id="mD" value="' + o.d + '"></div><div class="grow"><label>Giờ mới</label><input type="time" id="mT" value="' + o.t + '"></div></div><div class="foot"><button class="btn" data-act="ses" data-k="' + esc(d.k) + '">Quay lại</button><button class="btn pri" data-act="saveMove" data-k="' + esc(d.k) + '">Dời</button></div>'); },
  saveMove: (d) => {
    const o = occByKey(d.k), nd = $('#mD').value, nt = $('#mT').value; if (!nd || !nt) return toast('Chọn ngày và giờ.');
    if (o.x) put('extra', Object.assign({}, o.x, { d: nd, t: nt }));
    else { const a = Object.assign({ id: d.k, sid: o.sid }, get('att', d.k) || {}); const [, od, ot] = d.k.split('|'); if (nd === od && nt === ot) delete a.moveTo; else { a.moveTo = { d: nd, t: nt }; a.dur = o.dur; } a.d0 = nd; put('att', a); }
    closeSheet(false); toast('Đã dời sang ' + dm(nd) + ' ' + nt);
  },
  saveExtra: (d) => {
    const sid = $('#xS').value, dd = $('#xD').value, t = $('#xT').value; if (!sid || !dd || !t) return toast('Chọn đủ học viên, ngày, giờ.');
    const x = { id: uid(), sid, d: dd, t, dur: +$('#xM').value || 60 }; if (d.mk) x.mkOf = d.mk;
    put('extra', x); closeSheet(false); toast('Đã thêm buổi ' + dm(dd) + ' ' + t);
  },
  delExtra: (d) => { if (!confirm('Xoá buổi lẻ này?')) return; del('extra', d.id); del('att', 'x:' + d.id); closeSheet(false); },
  todaySes: () => {
    const sid = UI.sid, o = occsOn(today()).find((z) => z.sid === sid);
    if (o) return sesSheet(o.k);
    const x = { id: uid(), sid, d: today(), t: nowHM(), dur: 60 }; put('extra', x); sesSheet('x:' + x.id);
  },
  mkList: () => openSheet(hd('Quá hạn học bù') + makeups().filter((m) => m.over).map(mkCard).join('')),
  unList: () => openSheet(hd('Chưa điểm danh') + unmarked().reverse().map((o) => sesCard(o)).join('')),
  mkPlan: (d) => { const a = get('att', d.k); addSesSheet('', a.sid, d.k); },
  mkExt: (d) => { const a = Object.assign({}, get('att', d.k)); const base = a.mk.due > today() ? a.mk.due : today(); a.mk = Object.assign({}, a.mk, { due: addDays(base, mkDays(a.sid)) }); put('att', a); toast('Gia hạn đến ' + dmy(a.mk.due)); refreshSheet(); },
  mkDed: (d) => { if (!confirm('Trừ 1 buổi cho buổi nghỉ này?')) return; const a = Object.assign({}, get('att', d.k)); a.mk = Object.assign({}, a.mk, { ded: 1 }); put('att', a); toast('Đã trừ 1 buổi'); refreshSheet(); },
  mkWaive: (d) => { if (!confirm('Không học bù và không trừ buổi?')) return; const a = Object.assign({}, get('att', d.k)); a.mk = Object.assign({}, a.mk, { waive: 1 }); put('att', a); refreshSheet(); },
  openStu: (d) => { $('#sheet').classList.add('hide'); openSheet.onClose && closeSheetQuiet(); UI.tab = 'stu'; UI.sid = d.id; render(); $('#scroll').scrollTop = 0; },
  backStu: () => { UI.sid = ''; render(); },
  editStu: (d) => editStuSheet(d.id || ''),
  addSlot: () => $('#slots').insertAdjacentHTML('beforeend', slotRow()),
  rmSlot: (d, el) => el.closest('.slot').remove(),
  saveStu: (d) => {
    const v = (k) => ($('#s_' + k) ? $('#s_' + k).value.trim() : '');
    const name = v('name'); if (!name) return toast('Nhập tên học viên.');
    const slots = [...document.querySelectorAll('#slots .slot')].map((r) => { const [w, t, m] = r.querySelectorAll('select,input'); return { wd: +w.value, t: t.value, dur: +m.value || 60 }; }).filter((z) => z.t);
    const old = d.id ? stu(d.id) : null;
    const s = Object.assign({}, old || { id: uid() }, { name, age: v('age'), level: v('level'), job: v('job'), addr: v('addr'), area: v('area'), maps: v('maps'), contact: v('contact'), start: v('start'), makeupDays: v('makeupDays'), note: v('note'), slots });
    const off = $('#s_off') && $('#s_off').checked; s.off = off ? (old && old.off) || addDays(today(), -1) : '';
    put('students', s); closeSheet(false); toast('Đã lưu ' + name);
  },
  delStu: (d) => { const s = stu(d.id); if (!confirm('Xoá hẳn học viên ' + s.name + ' và các buổi đã ghi? (Muốn giữ lịch sử thì chọn "Đã nghỉ học")')) return; del('students', d.id); live('att').filter((a) => a.sid === d.id).forEach((a) => del('att', a.id)); live('packs').filter((p) => p.sid === d.id).forEach((p) => del('packs', p.id)); live('extra').filter((x) => x.sid === d.id).forEach((x) => del('extra', x.id)); live('songs').filter((x) => x.sid === d.id).forEach((x) => del('songs', x.id)); UI.sid = ''; closeSheet(false); },
  editPack: (d) => packSheet(d.id || ''),
  savePack: (d) => { const n = +$('#p_n').value; if (!n) return toast('Nhập số buổi.'); const p = Object.assign({}, d.id ? get('packs', d.id) : { id: uid(), sid: UI.sid }, { n, fee: $('#p_fee').value.trim(), paid: $('#p_paid').value, note: $('#p_note').value.trim() }); put('packs', p); closeSheet(false); },
  delPack: (d) => { if (!confirm('Xoá gói học này?')) return; del('packs', d.id); closeSheet(false); },
  addSong: (d) => { const i = document.querySelector('[data-song-new="' + d.sid + '"]'); const name = i.value.trim(); if (!name) return; put('songs', { id: uid(), sid: d.sid, name, status: 'new' }); refreshSheet(); },
  songSt: (d) => { const z = get('songs', d.id); const nx = { new: 'doing', doing: 'done', done: 'new' }[z.status || 'new']; put('songs', Object.assign({}, z, { status: nx })); refreshSheet(); },
  songDel: (d) => { if (confirm('Xoá bài này khỏi danh sách?')) { del('songs', d.id); refreshSheet(); } },
  ntab: (d) => { UI.ntab = d.id; render(); },
  addTab: () => { const name = prompt('Tên tab mới'); if (!name || !name.trim()) return; const id = uid(); put('tabs', { id, name: name.trim(), o: live('tabs').length }); UI.ntab = id; render(); },
  tabRen: (d) => { const t = get('tabs', d.id); const name = prompt('Tên mới', t.name); if (name && name.trim()) put('tabs', Object.assign({}, t, { name: name.trim() })); closeSheet(false); },
  tabMove: (d) => { const list = live('tabs').sort((a, b) => (a.o || 0) - (b.o || 0)); const i = list.findIndex((t) => t.id === d.id), j = i + +d.n; if (j < 0 || j >= list.length) return; const [m] = list.splice(i, 1); list.splice(j, 0, m); reorderTabs(list); closeSheet(false); },
  tabDel: (d) => { if (!confirm('Xoá tab này? Các Note trong tab chuyển về "không có tab".')) return; live('notes').filter((n) => n.tab === d.id).forEach((n) => put('notes', Object.assign({}, n, { tab: '' }))); del('tabs', d.id); UI.ntab = 'all'; closeSheet(false); },
  editNote: (d) => noteSheet(d.id || ''),
  delNote: (d) => { if (!confirm('Xoá Note này?')) return; del('notes', d.id); closeSheet(false); },
  close: () => closeSheet(true),
  mic: (d, el) => {
    if (!SR) return; const box = $('#' + d.for); const r = new SR(); r.lang = 'vi-VN'; r.interimResults = false;
    el.textContent = '⏺'; r.onresult = (e) => { const t = [...e.results].map((x) => x[0].transcript).join(' '); box.value = (box.value ? box.value.replace(/\s*$/, ' ') : '') + t; };
    r.onend = () => (el.textContent = '🎤'); r.onerror = () => { el.textContent = '🎤'; toast('Không nghe được. Có thể dùng nút micro trên bàn phím.'); }; r.start();
  },
  syncNow: () => sync(true).then(() => { toast(SY.err ? 'Chưa đồng bộ được' : 'Đã đồng bộ'); rerender(); }),
  resign: () => { AUTH.token(true).then(() => { SY.need = false; syncUi(); sync(); }).catch((e) => toast(e.message)); },
  share: async () => { const e = $('#shareEmail').value.trim(); if (!/^\S+@\S+\.\S+$/.test(e)) return toast('Nhập đúng địa chỉ Gmail.'); if (!confirm('Chia sẻ thư mục "' + (sst().folderName || 'Dạy đàn') + '" cho ' + e + ' (quyền sửa)?')) return; try { await shareFolder(sst().folderId, e); toast('Đã chia sẻ cho ' + e); } catch (er) { toast(er.message); } },
  changeFolder: () => { if (!confirm('Chọn thư mục khác? Dữ liệu trên máy vẫn giữ và sẽ gộp vào thư mục mới.')) return; const st = sst(); delete st.folderId; delete st.fileId; delete st.mod; delete st.synced; sstSave(st); render(); },
  signIn: () => {
    const w = $('#wErr'); if (w) w.textContent = '';
    AUTH.token(true).then(finishSignIn).then(() => { render(); if (sst().folderId) sync(); }).catch((e) => { if (w) w.textContent = e.message; else toast(e.message); });
  },
  signOut: async () => { if (!confirm('Đăng xuất khỏi ' + EMAIL + '? Dữ liệu đã đồng bộ vẫn nằm trên Drive.')) return; await AUTH.signOut().catch(() => {}); EMAIL = ''; ME = ''; localStorage.removeItem('dd.email'); render(); },
  findAgain: () => renderPickFolder(),
  asPick: async () => {
    const st = sst(); if (!st.folderId) return toast('Chọn thư mục trước.');
    let ems = [];
    try { const r = await api('files?q=' + q("'" + st.folderId + "' in parents and name contains 'gv-' and trashed=false") + '&fields=files(name)' + ALL); ems = (r.files || []).map((f) => (f.name.match(/^gv-(.+)\.json$/) || [])[1]).filter((e) => e && e !== EMAIL); } catch (e) { return toast(e.message); }
    openSheet(hd('Tài khoản chính') + '<p class="sub">Nếu ' + esc(EMAIL) + ' là tài khoản phụ của bạn, chọn tài khoản chính để máy này hiện đúng học viên, Note và chat của bạn. Chỉ áp dụng trên máy này. Đừng chọn tài khoản của người khác.</p>' +
      (ems.length ? ems.map((e) => '<button class="btn" style="width:100%;margin-top:8px" data-act="asSet" data-e="' + esc(e) + '">' + esc(e) + '</button>').join('') : '<p class="sub">Chưa thấy tài khoản nào khác trong thư mục. Mở app bằng tài khoản chính và đồng bộ một lần trước.</p>'));
  },
  asSet: (d) => {
    const e = d.e; if (!e || e === EMAIL) return;
    if (!confirm('Máy này sẽ dùng dữ liệu của ' + e + '. Học viên đã thêm bằng ' + EMAIL + ' (nếu có) không hiện nữa nhưng vẫn còn trên Drive. Tiếp tục?')) return;
    const old = sst(); localStorage.setItem('dd.as.' + EMAIL, e); ME = e; loadLocal();
    const st = sst(); if (!st.folderId) { Object.assign(st, { folderId: old.folderId, folderName: old.folderName, synced: -1 }); delete st.fileId; delete st.mod; sstSave(st); }
    closeSheet(false); toast('Đã nối với ' + e); sync(); chPoll(true);
  },
  asOff: () => {
    if (!confirm('Thôi dùng dữ liệu của ' + ME + ' trên máy này?')) return;
    const old = sst(); localStorage.removeItem('dd.as.' + EMAIL); ME = EMAIL; loadLocal();
    const st = sst(); if (!st.folderId) { Object.assign(st, { folderId: old.folderId, folderName: old.folderName, synced: -1 }); delete st.fileId; delete st.mod; sstSave(st); }
    render(); sync(); chPoll(true);
  },
  useFolder: (d) => { const f = renderPickFolder.list[+d.i]; const st = sst(); Object.assign(st, { folderId: f.id, folderName: f.name }); delete st.fileId; delete st.mod; st.synced = -1; sstSave(st); render(); sync(); },
  newFolder: async () => { if (!confirm('Tạo thư mục "Dạy đàn" trong Google Drive của ' + EMAIL + '?')) return; try { const f = await makeFolder(); renderPickFolder.list = [f]; ACT.useFolder({ i: 0 }); toast('Đã tạo thư mục'); } catch (e) { toast(e.message); } },
  webClient: () => { const v = $('#webCid').value.trim(); if (!/\.apps\.googleusercontent\.com$/.test(v)) return toast('Client ID phải kết thúc bằng .apps.googleusercontent.com'); localStorage.setItem('dd.webClient', v); toast('Đã lưu'); render(); },
  pcClient: async () => { try { await ddDesk.setClient($('#pcCid').value, $('#pcSec').value); toast('Đã lưu'); render(); } catch (e) { toast(e.message); } },
};
function refreshSheet() { const sh = $('#sheet'); if (sh.classList.contains('hide')) return rerender(); const k = sh.querySelector('[data-act="att"]'); if (k) { const keep = { l: $('#fLearn').value, w: $('#fWeak').value, h: $('#fHw').value }; sesSheet(k.dataset.k); $('#fLearn').value = keep.l; $('#fWeak').value = keep.w; $('#fHw').value = keep.h; } else if (sh.querySelector('.card .btn[data-act="mkPlan"]')) { const over = sh.querySelector('h3').textContent.includes('Quá hạn'); if (over) ACT.mkList(); else closeSheet(false); } else closeSheet(false); rerender(); }
function closeSheetQuiet() { const f = openSheet.onClose; openSheet.onClose = null; if (f) f(); $('#sheet').classList.add('hide'); $('#sheet').innerHTML = ''; }

document.addEventListener('click', (e) => {
  if (e.target.id === 'sheet') return closeSheet(true);
  const el = e.target.closest('[data-act]'); if (!el || el.disabled) return;
  const f = ACT[el.dataset.act]; if (!f) return;
  e.preventDefault(); f(el.dataset, el);
});
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.in) { UI[el.dataset.in] = el.value; clearTimeout(document.t); document.t = setTimeout(() => { render(); const i = document.querySelector('[data-in="' + el.dataset.in + '"]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); }
});
document.addEventListener('change', (e) => {
  const el = e.target; if (!el.dataset.set) return;
  const k = el.dataset.set, v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Math.max(0, +el.value || 0) : el.value;
  setS({ [k]: v }); toast('Đã lưu');
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#sheet').classList.contains('hide')) closeSheet(true); if (e.key === 'Enter' && e.target.dataset && e.target.dataset.songNew) { e.preventDefault(); ACT.addSong({ sid: e.target.dataset.songNew }); } });
if (PLAT === 'android') document.addEventListener('backbutton', () => { if (!$('#sheet').classList.contains('hide')) closeSheet(true); else if (UI.sid) ACT.backStu(); }, false);
if (window.DDCap && DDCap.App) DDCap.App.addListener('backButton', () => { if (!$('#sheet').classList.contains('hide')) closeSheet(true); else if (UI.sid) ACT.backStu(); else if (UI.tab !== 'cal') ACT.tab({ t: 'cal' }); else DDCap.App.minimizeApp(); });

/* ---------- chat (round 2) ----------
   Each teacher writes only their own file chat-<email>.json in the shared folder (no write clashes);
   the app reads every chat-*.json and shows one conversation. Files go to the sub-folder "Tệp chat".
   @Gemini answers are written by the asker's app into the asker's own file (ai: 1).
   Real push (Firebase) is not wired yet: messages arrive while the app is open (or in the PC tray). */
const CH = { mine: null, others: {}, poll: 0, busy: false, blobs: {}, sending: false, view: 'msg', aiBusy: false };
const chKey = () => key('chat');
function chLoad() {
  try { const c = JSON.parse(localStorage.getItem(chKey()) || 'null') || {}; CH.mine = c.mine || null; CH.others = c.others || {}; CH.read = c.read || 0; CH.seen = c.seen || 0; } catch { CH.mine = null; CH.others = {}; CH.read = 0; CH.seen = 0; }
  if (!CH.mine) CH.mine = { v: 1, email: ME, name: myName(), msgs: [] };
}
function chSave() { localStorage.setItem(chKey(), JSON.stringify({ mine: CH.mine, others: CH.others, read: CH.read, seen: CH.seen })); }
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
  CH.mine.name = myName();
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
  CH.mine.pend = 0; sstSave(st); chSave();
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
      const looking = UI.tab === 'chat' && !document.hidden;
      if (looking) CH.read = CH.seen;
      chSave();
      if (fresh.length && !looking && !quiet) { const m = fresh[fresh.length - 1]; notify(m.name, S().chatHide ? 'Có tin nhắn mới' : unmask(m.text || (m.files && m.files.length ? '📎 ' + m.files[0].name : '')).slice(0, 120), { chat: 1 }); }
      if (UI.tab === 'chat') chRender(); else navBadge();
    }
  } catch (e) { if (e instanceof NeedSignin) { SY.need = true; syncUi(); } }
  finally { CH.busy = false; }
}
function chTick() { clearTimeout(CH.poll); const fast = UI.tab === 'chat' && !document.hidden; CH.poll = setTimeout(() => { if (!document.hidden || PLAT === 'pc') chPoll(); chTick(); }, fast ? 12000 : 45000); }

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

/* ---------- chat view ---------- */
function mdLite(t) { return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|\n)[*-] /g, '$1• ').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/@Gemini/gi, '<span class="chip">@Gemini</span>').replace(/\n/g, '<br>'); }
function fileChip(f) {
  const img = /^image\//.test(f.mime || '') && f.size < 8e6;
  return '<a class="cfile" href="' + esc(f.link) + '" target="_blank" rel="noopener">' + (img ? '<img data-img="' + esc(f.id) + '" alt="">' : '📄') + '<span><b>' + esc(f.name) + '</b><small>' + kb(f.size || 0) + '</small></span></a>';
}
function viewChat() {
  const ms = allMsgs();
  const tabs = '<div class="seg" style="margin:10px 12px 0"><button class="' + (CH.view === 'msg' ? 'on' : '') + '" data-act="chView" data-v="msg">Tin nhắn</button><button class="' + (CH.view === 'files' ? 'on' : '') + '" data-act="chView" data-v="files">Tệp</button></div>';
  if (CH.view === 'files') {
    const fs = []; ms.forEach((m) => (m.files || []).forEach((f) => fs.push({ f, m })));
    return { title: 'Chat', body: tabs + '<div class="pad">' + (fs.reverse().map(({ f, m }) => '<div class="card" style="padding:8px">' + fileChip(f) + '<div class="sub">' + esc(m.name) + ' · ' + new Date(m.ts).toLocaleString('vi-VN') + '</div></div>').join('') || '<div class="sub" style="text-align:center;margin:30px">Chưa có tệp nào.</div>') + '</div>' };
  }
  let last = '', b = '';
  for (const m of ms) {
    const d = new Date(m.ts).toLocaleDateString('vi-VN'); if (d !== last) { b += '<div class="cday">' + d + '</div>'; last = d; }
    const cls = m.ai ? 'ai' : m.mine ? 'me' : 'you';
    b += '<div class="msg ' + cls + '">' + (m.mine ? '' : '<div class="who">' + (m.ai ? '✨ ' : '') + esc(m.name) + '</div>') + (m.text ? '<div class="tx">' + mdLite(m.ai ? unmask(m.text) : m.text) + '</div>' : '') + (m.files || []).map(fileChip).join('') + '<div class="tm">' + new Date(m.ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) + '</div></div>';
  }
  if (CH.aiBusy) b += '<div class="msg ai"><div class="who">✨ Gemini</div><div class="tx">Đang nghĩ…</div></div>';
  if (!ms.length) b = '<div class="sub" style="text-align:center;margin:30px 20px">Nhắn cho nhau ở đây. Gõ <b>@Gemini</b> để hỏi AI, ví dụ: "@Gemini tuần này ai sắp hết buổi?"</div>';
  const comp = '<div class="comp"><button class="ic" data-act="chFile" title="Gửi tệp">📎</button><button class="chip" data-act="chAt" style="border:0">@Gemini</button><textarea id="chIn" rows="1" placeholder="Nhắn tin…"></textarea><button class="btn pri sm" data-act="chSend">Gửi</button><input type="file" id="chPick" multiple hidden></div>';
  return { title: 'Chat', body: tabs + '<div class="msgs" id="msgs">' + b + '</div>', after: comp };
}
function chRender(bottom) {
  if (UI.tab !== 'chat' || !$('#app')) return navBadge();
  const keep = $('#chIn') ? $('#chIn').value : '';
  const el = $('#msgs'); const atEnd = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  rerender(); if ($('#chIn')) $('#chIn').value = keep;
  if (bottom || atEnd) { const s = $('#scroll'); if (s) s.scrollTop = s.scrollHeight; }
}
function chAfterRender() {
  if (UI.tab !== 'chat') return;
  CH.read = Math.max(CH.read || 0, CH.seen || 0, ...allMsgs().map((m) => m.ts)); chSave(); navBadge();
  document.querySelectorAll('img[data-img]').forEach((im) => { const f = allMsgs().flatMap((m) => m.files || []).find((x) => x.id === im.dataset.img); if (f && !DEMO) imgUrl(f).then((u) => (im.src = u)).catch(() => im.replaceWith('🖼')); else im.replaceWith('🖼'); });
  const pick = $('#chPick'); if (pick) pick.onchange = () => { if (pick.files.length) chAttach([...pick.files]); pick.value = ''; };
  const ta = $('#chIn'); if (ta) { ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && PLAT !== 'android') { e.preventDefault(); ACT.chSend(); } }; ta.oninput = () => { ta.style.height = 'auto'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; }; }
}
function navBadge() { const n = unread(); const b = document.querySelector('.nav [data-t="chat"] i'); if (b) { b.textContent = n > 9 ? '9+' : n; b.classList.toggle('hide', !n); } try { if (navigator.setAppBadge) n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } catch { /* */ } }
Object.assign(ACT, {
  chView: (d) => { CH.view = d.v; render(); },
  chSend: () => { const i = $('#chIn'); if (!i) return; const v = i.value; i.value = ''; chSend(v); },
  chAt: () => { const i = $('#chIn'); if (!i) return; if (!/@gemini/i.test(i.value)) i.value = '@Gemini ' + i.value; i.focus(); },
  chFile: () => $('#chPick') && $('#chPick').click(),
  gKeySave: async () => { const v = $('#gKey').value.trim(); if (!v) return toast('Dán key trước.'); try { const ms = await gemModels(v); if (!ms.length) throw new Error('Key này không dùng được model Gemini nào.'); localStorage.setItem('dd.gkey.' + EMAIL, v); localStorage.setItem('dd.gmodel', ms[0]); toast('Đã lưu key · ' + ms[0]); render(); } catch (e) { toast(e.message); } },
  gKeyDel: () => { if (!confirm('Xoá key Gemini khỏi máy này?')) return; localStorage.removeItem('dd.gkey.' + EMAIL); localStorage.removeItem('dd.gmodel'); render(); },
  gModel: async () => { try { const ms = await gemModels(gKey()); openSheet(hd('Chọn model Gemini') + ms.map((m) => '<button class="li" style="width:100%;text-align:left" data-act="gPick" data-m="' + esc(m) + '">' + esc(m) + (m === localStorage.getItem('dd.gmodel') ? ' ✓' : '') + '</button>').join('')); } catch (e) { toast(e.message); } },
  gPick: (d) => { localStorage.setItem('dd.gmodel', d.m); closeSheet(false); toast('Dùng ' + d.m); },
});
function chatSettings() {
  const s = S();
  return '<div class="card"><b>Chat</b><label>Tên của bạn trong chat</label><input value="' + esc(myName()) + '" data-set="myName"><label><input type="checkbox" style="width:auto" ' + (s.chatHide ? 'checked' : '') + ' data-set="chatHide"> Thông báo chỉ ghi "Có tin nhắn mới" (ẩn nội dung)</label><div class="sub">' +
    (PLAT === 'web' ? 'Trên iPhone, tin mới hiện khi mở app (chưa có thông báo đẩy).' : PLAT === 'pc' ? 'Trên PC, app báo tin mới khi đang mở hoặc nằm dưới khay.' : 'Trên Android, app báo tin mới khi đang mở hoặc vừa dùng gần đây.') + '</div></div>' +
    '<div class="card"><b>Gemini</b><div class="sub">' + (gKey() ? 'Đã có key trên máy này ●●●●' + esc(gKey().slice(-4)) + (localStorage.getItem('dd.gmodel') ? ' · ' + esc(localStorage.getItem('dd.gmodel')) : '') : 'Chưa có key. Lấy key miễn phí ở aistudio.google.com (Get API key) rồi dán vào đây.') + '</div>' +
    '<label>Key Gemini (chỉ lưu trên máy này)</label><div class="row"><input class="grow" id="gKey" type="password" placeholder="●●●●●●●●" autocomplete="off"><button class="btn sm" data-act="gKeySave">Lưu</button></div>' +
    (gKey() ? '<div class="foot" style="justify-content:flex-start"><button class="btn sm" data-act="gModel">Chọn model</button><button class="btn sm" data-act="gKeyDel">Xoá key</button></div>' : '') +
    '<div class="sub">Gemini chỉ thấy mã học viên (HV…), số buổi đã học / còn lại, ngày đóng tiền và số tệp. Không thấy tên thật, địa chỉ, liên hệ, ghi chú buổi học, Note riêng hay nội dung tệp.</div></div>';
}

/* ---------- demo data (preview only: ?demo=1) ---------- */
function seedDemo() {
  EMAIL = 'demo@thu'; ME = EMAIL; loadLocal(); if (live('students').length) return;
  const t = today(), wd = dOf(t).getDay();
  const mk = (name, area, slots, n, extra = {}) => { const s = Object.assign({ id: uid(), name, area, slots, start: addDays(t, -30), level: 'Cấp 1', contact: '0901 234 567' }, extra); put('students', s); put('packs', { id: uid(), sid: s.id, n, fee: '1600000', paid: addDays(t, -28) }); return s; };
  const a = mk('Bé An', 'Q12', [{ wd, t: '08:15', dur: 60 }, { wd: (wd + 3) % 7, t: '08:15', dur: 60 }], 8, { maps: 'https://maps.google.com', addr: '12 Lê Văn Khương' });
  const b = mk('Chị Hoa', 'Gò Vấp', [{ wd, t: '10:00', dur: 60 }], 8, { job: 'Kế toán' });
  const c = mk('Minh Khang', 'Q.Tân Bình', [{ wd, t: '17:00', dur: 45 }, { wd: (wd + 2) % 7, t: '18:00', dur: 45 }], 4);
  for (let i = 1; i <= 4; i++) { const ds = addDays(t, -7 * i); put('att', { id: a.id + '|' + ds + '|08:15', sid: a.id, st: i === 2 ? 'excused' : 'present', mk: i === 2 ? { due: addDays(ds, 7) } : undefined, learned: 'Bài Für Elise đoạn ' + i, hw: 'Tập tay trái' }); put('att', { id: c.id + '|' + ds + '|17:00', sid: c.id, st: i === 3 ? 'absent' : 'present' }); }
  put('songs', { id: uid(), sid: a.id, name: 'Für Elise', status: 'doing' }); put('songs', { id: uid(), sid: a.id, name: 'Twinkle Twinkle', status: 'done' }); put('songs', { id: uid(), sid: b.id, name: 'River Flows in You', status: 'new' });
  const tb = uid(); put('tabs', { id: tb, name: 'Ý tưởng', o: 0 }); put('tabs', { id: uid(), name: 'Mua sắm', o: 1 });
  ensureCodes(); const ca = get('students', c.id).code, aa = get('students', a.id).code;
  const T0 = Date.now() - 3600e3; CH.mine = { v: 1, email: ME, name: 'Minh', msgs: [{ id: 'd1', ts: T0, text: 'Chiều nay em dạy thay anh buổi Chị Hoa được không?' }] };
  CH.others = { 'em@thu': { email: 'em@thu', name: 'Em', msgs: [{ id: 'd2', ts: T0 + 600e3, text: 'Được anh, 10h em qua Gò Vấp.' }, { id: 'd3', ts: T0 + 900e3, text: 'Gửi anh bài mới', files: [{ id: 'f1', name: 'River Flows in You.pdf', size: 820000, mime: 'application/pdf', link: '#' }] }] } };
  CH.mine.msgs.push({ id: 'd4', ts: T0 + 1200e3, text: '@Gemini tuần này học viên nào sắp hết buổi?' }, { id: 'd5', ts: T0 + 1210e3, ai: 1, text: 'Chào anh Minh! Theo dữ liệu hiện tại:\n- **' + ca + '** còn 0 buổi, nên nhắc đóng tiền gói mới.\n- **' + aa + '** còn 4/8 buổi và đang chờ 1 buổi học bù.' }); CH.read = T0; chSave();
  put('notes', { id: uid(), title: 'Sách cho Khang', body: 'Mua Bastien cấp 2\nHỏi phụ huynh về đàn ở nhà', tab: tb });
}

/* ---------- start ---------- */
async function boot() {
  if (DEMO) seedDemo(); else if (EMAIL) loadLocal();
  const back = await AUTH.boot().catch(() => false);
  if (PLAT === 'web' && back && !DEMO) { await finishSignIn().catch((e) => (AUTH_ERR = e.message)); }
  render();
  if (AUTH_ERR) { const w = $('#wErr'); if (w) w.textContent = AUTH_ERR; else toast(AUTH_ERR); }
  if (!EMAIL) return;
  ensureCodes();
  if (!DEMO && sst().folderId) { sync(); chPoll(true); }
  chTick(); navBadge();
  notices(); lowCheck();
  setInterval(() => { if (!document.hidden || PLAT === 'pc') { queueSync(100); pcMorningTick(); } }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { queueSync(300); chPoll(); chTick(); if (UI.tab === 'cal' && $('#sheet').classList.contains('hide')) rerender(); } });
  pcMorningTick();
  if (PLAT === 'android') try { DDCap.LocalNotifications.addListener('localNotificationActionPerformed', (a) => { if (a && a.notification && a.notification.extra && a.notification.extra.chat) ACT.tab({ t: 'chat' }); }); } catch { /* */ }
  if (PLAT === 'web' && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
window.DayDan = { sync, chPoll, get data() { return D; }, get chat() { return allMsgs(); } };
boot();
})();
