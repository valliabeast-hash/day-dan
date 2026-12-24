/* App dạy đàn — đợt 8 (20/12/2026): vuốt lịch tháng thả xuống để đổi tháng, nút thanh trên to hơn, về hôm nay thì cuộn tới giờ hiện tại,
 * Tiền gọn lại (thẻ tháng to, Chưa thu chỉ hiện khi có, trung tâm có thanh tiến độ, Thống kê gập lại).
 * Đợt 6 (19/12/2026): học phí có dấu chấm, Đóng sau chưa học xong là nhãn xám, học viên trung tâm theo tháng,
 * bấm ngày trên lịch học viên để sửa buổi, tag trung tâm trên Lịch, Tiền: giờ dạy theo lịch + lương dự kiến.
 * Đợt 5 (19/12/2026): Lịch gộp Điểm danh, tab Tiền (Chưa thu, tháng này, Thống kê), học phí đã/chưa đóng,
 * Đóng trước / Đóng sau, học thử, nơi dạy (trung tâm trả lương theo giờ), Ngưng học, nhắc học bù bằng dải cam.
 * Đợt 3 (18/12/2026): new look, nhận xét, Android widget, in-app update.
 * Đợt 1–2 (17/12/2026).
 * One plain script for the web version (iPhone, GitHub Pages), the Android app (Capacitor, window.DDCap) and the PC app
 * (Electron, window.ddDesk). Data: one JSON file per teacher (gv-<email>.json) in the shared Drive folder "Dạy đàn"
 * (found by its DAY_DAN_APP.json marker). Each record carries u (last change, ms); two copies merge record by record,
 * the newer one wins, deletions are kept as {del:1} so they travel too.
 * Hooks for later rounds: chat / @Gemini / Firebase (đợt 2), Android widget + "Dạy đàn" Google Calendar (đợt 3). */
'use strict';
(function () {
const VER = '18.0';
const SCOPE = 'https://www.googleapis.com/auth/drive';
const COLS = ['students', 'packs', 'att', 'extra', 'songs', 'notes', 'tabs', 'set', 'cmts', 'centers', 'pays', 'priv', 'imp', 'gem']; // đợt 10: priv = Việc riêng, imp = dòng đã nhập từ Google Lịch / .ics; đợt 14: gem = cuộc trò chuyện riêng với Gemini
const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const WDL = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const CST = { present: 'Có mặt', noshow: 'Nghỉ không phép', excused: 'Nghỉ có phép', absent: 'Nghỉ không phép, không lương' }; // trung tâm (đợt 17: cùng 3 nút như học viên riêng). Không phép lưu là noshow = vẫn tính lương; absent chỉ còn ở buổi cũ trước đợt 10
const ST = { present: 'Có mặt', absent: 'Nghỉ không phép', excused: 'Nghỉ có phép', noshow: 'Nghỉ không phép' }; // noshow (đợt 10, trung tâm): GV có mặt, vẫn tính lương; HV mất buổi
const lenOf = (a, full) => (a && +a.len ? +a.len : full); // đợt 10: one lesson can be shorter / longer than the schedule (att.len, minutes)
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
const num = (v) => Number(String(v == null ? '' : v).replace(/[^\d]/g, '')) || 0;
const dots = (n) => String(Math.round(Math.abs(+n || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const money = (v) => { const n = Number(String(v || '').replace(/[^\d]/g, '')); return n ? dots(n) + 'đ' : v === 0 || v === '0' ? '0đ' : String(v || ''); };
/* money inputs: shown with dots while typing (3.000.000), stored as a plain number */
const moneyIn = (v) => { const n = num(v); return n ? dots(n) : ''; };
const feeVal = (v) => { const n = num(v); return n || ''; };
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
function loadLocal() { OCC = {}; try { D = JSON.parse(localStorage.getItem(key('data')) || 'null'); } catch { D = null; } if (!D) D = blank(); COLS.forEach((c) => D[c] || (D[c] = {})); REV = +(localStorage.getItem(key('rev')) || 0); hsLoad(); chLoad(); }
function saveLocal() { localStorage.setItem(key('data'), JSON.stringify(D)); localStorage.setItem(key('rev'), String(REV)); }
const live = (c) => Object.values(D[c] || {}).filter((r) => r && !r.del);
const get = (c, id) => { const r = D[c] && D[c][id]; return r && !r.del ? r : null; };
let OCC = {};
function put(c, r) { OCC = {}; r.u = Math.max(Date.now(), (D[c][r.id] && D[c][r.id].u || 0) + 1); D[c][r.id] = r; REV++; saveLocal(); changed(); }
function del(c, id) { OCC = {}; D[c][id] = { id, del: 1, u: Date.now() }; REV++; saveLocal(); changed(); }
function S() { return Object.assign({ makeupDays: 7, lowLeft: 2, morningOn: true, morningAt: '07:00', payMode: 'pre', gemMoney: true }, get('set', 'main') || {}); }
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
        const ok = h.get('state') && h.get('state') === sessionStorage.getItem('dd.state'), cal = ok && /^cal-/.test(h.get('state'));
        if (ok && h.get('access_token')) { localStorage.setItem(cal ? 'dd.ctok' : 'dd.wtok', JSON.stringify({ t: h.get('access_token'), exp: Date.now() + (+h.get('expires_in') || 3600) * 1000 })); if (cal) sessionStorage.setItem('dd.calgo', '1'); }
        if (h.get('error')) AUTH_ERR = h.get('error') === 'access_denied' ? (cal ? 'Bạn chưa cho phép đọc Google Lịch.' : 'Bạn chưa cho phép app dùng Google Drive.') : 'Google báo lỗi: ' + h.get('error');
        history.replaceState(null, '', location.pathname + location.search);
        return !!ok && !cal; // đợt 10: coming back from "Nhập từ Google Lịch" is not a new sign-in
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
  OCC = {};
  let up = false, down = false;
  const extra = Object.keys(remote || {}).filter((k) => !COLS.includes(k) && remote[k] && typeof remote[k] === 'object' && !Array.isArray(remote[k]));
  for (const c of COLS.concat(extra)) {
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
/* đợt 15: a weekly time can end. s.slots = the times now (or from slot.from on); s.slotsOld = times that ended (until = last day),
   kept in their own field so an older app version, which knows nothing about `until`, can neither show them forever nor lose them on save.
   slot.g links a time to the one it replaced. */
const allSlots = (s) => (s.slotsOld || []).concat(s.slots || []);
const slotOn = (z, ds) => !(z.from && ds < z.from) && !(z.until && ds > z.until);
const slotsAt = (s, ds) => allSlots(s).filter((z) => slotOn(z, ds));
function occsOn(ds) {
  const wd = dOf(ds).getDay(), out = [], seen = {};
  for (const s of live('students')) {
    if ((s.start && ds < s.start) || (s.off && ds > s.off)) continue;
    for (const sl of allSlots(s)) if (+sl.wd === wd && slotOn(sl, ds)) {
      const k = s.id + '|' + ds + '|' + sl.t, a = get('att', k);
      if (seen[k]) continue; seen[k] = 1;
      if (a && a.moveTo) continue;
      out.push({ k, sid: s.id, d: ds, t: sl.t, dur: lenOf(a, +sl.dur || 60), full: +sl.dur || 60, a });
    }
  }
  for (const a of live('att')) if (a.moveTo && a.moveTo.d === ds && stu(a.sid)) { const [, od, ot] = a.id.split('|'); out.push({ k: a.id, sid: a.sid, d: ds, t: a.moveTo.t, dur: lenOf(a, a.dur || 60), full: a.dur || 60, a, moved: 1, od, ot }); }
  // a lesson already marked always shows, even when its weekly time is gone (e.g. changed in an app version before 15);
  // on a past day it stands for that day's unmarked lesson at the new time
  for (const a of live('att')) if (a.st && !a.cancel && !a.moveTo && !seen[a.id] && !a.id.startsWith('x:') && a.id.split('|')[1] === ds && stu(a.sid)) {
    const o = occByKey(a.id); if (!o) continue;
    if (ds <= today()) { let n = -1; out.forEach((p, i) => { if (p.sid === a.sid && !p.moved && !p.gone && !stOf(p) && (n < 0 || Math.abs(hmMin(p.t) - hmMin(o.t)) < Math.abs(hmMin(out[n].t) - hmMin(o.t)))) n = i; }); if (n >= 0) out.splice(n, 1); }
    out.push(Object.assign(o, { gone: 1 }));
  }
  for (const x of live('extra')) if (x.d === ds && stu(x.sid)) { const a = get('att', 'x:' + x.id); out.push(Object.assign({ k: 'x:' + x.id, sid: x.sid, d: ds, t: x.t, dur: lenOf(a, +x.dur || 60), full: +x.dur || 60, a, x }, x.od ? { moved: 1, od: x.od, ot: x.ot } : {})); }
  return out.sort((a, b) => a.t.localeCompare(b.t));
}
function occByKey(k) {
  const a = get('att', k);
  if (k.startsWith('x:')) { const x = get('extra', k.slice(2)); return x ? Object.assign({ k, sid: x.sid, d: x.d, t: x.t, dur: lenOf(a, +x.dur || 60), full: +x.dur || 60, a, x }, x.od ? { moved: 1, od: x.od, ot: x.ot } : {}) : null; }
  const [sid, d, t] = k.split('|'); const s = stu(sid); if (!s) return null;
  const wd = dOf(d).getDay(), zs = allSlots(s), sl = zs.find((z) => z.t === t && +z.wd === wd && slotOn(z, d)) || zs.find((z) => z.t === t && +z.wd === wd) || zs.find((z) => z.t === t) || zs.find((z) => +z.wd === wd) || {};
  if (a && a.moveTo) { const f = a.dur || +sl.dur || 60; return { k, sid, d: a.moveTo.d, t: a.moveTo.t, dur: lenOf(a, f), full: f, a, moved: 1, od: d, ot: t }; }
  return { k, sid, d, t, dur: lenOf(a, +sl.dur || 60), full: +sl.dur || 60, a };
}
const stOf = (o) => (o.a && o.a.cancel ? 'cancel' : (o.a && o.a.st) || '');
/* a trial lesson (Học thử) is an extra with trial:1: free, never deducted */
const xOfAtt = (a) => (a.id.startsWith('x:') ? get('extra', a.id.slice(2)) : null);
const isTrialAtt = (a) => { const x = xOfAtt(a); return !!(x && x.trial); };
const counted = (a) => !a.cancel && (a.st === 'present' || a.st === 'absent' || a.st === 'noshow' || (a.st === 'excused' && a.mk && a.mk.ded)) && !isTrialAtt(a);
const ctrAtt = (o) => { const s = stu(o.sid); return !!(s && centerOf(s)) && !(o.x && o.x.trial); }; // buổi này điểm danh theo trung tâm
const stName = (o, st) => (ctrAtt(o) ? CST : ST)[st];
const paidSt = (st) => st === 'present' || st === 'noshow'; // trung tâm trả lương cho buổi này
function counts(sid) {
  let used = 0;
  for (const a of live('att')) if (a.sid === sid && counted(a)) used++;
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
/* students with a make-up nobody has scheduled yet (orange strip on Lịch, bubble on Học viên) */
function mkWaiting() { const by = {}; for (const m of makeups()) if (!m.plan) (by[m.sid] = by[m.sid] || []).push(m); return Object.keys(by).map((sid) => ({ s: stu(sid), list: by[sid] })).sort((a, b) => a.list[0].due.localeCompare(b.list[0].due)); }

/* ---------- đợt 5: học phí, Đóng trước / Đóng sau, nơi dạy, học thử ---------- */
// Old packages (before đợt 5) have no `pay` field: they count as paid, so nothing old shows up as unpaid.
const isPaid = (p) => (p.pay ? p.pay === 'yes' : true);
const payModeOf = (s) => (s && s.payMode) || S().payMode || 'pre';
const ctrShort = (c) => (c.name || '').replace(/^trung tâm\s+/i, '') || c.name;
const centerOf = (s) => (s && s.loc ? get('centers', s.loc) : null);
const packDate = (p) => p.d || p.paid || (p.c ? ymd(new Date(p.c)) : '');
/* đợt 13: học phí is typed as the price of ONE session; p.fee stays the package total (older app versions, Chưa thu, Tiền, Gemini all read it), p.per = price of one session.
   per only counts while per × n still equals fee (an older app version may have changed fee); else fee / n when it divides evenly. */
const perOf = (p) => { const n = +p.n || 0, fee = num(p.fee), per = num(p.per); if (per && n && per * n === fee) return per; return n && fee && fee % n === 0 ? fee / n : 0; };
/* "× 200.000đ = 400.000đ" after "2 buổi"; tot = the total part (may be struck through) */
const perTxt = (p, tot) => { const per = perOf(p); return per ? ' × ' + money(per) + ' = ' + tot : ' · tổng ' + tot; };
const TOT = { p: ['p_n', 'p_per', 'p_tot'], s: ['s_pn', 's_pf', 's_tot'] };
const totTxt = (n, per) => (n > 0 && per ? 'Cả gói: ' + n + ' × ' + money(per) + ' = <b>' + money(n * per) + '</b>' : 'Nhập giá một buổi, app tự nhân ra tiền cả gói.');
function totUpd(k) { const [a, b, c] = TOT[k] || [], o = c && $('#' + c); if (o) o.innerHTML = totTxt(+$('#' + a).value || 0, num($('#' + b).value)); }
function usedAtts(sid) { const out = []; for (const a of live('att')) if (a.sid === sid && counted(a)) { const o = occByKey(a.id); out.push({ d: (o && o.d) || a.d0 || '', a, o }); } return out.sort((x, y) => x.d.localeCompare(y.d)); }
/* each package in order with how many of its sessions are used; doneAt = day of its last session */
function packsOf(sid) {
  const ps = live('packs').filter((p) => p.sid === sid).sort((a, b) => packDate(a).localeCompare(packDate(b)) || (a.c || 0) - (b.c || 0) || String(a.id).localeCompare(String(b.id)));
  const ud = usedAtts(sid); let i = 0;
  return ps.map((p) => {
    const n = +p.n || 0, used = Math.max(0, Math.min(n, ud.length - i)), doneAt = n && used === n ? ud[i + n - 1].d : '', mine = ud.slice(i, i + used); i += used;
    // đợt 10: a lesson taught shorter than planned (e.g. 30' of a 90' lesson) costs only that share of one session (Đóng sau only)
    const short = mine.filter((u) => u.o && u.a.len && +u.a.len < u.o.full), per = n ? num(p.fee) / n : 0;
    const cut = short.reduce((m, u) => m + per * (1 - +u.a.len / u.o.full), 0);
    return { p, n, used, left: n - used, doneAt, short, cut };
  });
}
/* đợt 10: what this package costs now. Đóng sau: minus the share of lessons taught shorter (rounded to 1.000đ). Paid packages keep what was received. */
const packDue = (s, x) => { const fee = num(x.p.fee); if (!fee) return 0; if (isPaid(x.p) && x.p.got != null && x.p.got !== '') return num(x.p.got); return payModeOf(s) === 'post' && x.cut ? Math.max(0, Math.round((fee - x.cut) / 1000) * 1000) : fee; };
const packOfId = (id) => { const p = get('packs', id); const s = p && stu(p.sid); const x = s && packsOf(s.id).find((y) => y.p.id === id); return x ? { s, x } : null; };
/* đợt 13: { per, fee } to save. An old package whose total doesn't split evenly keeps its total while the number of sessions and the price shown are untouched. */
const packFee = (old, n, per, per0) => (old && +old.n === n && per === per0 && !perOf(old) && num(old.fee) ? { per: '', fee: old.fee } : { per: per || '', fee: per && n ? per * n : '' });
const gotFor = (id) => { const r = packOfId(id); if (!r) return {}; const due = packDue(r.s, Object.assign({}, r.x, { p: Object.assign({}, r.x.p, { pay: 'no' }) })); return due && due !== num(r.x.p.fee) ? { got: due } : { got: '' }; };
const lenTxt = (m) => (m % 60 ? (m >= 60 ? Math.floor(m / 60) + 'h' + pad(m % 60) : m + 'p') : m / 60 + 'h').replace('1h30', '1,5h');
/* đợt 6: what a package's payment looks like now. Đóng sau while the package isn't finished is only "wait" (grey), not owed. */
const packState = (s, x) => (isPaid(x.p) ? 'paid' : payModeOf(s) === 'pre' || x.doneAt ? 'owed' : 'wait');
const owesNow = (s) => !centerOf(s) && packsOf(s.id).some((x) => packState(s, x) === 'owed');
const waitPack = (s) => (centerOf(s) ? null : packsOf(s.id).find((x) => packState(s, x) === 'wait') || null);
const waitTxt = (x) => 'Đóng khi học xong · ' + x.used + '/' + x.n;
/* center students go on month after month until Ngưng học: "Tháng 12 · đã dạy 3/9 buổi" (9 = lessons in that month's schedule) */
function ctrMonth(sid, ym) {
  let done = 0, plan = 0, dmin = 0, pmin = 0, emin = 0;
  for (const o of monthOccs(ym)) {
    if (o.sid !== sid || (o.x && o.x.trial)) continue; const st = stOf(o); if (st === 'cancel') continue;
    plan++; pmin += +o.dur || 60; if (paidSt(st)) { done++; dmin += +o.dur || 60; } if (!st) emin += +o.dur || 60;
  }
  return { done, plan, dh: dmin / 60, ph: pmin / 60, eh: emin / 60 };
}
const ctrMonthTxt = (sid, ym) => { const m = ctrMonth(sid, ym || today().slice(0, 7)); return 'Tháng ' + (+(ym || today()).slice(5, 7)) + ' · đã dạy ' + m.done + '/' + m.plan + ' buổi'; };
/* parents who still owe: Đóng trước = an unpaid package from its start day; Đóng sau = an unpaid package whose sessions are all done */
function owedParents() {
  const out = [], t = today();
  for (const s of live('students')) {
    if (centerOf(s)) continue;
    const pre = payModeOf(s) === 'pre';
    for (const x of packsOf(s.id)) {
      if (isPaid(x.p)) continue;
      if (pre) { const since = packDate(x.p) || t; if (since <= t) out.push({ s, p: x.p, since, amt: packDue(s, x) }); }
      else if (x.doneAt) out.push({ s, p: x.p, since: x.doneAt, amt: packDue(s, x), short: x.short.length });
    }
  }
  return out.sort((a, b) => a.since.localeCompare(b.since));
}
/* gentle nudges at ≤ lowLeft sessions: Đóng trước → collect the next package; Đóng sau → payment is coming */
function payNudges() {
  const lim = +S().lowLeft, out = [];
  for (const s of live('students')) {
    if (s.off || s.trial || centerOf(s)) continue;
    const ps = packsOf(s.id); if (!ps.length) continue;
    const left = counts(s.id).left;
    if (payModeOf(s) === 'pre') { if (left <= lim && !ps.some((x) => !isPaid(x.p))) out.push({ s, left, near: 1, sh: left > 0 ? 'còn ' + left + ' buổi' : 'hết buổi', txt: left > 0 ? 'Còn ' + left + ' buổi · nhắc đóng gói tiếp theo' : 'Hết buổi · nhắc đóng gói tiếp theo' }); }
    else { const cur = ps.find((x) => x.left > 0), w = waitPack(s); if (w) out.push({ s, left: w.left, wait: 1, near: w.left <= lim, sh: w.used + '/' + w.n + ' buổi', txt: waitTxt(w) + (w.left <= lim ? ' · còn ' + w.left + ' buổi, sắp đến lúc đóng' : '') }); else if (!cur && left <= 0 && ps.every((x) => isPaid(x.p))) out.push({ s, left, near: 1, sh: 'hết gói', txt: 'Hết gói · thêm gói mới' }); }
  }
  return out.sort((a, b) => a.left - b.left);
}
const phoneOf = (s) => { const raw = (s && (s.phone || (/^[+\d][\d\s.()-]{7,}$/.test(s.contact || '') ? s.contact : ''))) || ''; return raw.replace(/[^\d+]/g, ''); };
const zaloOf = (ph) => { let d = ph.replace(/\D/g, ''); if (/^84\d{9}$/.test(d)) d = '0' + d.slice(2); return 'https://zalo.me/' + d; };
const contactBtns = (s, big) => { const ph = phoneOf(s); if (!ph) return ''; return '<a class="' + (big ? 'btn sm' : 'ic sm cbtn') + '" href="tel:' + esc(ph) + '" title="Gọi phụ huynh">' + I.phone + (big ? ' Gọi' : '') + '</a><a class="' + (big ? 'btn sm' : 'ic sm cbtn zl') + '" href="' + esc(zaloOf(ph)) + '" target="_blank" rel="noopener" title="Nhắn Zalo">' + (big ? I.chat + ' Zalo' : '<b>Zalo</b>') + '</a>'; };

/* centers: pay = hours taught (sessions marked present, from their length) × hourly rate, for a whole calendar month, paid on payday next month */
const ymAdd = (ym, n) => { const d = dOf(ym + '-01'); d.setMonth(d.getMonth() + n); return ymd(d).slice(0, 7); };
const ymName = (ym) => 'tháng ' + (+ym.slice(5)) + (ym.slice(0, 4) !== today().slice(0, 4) ? '/' + ym.slice(0, 4) : '');
function monthOccs(ym) { if (OCC[ym]) return OCC[ym]; const out = OCC[ym] = [], d0 = dOf(ym + '-01'); for (let d = new Date(d0); d.getMonth() === d0.getMonth(); d.setDate(d.getDate() + 1)) out.push(...occsOn(ymd(d))); return out; }
function centerWork(cid, ym, occs) { let min = 0, n = 0; for (const o of occs || monthOccs(ym)) { const s = stu(o.sid); if (s && s.loc === cid && paidSt(stOf(o))) { min += +o.dur || 60; n++; } } const c = get('centers', cid); return { n, h: min / 60, amt: Math.round(min / 60 * num(c && c.rate)) }; }
/* this month for a center: hours taught so far, hours in the schedule, projected pay (taught + lessons not marked yet) */
function centerPlan(cid, ym) {
  let dh = 0, ph = 0, eh = 0; const c = get('centers', cid);
  for (const s of live('students')) if (s.loc === cid) { const m = ctrMonth(s.id, ym); dh += m.dh; ph += m.ph; eh += m.eh; }
  return { dh, ph, proj: Math.round((dh + eh) * num(c && c.rate)) };
}
const payDay = (c, workYm) => { const ym = ymAdd(workYm, 1), last = new Date(+ym.slice(0, 4), +ym.slice(5), 0).getDate(); return ym + '-' + pad(Math.min(Math.max(1, +c.payday || 1), last)); };
const payRec = (cid, ym) => get('pays', cid + '|' + ym);
/* centers whose payday has come for a month with hours and that are not marked "Đã nhận" (looks back 3 months) */
function owedCenters() {
  const out = [], t = today();
  for (const c of live('centers')) for (let k = 1; k <= 3; k++) {
    const ym = ymAdd(t.slice(0, 7), -k), due = payDay(c, ym); if (due > t || payRec(c.id, ym)) continue;
    const w = centerWork(c.id, ym); if (!w.n) continue;
    out.push({ c, ym, due, w, over: t > due });
  }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}
const owedCount = () => owedParents().length + owedCenters().length;
function lowList() { const lim = +S().lowLeft; return live('students').filter((s) => !s.off).map((s) => ({ s, c: counts(s.id) })).filter((x) => x.c.total > 0 && x.c.left <= lim); }
function unmarked() { const out = [], t = today(); for (let i = 14; i >= 0; i--) { const ds = addDays(t, -i); for (const o of occsOn(ds)) if (!stOf(o) && (ds < t || o.t <= nowHM())) out.push(o); } return out; }
function setAtt(o, st) {
  const a = Object.assign({ id: o.k, sid: o.sid }, get('att', o.k) || {});
  delete a.cancel;
  if (a.st === st) { delete a.st; delete a.mk; } else {
    a.st = st;
    if (st === 'excused' && !(o.x && o.x.trial)) a.mk = a.mk && !a.mk.ded ? a.mk : { due: addDays(o.d, mkDays(o.sid)) }; else delete a.mk;
  }
  a.d0 = o.d; put('att', a);
  const c = counts(o.sid), ctr = centerOf(stu(o.sid));
  toast(a.st ? (ctr ? stName(o, a.st) : ST[a.st] + ' · còn ' + c.left + ' buổi') : 'Đã bỏ điểm danh');
}

/* ---------- đợt 15: change the weekly times from a chosen day on, the weeks before stay as they were ---------- */
const slotEq = (a, b) => +a.wd === +b.wd && a.t === b.t && (+a.dur || 60) === (+b.dur || 60);
const slotKey = (z) => z.wd + '|' + z.t + '|' + (+z.dur || 60);
const firstWd = (ds, wd) => { let d = ds; while (dOf(d).getDay() !== +wd) d = addDays(d, 1); return d; };
const daysTo = (a, b) => Math.round((dOf(b) - dOf(a)) / 864e5);
/* what the edit form changed: rows = [{wd, t, dur, o: slotKey of the row's old time or ''}] */
function slotDiff(old, rows) {
  const left = (old || []).slice(), keep = [], chg = []; let rs = rows.slice();
  const take = (f) => { rs = rs.filter((r) => { const i = left.findIndex((z) => f(z, r)); if (i < 0) return true; const z = left.splice(i, 1)[0]; if (slotEq(z, r)) keep.push(z); else chg.push({ z, r }); return false; }); };
  take((z, r) => slotEq(z, r)); take((z, r) => r.o && slotKey(z) === r.o); take((z, r) => +z.wd === +r.wd); take(() => true); // the last one pairs "untick T4, tick T6"
  return { keep, chg, add: rs, rem: left };
}
const slotChanged = (df) => df.chg.length + df.add.length + df.rem.length > 0;
/* E = first day the old times no longer apply, N = first day of the new ones (the same day, except when one lesson is moved "and all after it").
   lead = {od}: the lesson the teacher moved; it becomes the lesson of day N itself.
   Lessons on or after E that already carry something follow along: the n-th old lesson becomes the n-th new one. Marked and moved ones keep their day and hour
   (their new key gets moveTo, so the new time that week does not show up as a second lesson), cancelled ones stay cancelled at the new time. */
function slotPlan(s, df, E, N, lead) {
  const st0 = s.start || '', last = addDays(E, -1), pairs = [], fresh = [];
  let olds = (s.slotsOld || []).map((z) => Object.assign({}, z));
  const stop = (z, n) => {
    pairs.push([z, n]);
    if (z.g) olds.forEach((o) => { if (o.g === z.g && o.until >= E) { pairs.push([Object.assign({}, o), n]); o.until = last; } });
    olds.push(Object.assign({}, z, { until: last }));
  };
  const mk = (r, g) => { const n = { wd: +r.wd, t: r.t, dur: +r.dur || 60 }; if (g) n.g = g; if (N > st0) n.from = N; fresh.push(n); return n; };
  df.chg.forEach(({ z, r }) => { const g = z.g || uid(); stop(Object.assign({}, z, { g }), mk(r, g)); });
  df.rem.forEach((z) => stop(z, null));
  df.add.forEach((r) => mk(r, ''));
  olds = olds.filter((o) => !(o.from && o.from > o.until) && !(st0 && st0 > o.until));
  fresh.forEach((n) => { if (!n.from) return; const i = olds.findIndex((o) => slotEq(o, n) && o.until === addDays(n.from, -1)); if (i < 0) return; const o = olds.splice(i, 1)[0]; if (o.from) n.from = o.from; else delete n.from; }); // changed back: one time again
  const ren = []; let kept = 0;
  for (const [z, n] of pairs) {
    const same = n && +z.wd === +n.wd && z.t === n.t;
    const diff = !n ? 0 : lead ? daysTo(lead.od, N) : daysTo(firstWd(E, z.wd), firstWd(N, n.wd)), sh = Math.abs(diff) < 7 ? diff : diff % 7;
    for (const a of live('att')) {
      if (a.sid !== s.id || a.id.startsWith('x:') || !(a.st || a.cancel || a.moveTo || a.len)) continue;
      const [, od, ot] = a.id.split('|'); if (ot !== z.t || od < E || dOf(od).getDay() !== +z.wd || !slotOn(z, od)) continue;
      const isL = !!lead && od === lead.od; if (!isL && !same && (a.st || a.moveTo)) kept++;
      if (!n || (same && !isL)) continue;
      const nd = isL ? N : addDays(od, sh); if (nd < N) continue;
      const b = Object.assign({}, a, { id: s.id + '|' + nd + '|' + n.t });
      if (b.id === a.id) continue;
      if (isL) { delete b.moveTo; delete b.dur; delete b.kept; b.d0 = nd; }
      else if (a.moveTo) { if (a.moveTo.d === nd && a.moveTo.t === n.t) { delete b.moveTo; delete b.dur; delete b.kept; } }
      else if (a.st && !a.cancel && !(a.st === 'excused' && nd === od && od > today())) { b.moveTo = { d: od, t: ot }; b.dur = +z.dur || 60; b.kept = 1; b.d0 = od; }
      else { b.d0 = nd; if (+b.len === +n.dur) delete b.len; }
      ren.push({ a, b });
    }
  }
  const gone = {}; ren.forEach((x) => (gone[x.a.id] = 1));
  return { slots: df.keep.concat(fresh).sort((a, b) => ((+a.wd + 6) % 7) - ((+b.wd + 6) % 7) || a.t.localeCompare(b.t)), slotsOld: olds, kept, ren: ren.filter((x) => { const y = get('att', x.b.id); return !(y && !gone[y.id] && (y.st || y.moveTo)); }) };
}
function slotSave(s, pl) {
  const map = {}; pl.ren.forEach((x) => { map[x.a.id] = x.b.id; });
  pl.ren.forEach((x) => del('att', x.a.id)); pl.ren.forEach((x) => put('att', x.b));
  live('extra').filter((x) => x.mkOf && map[x.mkOf]).forEach((x) => put('extra', Object.assign({}, x, { mkOf: map[x.mkOf] })));
  const r = Object.assign({}, s, { slots: pl.slots, slotsOld: pl.slotsOld }); if (!pl.slotsOld.length) delete r.slotsOld;
  put('students', r); return r;
}
/* the next lesson still to come among the times that change (or the first one of an added time) */
function slotNext(s, df) {
  const t = today(), now = nowHM(), zs = df.chg.map((x) => x.z).concat(df.rem);
  for (let i = 0; i < 70; i++) {
    const ds = addDays(t, i), wd = dOf(ds).getDay();
    if ((zs.length ? zs : df.add).some((z) => { if (+z.wd !== wd || (!i && z.t <= now) || (zs.length && (!slotOn(z, ds) || (s.start && ds < s.start)))) return false; const a = zs.length && get('att', s.id + '|' + ds + '|' + z.t); return !(a && (a.st || a.cancel || a.moveTo)); })) return ds;
  }
  return t;
}
const slotTx = (z, m) => WD[+z.wd] + ' ' + z.t + (m ? ' (' + lenTxt(+z.dur || 60) + ')' : '');
function slotAskInfo() {
  const el = $('#sfN'), q = slotAsk.q, D = $('#sfD') && $('#sfD').value; if (!el || !q || !D) return;
  const st0 = q.s.start || '', pl = slotPlan(q.s, q.df, D, D), rs = q.df.chg.map((x) => x.r).concat(q.df.add);
  const f = rs.map((r) => ({ d: firstWd(st0 && D < st0 ? st0 : D, r.wd), t: r.t })).sort((a, b) => (a.d + a.t).localeCompare(b.d + b.t))[0];
  el.innerHTML = (st0 && D <= st0 ? 'Đổi cả các tuần trước, từ ngày bắt đầu học.' : 'Các buổi trước ' + fullDate(D) + ' giữ nguyên lịch cũ.') + (f ? ' Buổi đầu theo lịch mới: <b>' + fullDate(f.d) + ' · ' + f.t + '</b>.' : '') + (pl.kept ? '<br>' + pl.kept + ' buổi từ ngày này đã điểm danh hoặc đã dời, app giữ nguyên.' : '');
}
/* "Áp dụng từ ngày nào?" on top of the edit form; done(D) saves everything */
function slotAsk(s, df, done) {
  slotAsk.q = { s, df, done };
  const li = df.chg.map(({ z, r }) => { const m = (+z.dur || 60) !== (+r.dur || 60); return '<s>' + slotTx(z, m) + '</s> → <b>' + slotTx(r, m) + '</b>'; }).concat(df.add.map((r) => 'Thêm <b>' + slotTx(r) + '</b>'), df.rem.map((z) => 'Bỏ <s>' + slotTx(z) + '</s>'));
  sub(() => openSheet(hd('Áp dụng từ ngày nào?') + '<div class="sub">Đổi lịch học của ' + esc(s.name) + '</div><div class="schg">' + li.map((x) => '<div>' + x + '</div>').join('') + '</div><label>Từ ngày</label><input type="date" id="sfD" value="' + slotNext(s, df) + '"><div class="sub" id="sfN"></div><div class="foot"><button class="btn" data-act="close">Quay lại</button><button class="btn pri" data-act="slotAskOk">Lưu</button></div>', null, 'small'));
  const i = $('#sfD'); i.oninput = i.onchange = slotAskInfo; slotAskInfo();
}
/* the weekly time a lesson comes from, when that time is still going on (not a one-off, not a time that already ended) */
function weeklyOf(o) {
  if (!o || o.x || o.gone) return null; const [sid, od, ot] = o.k.split('|'), s = stu(sid); if (!s || s.off) return null;
  return (s.slots || []).find((z) => z.t === ot && +z.wd === dOf(od).getDay() && slotOn(z, od)) || null;
}
/* "Từ buổi này về sau": this lesson and all after it move; other weekly times and the weeks before stay */
function moveOn(o, nd, nt) {
  const z = weeklyOf(o); if (!z) return '';
  const [sid, od, ot] = o.k.split('|'), wd = dOf(nd).getDay(); let s = stu(sid);
  if (nd === od && nt === ot) return 'Chọn ngày hoặc giờ mới trước.';
  if (daysTo(nd, od) >= 7) return 'Ngày mới sớm hơn buổi này từ một tuần trở lên. Mở buổi ở tuần muốn đổi rồi bấm Dời buổi.';
  if ((s.slots || []).some((y) => y !== z && +y.wd === wd && y.t === nt)) return 'Học viên đã có lịch ' + WD[wd] + ' ' + nt + ' hằng tuần rồi.';
  if (s.start && nd < s.start) { const b = s.start; s = Object.assign({}, s, { start: nd, slots: s.slots.map((y) => (y === z || y.from ? y : Object.assign({}, y, { from: b }))) }); }
  const cur = (s.slots || []).find((y) => slotKey(y) === slotKey(z) && slotOn(y, od)) || z;
  slotSave(s, slotPlan(s, { keep: s.slots.filter((y) => y !== cur), chg: [{ z: cur, r: { wd, t: nt, dur: cur.dur } }], add: [], rem: [] }, od, nd, { od }));
  return '';
}

/* ---------- notifications (Android / PC) ---------- */
function dayText(ds) { const os = occsOn(ds).filter((o) => stOf(o) !== 'cancel'); return os.length ? 'Hôm nay ' + os.length + ' buổi: ' + os.map((o) => o.t).join(', ') : ''; }
async function notices() {
  if (PLAT !== 'android' || DEMO || !EMAIL) return;
  try {
    const LN = DDCap.LocalNotifications;
    const ids = []; for (let i = 0; i < 14; i++) ids.push({ id: 7100 + i }); for (let i = 0; i < 60; i++) ids.push({ id: 7300 + i });
    await LN.cancel({ notifications: ids }).catch(() => {});
    const s = S(), mk = mkNoticeList();
    if (!s.morningOn && !mk.length) return;
    if ((await LN.checkPermissions()).display !== 'granted' && (await LN.requestPermissions()).display !== 'granted') return;
    const [h, m] = String(s.morningAt || '07:00').split(':').map(Number), list = [];
    // one notice per make-up, 3 days before its deadline (08:00); never repeated
    const seen = mkSeen(); mk.slice(0, 60).forEach((x, i) => {
      if (seen[x.id]) return;
      if (x.at > new Date()) { list.push({ id: 7300 + i, title: 'Sắp hết hạn học bù', body: x.body, schedule: { at: x.at, allowWhileIdle: true } }); seen[x.id + ':s'] = 1; }
      else { if (!seen[x.id + ':s']) list.push({ id: 7300 + i, title: 'Sắp hết hạn học bù', body: x.body, schedule: { at: new Date(Date.now() + 5000) } }); seen[x.id] = 1; }
    });
    mkSeenSave(seen);
    if (!s.morningOn) { if (list.length) await LN.schedule({ notifications: list }); return; }
    for (let i = 0; i < 14; i++) {
      const ds = addDays(today(), i), at = dOf(ds); at.setHours(h, m, 0, 0);
      const tx = dayText(ds); if (!tx || at <= new Date()) continue;
      list.push({ id: 7100 + i, title: 'Lịch dạy hôm nay', body: tx, schedule: { at, allowWhileIdle: true } });
    }
    if (list.length) await LN.schedule({ notifications: list });
  } catch { /* notifications are a bonus */ }
}
/* make-ups not scheduled yet, with the moment of their one notice (3 days before the deadline, 08:00) */
function mkNoticeList() { return makeups().filter((m) => !m.plan && m.due >= today()).map((m) => { const at = dOf(addDays(m.due, -3)); at.setHours(8, 0, 0, 0); const s = stu(m.sid); return { id: m.a.id + '@' + m.due, at, body: s.name + ': hạn học bù ' + dm(m.due) + '. Mở app để xếp buổi bù.' }; }); }
const mkSeen = () => { try { return JSON.parse(localStorage.getItem(key('mkseen')) || '{}'); } catch { return {}; } };
const mkSeenSave = (o) => localStorage.setItem(key('mkseen'), JSON.stringify(o));
function pcMkTick() { if (PLAT !== 'pc' || DEMO || !EMAIL) return; const seen = mkSeen(); let ch = false; for (const x of mkNoticeList()) if (!seen[x.id] && x.at <= new Date()) { seen[x.id] = 1; ch = true; notify('Sắp hết hạn học bù', x.body); } if (ch) mkSeenSave(seen); }
async function notify(title, body, extra) {
  try {
    if (PLAT === 'android') { const LN = DDCap.LocalNotifications; if ((await LN.checkPermissions()).display !== 'granted' && (await LN.requestPermissions()).display !== 'granted') return; await LN.schedule({ notifications: [{ id: (extra && extra.chat ? 7800 : 7200) + Math.floor(Math.random() * 500), title, body, extra: extra || {} }] }); }
    else if (PLAT === 'pc' && window.Notification) { const n = new Notification(title, { body }); n.onclick = () => { if (window.ddDesk && ddDesk.show) ddDesk.show(); if (extra && extra.chat) ACT.tab({ t: 'chat' }); }; }
  } catch { /* */ }
}
function lowCheck() {
  if (PLAT === 'web' || DEMO) return;
  let seen = {}; try { seen = JSON.parse(localStorage.getItem(key('low')) || '{}'); } catch { /* */ }
  for (const x of payNudges()) { const tag = counts(x.s.id).total + ':' + x.left; if (seen[x.s.id] !== tag) { seen[x.s.id] = tag; notify(payModeOf(x.s) === 'pre' ? 'Sắp hết buổi' : 'Sắp đến lúc đóng tiền', x.s.name + ': ' + x.txt.charAt(0).toLowerCase() + x.txt.slice(1) + '.'); } }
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
  belloff: svg('<path d="M6.3 7.6A6 6 0 0 0 6 9.5c0 5-2 6.5-2 6.5h12M18 13.6c-.1-1-.1-2.3-.1-4.1A6 6 0 0 0 9 4.3M10 19.5a2.2 2.2 0 0 0 4 0M3.5 3.5l17 17"/>'),
  smile: svg('<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.2 4.2 0 0 0 7 0M9 9.5v.01M15 9.5v.01"/>'),
  more: svg('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'),
  spark: svg('<path d="M12 3l1.8 5.4L19 10l-5.2 1.6L12 17l-1.8-5.4L5 10l5.2-1.6z"/>'),
  file: svg('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>'),
  update: svg('<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  caret: '<svg class="caret" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5z" fill="currentColor"/></svg>',
  cal0: svg('<rect x="3.5" y="4.5" width="17" height="16" rx="2.5"/><path d="M8 2.8v3.4M16 2.8v3.4"/>'),
  money: svg('<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9.5v5M18 9.5v5"/>'),
};
const NAV = [['cal', 'Lịch', I.cal], ['stu', 'Học viên', I.stu], ['tien', 'Tiền', I.money], ['chat', 'Chat', I.chat], ['notes', 'Note', I.notes]];
// đợt 5: Điểm danh lives inside Lịch · Kết hợp; an old "att" start page falls back to it
const START = { 'cal:week': 'Lịch · Tuần', 'cal:day': 'Lịch · Ngày', 'cal:month': 'Lịch · Tháng', stu: 'Học viên', tien: 'Tiền', chat: 'Chat', notes: 'Note' };
const startKey = () => (START[localStorage.getItem('dd.start')] ? localStorage.getItem('dd.start') : 'cal:week');
const startPage = () => startKey().split(':')[0];
const wide = () => window.matchMedia('(min-width: 900px)').matches;
const fullDate = (ds) => WDL[dOf(ds).getDay()] + ', ' + dm(ds) + (ds.slice(0, 4) !== today().slice(0, 4) ? '/' + ds.slice(0, 4) : '');
const avatar = (name, c) => '<span class="av" style="--m:' + c + '">' + esc(((name || '?').trim().split(/\s+/).pop() || '?')[0].toUpperCase()) + '</span>';
function tally(sid) { let p = 0, e = 0, a = 0, n = 0; for (const x of live('att')) if (x.sid === sid && !x.cancel && !isTrialAtt(x)) { if (x.st === 'present') p++; else if (x.st === 'excused') e++; else if (x.st === 'absent') a++; else if (x.st === 'noshow') n++; } return { p, e, a, n }; }
const slotList = (zs) => zs.slice().sort((a, b) => ((+a.wd + 6) % 7) - ((+b.wd + 6) % 7) || a.t.localeCompare(b.t)).map((z) => WD[+z.wd] + ' ' + z.t).join(', ');
/* the times of today, then what changes later: "T4 08:15 · từ 30/12: T4 18:30" */
const slotSteps = (s) => { const t = today(), ds = new Set(); allSlots(s).forEach((z) => { if (z.from && z.from > t) ds.add(z.from); if (z.until && z.until >= t) ds.add(addDays(z.until, 1)); }); return [...ds].sort(); };
const slotText = (s) => [slotList(slotsAt(s, today()))].concat(slotSteps(s).map((d) => 'từ ' + dm(d) + ': ' + (slotList(slotsAt(s, d)) || 'chưa có lịch'))).filter(Boolean).join(' · ');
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
const UI = { page: startPage(), sid: '', hist: [], cv: startKey().startsWith('cal:') ? startKey().split(':')[1] : (localStorage.getItem('dd.cv') || 'week'), cd: today(), cpop: false, pm: '', adT: '', slide: 0, sf: 'on', mm: today().slice(0, 7), mon: 'all', sort: localStorage.getItem('dd.sort') || 'az', sq: '', ntab: 'all', nq: '', scv: 'month', scd: today(), ly: {}, wide: false, mst: !!localStorage.getItem('dd.mst'), tgo: 0 };

/* ---------- shell ---------- */
function render() {
  OCC = {};
  if (!EMAIL) return renderWelcome();
  if (!DEMO && !sst().folderId) return renderPickFolder();
  UI.wide = wide();
  const old = $('#scroll'), keepY = old ? old.scrollTop : 0, oldL = $('#paneL'), keepL = oldL ? oldL.scrollTop : 0;
  if (UI.page === 'att') UI.page = 'cal';
  const v = { cal: viewCal, stu: viewStu, tien: viewMoney, chat: viewChat, notes: viewNotes, set: viewSettings }[UI.page]();
  const nav = '<nav class="nav">' + NAV.map(([t, l, ic]) => '<button class="' + (UI.page === t ? 'on' : '') + '" data-act="tab" data-t="' + t + '">' + ic + (t === 'chat' || t === 'stu' || t === 'tien' ? '<i class="badge' + (t === 'stu' ? ' org' : '') + ' hide"></i>' : '') + '<span>' + l + '</span></button>').join('') + '</nav>';
  const top = '<header class="top' + (v.tcls ? ' ' + v.tcls : '') + '">' + (v.back ? '<button class="ic" data-act="back" title="Quay lại">' + I.back + '</button>' : '') + (v.lead || '') + '<h1' + (v.mid ? ' class="fit"' : '') + '>' + v.title + '</h1>' + (v.mid ? '<div class="tmid">' + v.mid + '</div>' : '') + (v.right || '') + syncBtn() +
    (UI.page !== 'set' ? '<button class="ic gear" data-act="goSettings" title="Cài đặt">' + I.gear + (UP.up ? '<i class="dot"></i>' : '') + '</button>' : '') + '</header>';
  const sign = '<div id="signBar" class="banner bad' + (SY.need ? '' : ' hide') + '">Cần đăng nhập Google lại để đồng bộ. Dữ liệu trên máy vẫn được giữ. <button class="btn sm" data-act="resign">Đăng nhập</button></div>';
  const body = v.split ? '<div class="split"><div class="pane l" id="paneL">' + v.split[0] + '</div><div class="pane r" id="scroll">' + v.split[1] + '</div></div>' : '<div class="scroll' + (v.cls ? ' ' + v.cls : '') + '" id="scroll">' + v.body + '</div>';
  $('#app').innerHTML = nav + '<div class="main">' + top + sign + body + (v.after || '') + '</div>';
  const kept = render.keep;
  if (render.keep) { if ($('#scroll')) $('#scroll').scrollTop = keepY; if ($('#paneL')) $('#paneL').scrollTop = keepL; }
  render.keep = false;
  if (v.after2) v.after2();
  if (!kept && !UI.cpop) nowScroll(); // đợt 11
  if (daySheet.ds && sheetOpen() && $('#sheet').classList.contains('daysh')) daySheet(daySheet.ds);
  if (QA.on && !$('#sheet').classList.contains('qadd')) QA.on = false;
  chAfterRender(); navBadge();
  document.querySelectorAll('.utabs, .chtabs').forEach((r) => { const t = r.querySelector('.on'); if (t && r.scrollWidth > r.clientWidth) r.scrollLeft = Math.max(0, t.offsetLeft - (r.clientWidth - t.offsetWidth) / 2); }); // đợt 14: tab rows scroll sideways
}
const rerender = () => { render.keep = true; render(); };
window.addEventListener('resize', () => { if (EMAIL && wide() !== UI.wide) rerender(); });

/* ---------- small parts ---------- */
/* đợt 18: on every calendar view a lesson's colour is its attendance, no longer its subject (môn); the colours are --s-* in app.css, shared with the student page.
   The second value is the same colour as plain hex for the Android widget. */
const STC = { '': ['un', '#2f6fe0'], present: ['ok', '#17864a'], excused: ['ex', '#f2c230'], absent: ['bad', '#d03b2f'], noshow: ['bad', '#d03b2f'], cancel: ['off', '#c3c8d2'] };
const stVar = (o) => 'var(--s-' + (STC[stOf(o)] || STC[''])[0] + ')';
const stHex = (o) => (STC[stOf(o)] || STC[''])[1];
const stTxt = (o) => (stOf(o) === 'cancel' ? 'Đã hủy' : stName(o, stOf(o)) || 'Chưa điểm danh');
function sesChip(o, kind) {
  const s = stu(o.sid), st = stOf(o), m = stVar(o);
  const mark = st === 'present' ? ' ✓' : st === 'absent' ? ' ✗' : st === 'excused' ? ' ⏳' : st === 'noshow' ? ' ⊘' : '';
  const tag = (o.x && o.x.trial ? '<span class="tg try">thử</span>' : '') + (o.x && o.x.mkOf ? '<span class="tg">bù</span>' : '') + (o.moved ? '<span class="tg">dời</span>' : '') + (st === 'cancel' ? '<span class="tg">hủy</span>' : '') + (centerOf(s) ? '<span class="tg ctr">' + esc(ctrShort(centerOf(s))) + '</span>' : '');
  if (kind === 'mini') return '<button class="mini st-' + st + '" style="--m:' + m + '" data-act="ses" data-sub="1" data-k="' + esc(o.k) + '"><b>' + o.t + '</b> ' + esc(s.name) + '</button>';
  const past0 = !st && (o.d < today() || (o.d === today() && o.t < nowHM()));
  return '<button class="ses st-' + st + (past0 ? ' past0' : '') + '" style="--m:' + m + '" data-act="ses" data-sub="1" data-k="' + esc(o.k) + '"><span class="t">' + o.t + '<small>' + o.dur + "'" + '</small></span><span class="n"><b>' + esc(s.name) + '</b>' + tag + '<small>' + esc([MON[monOf(s)].n, s.area].filter(Boolean).join(' · ')) + '</small></span><span class="mk">' + mark + '</span></button>';
}
function banners() {
  let h = '';
  // a make-up past its deadline: ask once, right here (the app never deducts by itself)
  const over = makeups().filter((m) => m.over);
  if (over.length > 1) return '<div class="banner bad ovr"><span class="grow"><b>' + over.length + ' buổi</b> quá hạn học bù · ' + esc([...new Set(over.map((m) => stu(m.sid).name))].slice(0, 3).join(', ')) + '</span><button class="btn sm" data-act="mkList">Xem</button></div>' + unBanner();
  over.slice(0, 1).forEach((m) => { const s = stu(m.sid); h += '<div class="banner bad ovr"><span class="grow"><b>' + esc(s.name) + '</b> quá hạn học bù (hạn ' + dm(m.due) + ')</span><button class="btn sm" data-act="mkExt" data-k="' + esc(m.a.id) + '">Gia hạn</button><button class="btn sm bad" data-act="mkDed" data-k="' + esc(m.a.id) + '">Trừ buổi</button></div>'; });
  return h + unBanner();
}
function unBanner() { const un = unmarked().filter((o) => o.d < today()); return un.length ? '<div class="banner"><span class="grow">' + un.length + ' buổi trước chưa điểm danh</span><button class="btn sm" data-act="unList">Xem</button></div>' : ''; }
/* orange strip on top of Lịch: students with a make-up nobody has scheduled yet (hidden when none) */
function mkStrip() { const w = mkWaiting(); return w.length ? '<button class="ostrip" data-act="mkGo"><b>' + w.length + '</b> học viên chờ bù<span class="grow"></span>Xem ›</button>' : ''; }

/* ---------- Lịch (đợt 7: like Google Calendar) ----------
   Tuần = hour grid (the main view). Title "Tháng 12 ▾" drops a mini month + month chips; ☰ picks Ngày / Tuần / Tháng;
   the small calendar icon with today's number goes back to today. Tap a day number → that day's list (tick / Vắng / ＋). */
const CV = { day: 'Ngày', week: 'Tuần', month: 'Tháng' };
const cvOf = (v) => (CV[v] ? v : 'week'); // old 'combo' (Kết hợp) → Tuần
const PXH = 60; // pixels per hour in the grid
const hmMin = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
/* hours shown (đợt 11): always the whole day 0:00–24:00 like Google Calendar, so any hour can be tapped to add,
   also when there are no lessons or no students yet. The grid opens scrolled to the current time (nowScroll). */
function hourRange() { return [0, 24]; }
/* lessons that overlap in one day sit side by side */
function lanes(os) {
  const ev = os.map((o) => { const s = hmMin(o.t); return { o, s, e: s + (+o.dur || 60) }; }).sort((x, y) => x.s - y.s || y.e - x.e);
  const out = []; let grp = [], end = -1;
  const flush = () => { const cols = []; for (const x of grp) { let i = cols.findIndex((e) => e <= x.s); if (i < 0) { i = cols.length; cols.push(0); } cols[i] = x.e; x.col = i; } grp.forEach((x) => (x.n = cols.length)); out.push(...grp); grp = []; };
  for (const x of ev) { if (grp.length && x.s >= end) { flush(); end = -1; } grp.push(x); end = Math.max(end, x.e); }
  if (grp.length) flush();
  return out;
}
const calTitle = (d) => { const dd = dOf(d); return 'Tháng ' + (dd.getMonth() + 1) + (dd.getFullYear() !== new Date().getFullYear() ? '/' + dd.getFullYear() : ''); };
function weekGrid(days, t) {
  const [H0, H1] = hourRange(days), n = days.length, now = new Date();
  let h = '<div class="wg-hd stky" style="grid-template-columns:var(--hw) repeat(' + n + ',1fr)"><span></span>' + days.map((ds) => {
    const os = occsOn(ds).filter((o) => stOf(o) !== 'cancel'), un = os.filter((o) => !stOf(o) && (ds < t || (ds === t && o.t <= nowHM()))).length;
    return '<button class="wg-day' + (ds === t ? ' today' : '') + '" data-act="daySheet" data-d="' + ds + '" title="Danh sách ngày này"><small>' + WD[dOf(ds).getDay()] + '</small><b>' + dOf(ds).getDate() + '</b>' + (un ? '<i class="wg-un" title="Chưa điểm danh">' + un + '</i>' : '') + '</button>';
  }).join('') + '</div>';
  h += '<div class="wg" id="wgrid" style="grid-template-columns:var(--hw) repeat(' + n + ',1fr);--px:' + PXH + 'px"><div class="wg-hrs" style="height:' + (H1 - H0) * PXH + 'px">';
  for (let x = H0 + 1; x < H1; x++) h += '<span style="top:' + (x - H0) * PXH + 'px">' + pad(x % 24) + ':00</span>';
  h += '</div>';
  for (const ds of days) {
    h += '<div class="wg-col' + (ds === t ? ' today' : '') + '" data-d="' + ds + '" data-h0="' + H0 + '" style="height:' + (H1 - H0) * PXH + 'px">';
    for (const x of lanes(occsOn(ds).concat(privOn(ds)))) {
      const o = x.o, w = 100 / x.n;
      if (o.pv) { const top = (x.s / 60 - H0) * PXH, ht = Math.max(22, (x.e - x.s) / 60 * PXH - 2); h += '<button class="wev pv' + (x.n > 1 ? ' nar' : '') + '" style="top:' + top + 'px;height:' + ht + 'px;left:calc(' + x.col * w + '% + 1px);width:calc(' + w + '% - 3px)" data-act="pvEdit" data-id="' + o.p.id + '" data-d="' + ds + '" title="' + esc((o.p.title || 'Việc riêng') + ' · ' + o.t) + '"><b>' + esc(o.p.title || 'Việc riêng') + '</b>' + (UI.wide || n === 1 ? '<small>' + o.t + '–' + hmOf(x.e) + '</small>' : '') + '</button>'; continue; }
      const s = stu(o.sid), st = stOf(o), ctr = centerOf(s);
      const tag = o.x && o.x.trial ? 'thử' : o.x && o.x.mkOf ? 'bù' : '';
      const top = (x.s / 60 - H0) * PXH, ht = Math.max(22, (x.e - x.s) / 60 * PXH - 2);
      h += '<button class="wev st-' + st + (x.n > 1 ? ' nar' : '') + '" style="top:' + top + 'px;height:' + ht + 'px;left:calc(' + x.col * w + '% + 1px);width:calc(' + w + '% - 3px);--m:' + stVar(o) + '" data-act="ses" data-k="' + esc(o.k) + '" title="' + esc(s.name + ' · ' + o.t + (ctr ? ' · ' + ctr.name : '') + ' · ' + stTxt(o)) + '">' +
        '<b>' + esc(s.name) + '</b>' + (ctr ? '<span class="wct">' + esc(ctrShort(ctr)) + '</span>' : '') + (tag ? '<span class="wct">' + tag + '</span>' : '') + (UI.wide || n === 1 ? '<small>' + o.t + '–' + hmOf(x.e) + '</small>' : '') + '</button>';
    }
    if (ds === t) { const y = (now.getHours() + now.getMinutes() / 60 - H0) * PXH; if (y > 0 && y < (H1 - H0) * PXH) h += '<i class="now" style="top:' + y + 'px"></i>'; }
    h += '</div>';
  }
  return h + '</div>';
}
const hmOf = (min) => pad(Math.floor(min / 60) % 24) + ':' + pad(min % 60);
/* the small line under the grid: today at a glance, tap → today's list */
function todayLine(t) {
  const os = occsOn(t).filter((o) => stOf(o) !== 'cancel'), un = os.filter((o) => !stOf(o)).length, due = os.filter((o) => !stOf(o) && o.t <= nowHM()).length;
  // đợt 10b: a thin bar pinned right above the bottom bar (always in sight); orange while a lesson that has started is not marked
  return '<button class="tline tbar' + (due ? ' due' : '') + '" data-act="daySheet" data-d="' + t + '"><span class="grow">' + (os.length ? 'Hôm nay ' + os.length + ' buổi · ' + (un ? 'còn ' + un + ' chưa điểm danh' : 'đã điểm danh hết') : 'Hôm nay không có buổi nào') + '</span>' + I.right + '</button>';
}
/* a day's list (old Kết hợp): tick / Vắng / ⋯ and ＋ Thêm vào ngày này. Used by the day sheet and the Ngày view. */
function dayList(d, inSheet) {
  const os = occsOn(d), t = today();
  return (inSheet ? '' : '<div class="dayhd"><b>' + (d === t ? 'Hôm nay · ' : '') + fullDate(d) + '</b><span class="sub">' + (os.length ? os.filter((o) => stOf(o)).length + '/' + os.length + ' đã điểm danh' : '') + '</span></div>') +
    (inSheet && os.length ? '<div class="sub dls">' + os.filter((o) => stOf(o)).length + '/' + os.length + ' đã điểm danh</div>' : '') +
    (os.concat(privOn(d)).sort((a, b) => a.t.localeCompare(b.t)).map((o) => (o.pv ? pvRow(o) : attCard(o))).join('') || '<div class="none">Ngày này không có học viên nào trong lịch.</div>') +
    '<button class="btn ghost wide" data-act="addDay" data-sub="1" data-d="' + d + '">' + I.plus + ' Thêm vào ngày này</button>';
}
function daySheet(ds) {
  daySheet.ds = ds;
  const keep = $('#sheet .in') && $('#sheet').classList.contains('daysh') ? $('#sheet .in').scrollTop : 0;
  openSheet(hd((ds === today() ? 'Hôm nay · ' : '') + fullDate(ds)) + '<div class="dsw" id="dsw"><div class="dstrk" id="dstrk">' + dayList(ds, 1) + '</div></div>', null, 'daysh', () => daySheet(ds));
  if (keep) $('#sheet .in').scrollTop = keep;
  wireDaySwipe(ds);
}
/* đợt 10b: swipe the day sheet ← → for the next / previous day. The list follows the finger with the day before and after
   beside it (like the week grid); past a quarter of the width or a flick it moves on, the title changes and the
   calendar behind follows to that day's week. Same care as đợt 9: once sideways the page owns the touch (no fling). */
function wireDaySwipe(ds) {
  const el = $('#dsw'), tr = $('#dstrk'); if (!el || !tr) return;
  let x0 = null, y0 = 0, t0 = 0, dx = 0, mode = '', W = 0, pid = null;
  const set = (x, anim) => { tr.style.transition = anim ? 'transform .22s ease-out' : 'none'; tr.style.transform = x ? 'translateX(' + x + 'px)' : ''; };
  const sides = () => { if (tr.querySelector('.dspane')) return; [[-1, 'prv'], [1, 'nxt']].forEach(([n, c]) => { const p = document.createElement('div'); p.className = 'dspane ' + c; p.setAttribute('aria-hidden', 'true'); const d2 = addDays(ds, n); p.innerHTML = '<div class="dshd">' + (d2 === today() ? 'Hôm nay · ' : '') + fullDate(d2) + '</div>' + dayList(d2, 1).replace(/ id="/g, ' data-xid="'); tr.appendChild(p); }); };
  el.addEventListener('pointerdown', (e) => { if (e.button > 0 || !e.isPrimary || wireDaySwipe.busy || e.target.closest('input,select,textarea')) return; x0 = e.clientX; y0 = e.clientY; t0 = Date.now(); dx = 0; mode = ''; W = el.clientWidth || 300; pid = e.pointerId; });
  el.addEventListener('pointermove', (e) => {
    if (x0 == null || e.pointerId !== pid) return;
    const mx = e.clientX - x0, my = e.clientY - y0;
    if (!mode) { if (Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my) * 1.2) { mode = 'h'; try { el.setPointerCapture(pid); } catch { /* */ } sides(); el.classList.add('drag'); } else if (Math.abs(my) > 10) { x0 = null; return; } else return; }
    dx = Math.max(-W, Math.min(W, mx)); set(dx);
  });
  el.addEventListener('touchmove', (e) => { if (mode === 'h' && e.cancelable) e.preventDefault(); }, { passive: false });
  const end = (e) => {
    if (x0 == null || (e && e.pointerId !== pid)) return;
    x0 = null; if (mode !== 'h') return;
    mode = ''; wireDaySwipe.drag = Date.now(); el.classList.remove('drag');
    const fast = Math.abs(dx) > 30 && Date.now() - t0 < 300, n = e.type !== 'pointercancel' && (Math.abs(dx) > W * 0.25 || fast) ? (dx < 0 ? 1 : -1) : 0;
    set(n ? -n * W : 0, true);
    if (!n) return;
    wireDaySwipe.busy = 1;
    setTimeout(() => {
      wireDaySwipe.busy = 0; const nd = addDays(ds, n), wk = mondayOf(nd) !== mondayOf(UI.cd) || UI.cv !== 'week';
      daySheet.ds = nd; UI.cd = nd; const y = $('#sheet .in') ? $('#sheet .in').scrollTop : 0;
      if (wk && UI.page === 'cal') rerender(); // render() redraws the open day sheet for daySheet.ds
      if (!$('#dsw') || $('#sheet').querySelector('.hd h3').textContent.indexOf(fullDate(nd)) < 0) daySheet(nd);
      if ($('#sheet .in') && y) $('#sheet .in').scrollTop = 0;
    }, 230);
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('click', (e) => { if (Date.now() - (wireDaySwipe.drag || 0) < 350) { e.stopPropagation(); e.preventDefault(); } }, true);
}
/* title tap: mini month with coloured dots + month chips; tap a day → go there and fold up.
   Đợt 8: the mini month sits on a 3-panel track (last / this / next month) that follows the finger;
   let go past a quarter of the width (or flick) and it slides on, the chips and the week grid below follow. */
function miniMonth(pm) {
  const t = today(), first = pm + '-01', g0 = mondayOf(first), m = dOf(first).getMonth();
  let g = '<div class="mm"><div class="mh">' + ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((x) => '<span>' + x + '</span>').join('') + '</div><div class="dg">';
  for (let i = 0; i < 42; i++) {
    const ds = addDays(g0, i); if (i === 35 && dOf(ds).getMonth() !== m) break;
    const os = occsOn(ds).filter((o) => stOf(o) !== 'cancel').concat(privOn(ds));
    const inWk = UI.cv === 'week' ? mondayOf(ds) === mondayOf(UI.cd) : UI.cv === 'day' ? ds === UI.cd : false;
    g += '<button class="dc' + (dOf(ds).getMonth() !== m ? ' out' : '') + (ds === t ? ' today' : '') + (inWk ? ' inwk' : '') + '" data-act="cdrop" data-d="' + ds + '"><b>' + dOf(ds).getDate() + '</b><span class="sdots">' + os.slice(0, 4).map((o) => '<i style="background:' + (o.pv ? 'var(--pv)' : stVar(o)) + '"></i>').join('') + '</span></button>';
  }
  return g + '</div></div>';
}
function calDrop() {
  const t = today(), pm = UI.pm || UI.cd.slice(0, 7);
  let chips = '';
  for (let k = -6; k <= 12; k++) {
    const ym = ymAdd(t.slice(0, 7), k);
    if (ym.slice(5) === '01' || k === -6) chips += '<span class="yr">' + ym.slice(0, 4) + '</span>';
    chips += '<button class="fc' + (ym === pm ? ' on' : '') + '" data-act="cpm" data-m="' + ym + '">tháng ' + (+ym.slice(5)) + '</button>';
  }
  return '<div class="cdrop" id="cdrop"><div class="mchips" id="mchips">' + chips + '</div><div class="mmwin" id="mmwin"><div class="mmtrack" id="mmtrack">' + miniMonth(ymAdd(pm, -1)) + miniMonth(pm) + miniMonth(ymAdd(pm, 1)) + '</div></div></div>';
}
/* the shown month changed (swipe or chip): the week grid / day / month view below follows it */
function calMonth(ym) {
  UI.pm = ym;
  UI.cd = ym === today().slice(0, 7) ? today() : ym + '-01';
}
function wireDrop() {
  const win = $('#mmwin'), tr = $('#mmtrack'); if (!win || !tr) return;
  let x0 = null, y0 = 0, t0 = 0, dx = 0, mode = '', W = 0, pid = null;
  const ms = tr.children, hOf = (i) => (ms[i] ? ms[i].offsetHeight : 0), hM = hOf(1);
  win.style.height = hM + 'px'; // the window is as tall as the shown month (5 or 6 rows), not the tallest of the three
  const set = (x, anim) => {
    tr.style.transition = win.style.transition = anim ? 'transform .22s ease-out, height .22s ease-out' : 'none';
    tr.style.transform = 'translateX(calc(-33.3333% + ' + x + 'px))';
    win.style.height = Math.round(hM + ((x < 0 ? hOf(2) : hOf(0)) - hM) * Math.min(1, Math.abs(x) / (W || 300))) + 'px';
  };
  win.addEventListener('pointerdown', (e) => { if (e.button > 0 || wireDrop.busy) return; x0 = e.clientX; y0 = e.clientY; t0 = Date.now(); dx = 0; mode = ''; W = win.clientWidth || 300; pid = e.pointerId; });
  win.addEventListener('pointermove', (e) => {
    if (x0 == null || e.pointerId !== pid) return;
    const mx = e.clientX - x0, my = e.clientY - y0;
    if (!mode) { if (Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my)) { mode = 'h'; try { win.setPointerCapture(pid); } catch { /* */ } } else if (Math.abs(my) > 10) { mode = 'v'; x0 = null; return; } else return; }
    dx = Math.max(-W, Math.min(W, mx)); set(dx);
  });
  const end = (e) => {
    if (x0 == null || (e && e.pointerId !== pid)) return;
    x0 = null;
    if (mode !== 'h') return;
    wireDrop.drag = Date.now();
    const fast = Math.abs(dx) > 30 && Date.now() - t0 < 300, n = Math.abs(dx) > W * 0.25 || fast ? (dx < 0 ? 1 : -1) : 0;
    set(n ? -n * W : 0, true);
    if (!n) return;
    wireDrop.busy = 1;
    setTimeout(() => { wireDrop.busy = 0; calMonth(ymAdd(UI.pm || UI.cd.slice(0, 7), n)); rerender(); }, 230);
  };
  win.addEventListener('touchmove', (e) => { if (mode === 'h' && e.cancelable) e.preventDefault(); }, { passive: false }); // no browser fling that eats the next tap
  win.addEventListener('pointerup', end); win.addEventListener('pointercancel', end);
  // a drag is not a tap on the day under the finger
  win.addEventListener('click', (e) => { if (Date.now() - (wireDrop.drag || 0) < 350) { e.stopPropagation(); e.preventDefault(); } }, true);
}
/* today button (đợt 8): scroll the grid to the current hour and light up today's column for a moment */
function todayFlash() {
  if (!UI.tgo) return; UI.tgo = 0;
  const sc = $('#scroll'); if (!sc) return;
  const col = $('.wg-col.today'), day = $('.wg-day.today'), cell = $('.mc.today');
  [col, day, cell].forEach((el) => { if (el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); } });
  if (col) {
    const now = col.querySelector('.now'), hd = $('.wg-hd'), off = (hd ? hd.offsetHeight : 0) + 12;
    const y = now ? now.getBoundingClientRect().top : col.getBoundingClientRect().top + 0;
    const target = sc.scrollTop + y - sc.getBoundingClientRect().top - (now ? sc.clientHeight / 3 : off);
    sc.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
  } else sc.scrollTo({ top: 0, behavior: 'smooth' });
}
/* đợt 11: when the app opens or Lịch is entered, the week grid starts with the current time about a third down
   (not at 0:00 or the first lesson). Works for any week shown: it is the time of day that matters. */
function nowScroll() {
  const sc = $('#scroll'), col = $('#cstrk > .wg .wg-col'); if (!sc || !col || UI.page !== 'cal') return;
  const n = new Date(), y = col.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop + (n.getHours() + n.getMinutes() / 60 - +col.dataset.h0) * PXH;
  sc.scrollTop = Math.max(0, y - sc.clientHeight / 3);
}
/* ← / → swipe on the calendar (đợt 9): the week / day / month follows the finger like the month drop-down,
   with the one before and after drawn beside it; past a quarter of the width (or a quick flick) it slides on. */
function wireCal() {
  const el = $('#calsw'), tr = $('#cstrk');
  if (el && tr) {
    let x0 = null, y0 = 0, t0 = 0, dx = 0, mode = '', W = 0, pid = null;
    const set = (x, anim) => { tr.style.transition = anim ? 'transform .22s ease-out' : 'none'; tr.style.transform = x ? 'translateX(' + x + 'px)' : ''; };
    const sides = () => {
      if (tr.querySelector('.cspane')) return;
      const t = today();
      [[-1, 'prv'], [1, 'nxt']].forEach(([n, c]) => { const p = document.createElement('div'); p.className = 'cspane ' + c; p.setAttribute('aria-hidden', 'true'); p.innerHTML = calBody(UI.cv, calStep(UI.cv, UI.cd, n), t).replace(/ id="/g, ' data-xid="'); tr.appendChild(p); });
    };
    el.addEventListener('pointerdown', (e) => { if (e.button > 0 || !e.isPrimary || wireCal.busy) return; x0 = e.clientX; y0 = e.clientY; t0 = Date.now(); dx = 0; mode = ''; W = el.clientWidth || 300; pid = e.pointerId; });
    el.addEventListener('pointermove', (e) => {
      if (x0 == null || e.pointerId !== pid) return;
      const mx = e.clientX - x0, my = e.clientY - y0;
      if (!mode) {
        if (Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my) * 1.2) { mode = 'h'; try { el.setPointerCapture(pid); } catch { /* */ } sides(); el.classList.add('drag'); }
        else if (Math.abs(my) > 10) { x0 = null; return; } else return;
      }
      dx = Math.max(-W, Math.min(W, mx)); set(dx);
    });
    // once the drag is sideways the page owns the touch: the browser then starts no fling of its own,
    // which would swallow the next tap (that was why the today button needed two taps after a swipe)
    el.addEventListener('touchmove', (e) => { if (mode === 'h' && e.cancelable) e.preventDefault(); }, { passive: false });
    const end = (e) => {
      if (x0 == null || (e && e.pointerId !== pid)) return;
      x0 = null;
      if (mode !== 'h') return;
      mode = ''; wireCal.drag = Date.now(); el.classList.remove('drag');
      const fast = Math.abs(dx) > 30 && Date.now() - t0 < 300, n = e.type !== 'pointercancel' && (Math.abs(dx) > W * 0.25 || fast) ? (dx < 0 ? 1 : -1) : 0;
      set(n ? -n * W : 0, true);
      if (!n) { setTimeout(() => { if (!mode) tr.style.transition = ''; }, 240); return; }
      wireCal.busy = 1;
      setTimeout(() => { wireCal.busy = 0; UI.cd = calStep(UI.cv, UI.cd, n); UI.cpop = false; UI.slide = 0; rerender(); }, 230);
    };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    // a drag is not a tap on the lesson / day under the finger
    el.addEventListener('click', (e) => { if (Date.now() - (wireCal.drag || 0) < 350) { e.stopPropagation(); e.preventDefault(); } }, true);
    if (UI.slide) { el.classList.add(UI.slide > 0 ? 'sl-l' : 'sl-r'); UI.slide = 0; }
  }
  const ch = $('#mchips .on'); if (ch) { const box = $('#mchips'); box.scrollLeft = ch.offsetLeft - (box.clientWidth - ch.offsetWidth) / 2; }
  wireDrop(); todayFlash();
  // đợt 10: one tap (or right-click) on an empty spot → a 1-hour box + the quick-add panel (like Google Calendar).
  // A tap is a click: scrolling or a sideways swipe never makes one (the swipe guard above swallows it).
  const g = $('#wgrid'); if (!g) return;
  const at = (col, y) => { const r = col.getBoundingClientRect(); return Math.max(0, Math.min(23 * 60 + 30, +col.dataset.h0 * 60 + Math.floor((y - r.top) / PXH * 2) * 30)); };
  g.addEventListener('click', (e) => { if (e.target.closest('.wev') || e.target.closest('.wdraft')) return; const col = e.target.closest('.wg-col'); if (!col) return; e.preventDefault(); e.stopPropagation(); quickAdd(col.dataset.d, hmOf(at(col, e.clientY)), 60); });
  g.addEventListener('contextmenu', (e) => { const col = e.target.closest('.wg-col'); if (!col || e.target.closest('.wev')) return; e.preventDefault(); quickAdd(col.dataset.d, hmOf(at(col, e.clientY)), 60); });
  if (QA.on) qaDraw();
}

/* ---------- Lịch ---------- */
function viewCal() {
  UI.cv = cvOf(UI.cv);
  const cv = UI.cv, d = UI.cd, t = today();
  if (UI.sid && stu(UI.sid) && !UI.wide) return { title: esc(stu(UI.sid).name), back: 1, right: '<button class="ic" data-act="editStu" data-id="' + UI.sid + '" title="Sửa">' + I.edit + '</button>', body: stuDetail(stu(UI.sid)), after2: stuAfter };
  const title = '<button class="ttl' + (UI.cpop ? ' open' : '') + '" data-act="calPick">' + calTitle(UI.cpop && UI.pm ? UI.pm + '-01' : d) + I.caret + '</button>';
  const lead = '<button class="ic" data-act="cvMenu" title="Ngày / Tuần / Tháng" aria-label="Chọn kiểu xem">' + I.menu + '</button>';
  const right = (UI.wide ? '<button class="ic" data-act="cmove" data-n="-1" title="Trước">' + I.left + '</button><button class="ic" data-act="cmove" data-n="1" title="Sau">' + I.right + '</button>' : '') +
    '<button class="ic tdy" data-act="cmove" data-n="0" title="Hôm nay" aria-label="Hôm nay">' + I.cal0 + '<span>' + dOf(t).getDate() + '</span></button>' +
    '<button class="ic" data-act="addDay" data-d="' + (cv === 'day' ? d : d) + '" title="Thêm vào ngày này">' + I.plus + '</button>';
  const top = (UI.cpop ? calDrop() : '') + mkStrip() + banners();
  // đợt 11: no students yet → still the empty calendar (tap an hour to add), with a slim hint above it
  const none = !live('students').length ? '<button class="tline tbar nostu" data-act="editStu"><span class="grow">Chưa có học viên · <b>Thêm học viên</b></span>' + I.right + '</button>' : '';
  const b = calBody(cv, d, t);
  return { title, lead, right, body: top + '<div id="calsw" class="calsw"><div class="cstrk" id="cstrk">' + b + '</div></div>', after: none || todayLine(t), after2: wireCal, cls: 'calsc' };
}
/* what the calendar shows for one week / day / month (also drawn beside it while swiping) */
function calBody(cv, d, t) {
  let b = '';
  if (cv === 'month') {
    const first = d.slice(0, 8) + '01', g0 = mondayOf(first), m = dOf(first).getMonth();
    b += '<div class="month"><div class="mh">' + ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((x) => '<span>' + x + '</span>').join('') + '</div><div class="mg">';
    for (let i = 0; i < 42; i++) {
      const ds = addDays(g0, i), os = occsOn(ds).filter((o) => stOf(o) !== 'cancel').concat(privOn(ds)).sort((a, b) => a.t.localeCompare(b.t));
      if (i === 35 && dOf(ds).getMonth() !== m) break;
      b += '<button class="mc' + (dOf(ds).getMonth() !== m ? ' out' : '') + (ds === t ? ' today' : '') + '" data-act="cpick" data-d="' + ds + '"><b>' + dOf(ds).getDate() + '</b>' +
        (UI.wide ? os.slice(0, 3).map((o) => o.pv ? '<span class="ml pv">' + o.t + ' ' + esc(o.p.title || 'Việc riêng') + '</span>' : '<span class="ml st-' + stOf(o) + '" style="--m:' + stVar(o) + '">' + o.t + ' ' + esc(stu(o.sid).name) + '</span>').join('') + (os.length > 3 ? '<span class="sub">+' + (os.length - 3) + '</span>' : '') : (os.length ? '<span class="mdots">' + os.slice(0, 4).map((o) => '<i style="background:' + (o.pv ? 'var(--pv)' : stVar(o)) + '"></i>').join('') + '</span>' : '')) + '</button>';
    }
    b += '</div></div><div class="sub hint">Bấm một ngày để xem tuần đó. Vuốt sang trái / phải để đổi tháng.</div>';
  } else if (cv === 'day') {
    b += dayList(d);
  } else {
    const mon = mondayOf(d), days = []; for (let i = 0; i < 7; i++) days.push(addDays(mon, i));
    b += weekGrid(days, t);
  }
  return b;
}
/* the date one step (week / day / month) before or after d */
function calStep(cv, d, n) {
  if (cv === 'month') { const ym = ymAdd(d.slice(0, 7), n); return ym === today().slice(0, 7) ? today() : ym + '-01'; }
  return addDays(d, cv === 'day' ? n : 7 * n);
}

/* ---------- Việc riêng (đợt 10) ----------
   The teacher's own events, so Google Calendar is no longer needed: title, time, repeat. Grey on the calendar,
   kept in this teacher's own file only (the other teacher never sees them), never sent to Gemini, counted nowhere. */
const REP = { '': 'Không lặp lại', d: 'Hằng ngày', w: 'Hằng tuần', m: 'Hằng tháng' };
function privOn(ds) {
  const out = [], dd = dOf(ds);
  for (const p of live('priv')) {
    if (!p.d || ds < p.d || (p.until && ds > p.until) || (p.skip && p.skip[ds])) continue;
    const ok = !p.rep ? p.d === ds : p.rep === 'd' ? true : p.rep === 'w' ? dOf(p.d).getDay() === dd.getDay() : p.rep === 'm' ? dOf(p.d).getDate() === dd.getDate() : false;
    if (ok) out.push({ pv: 1, k: 'p:' + p.id + '|' + ds, p, d: ds, t: p.t || '08:00', dur: +p.dur || 60 });
  }
  return out.sort((a, b) => a.t.localeCompare(b.t));
}
const repTxt = (p) => (p.rep === 'w' ? 'Hằng tuần vào ' + WDL[dOf(p.d).getDay()] : p.rep === 'm' ? 'Hằng tháng ngày ' + dOf(p.d).getDate() : REP[p.rep || '']);
function pvRow(o) { return '<button class="pvrow" data-act="pvEdit" data-sub="1" data-id="' + o.p.id + '" data-d="' + o.d + '"><span class="bar"></span><span class="grow"><b>' + esc(o.p.title || 'Việc riêng') + (o.p.rep ? ' <small>↻</small>' : '') + '</b><small>' + o.t + '–' + hmOf(hmMin(o.t) + o.dur) + ' · Việc riêng</small></span></button>'; }
function pvSheet(id, ds) {
  const p = id ? get('priv', id) : { d: ds || today(), t: UI.adT || '08:00', dur: 60, rep: '' }; if (!p) return;
  const end = hmOf(hmMin(p.t) + (+p.dur || 60)), d0 = ds || p.d;
  const reps = Object.keys(REP).map((k) => '<option value="' + k + '"' + ((p.rep || '') === k ? ' selected' : '') + '>' + REP[k] + '</option>').join('');
  let h = hd(id ? 'Việc riêng' : 'Việc riêng mới') + '<input id="pvT" class="qatitle" placeholder="Thêm tiêu đề" value="' + esc(p.title || '') + '"' + (id ? '' : ' autofocus') + '>' +
    '<div class="row"><div class="grow"><label>' + (p.rep ? 'Bắt đầu từ' : 'Ngày') + '</label><input type="date" id="pvD" value="' + esc(p.d) + '"></div><div class="w90"><label>Từ</label><input type="time" id="pvS" value="' + esc(p.t) + '"></div><div class="w90"><label>Đến</label><input type="time" id="pvE" value="' + end + '"></div></div>' +
    '<label>Lặp lại</label><select id="pvR">' + reps + '</select><label>Ghi chú</label><input id="pvN" value="' + esc(p.note || '') + '" placeholder="Không bắt buộc">' +
    '<div class="sub">Chỉ mình bạn thấy. Không gửi cho Gemini, không tính vào buổi dạy hay tiền.</div>';
  if (id && p.rep) h += '<div class="banner pvb"><span class="grow">Đang mở ngày ' + dm(d0) + ' · ' + esc(repTxt(p)) + '</span></div>';
  h += '<div class="foot">' + (id ? '<button class="btn bad" data-act="pvDel" data-id="' + id + '" data-d="' + d0 + '">Xoá</button>' : '') + '<button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="pvSave" data-id="' + (id || '') + '">Lưu</button></div>';
  openSheet(h, null, 'small');
}
function pvPut(id, v) {
  const old = id ? get('priv', id) : null;
  const p = Object.assign({}, old || { id: uid(), c: Date.now() }, v);
  if (!p.rep) delete p.until;
  put('priv', p); return p;
}

/* ---------- Chạm ô trống trên lịch tuần (đợt 10, như Google Lịch) ----------
   One tap on an empty spot: a 1-hour box appears there (drag its dots to change the time) and a small panel at the bottom:
   title + time, and Việc riêng / Buổi học / Học thử. The calendar stays usable behind the panel. */
const QA = { on: false, d: '', t: '', dur: 60, kind: 'pv', moved: false };
function qaGone() { QA.on = false; document.querySelectorAll('.wdraft').forEach((x) => x.remove()); }
function qaDraw() {
  document.querySelectorAll('.wdraft').forEach((x) => x.remove());
  if (!QA.on) return;
  const col = document.querySelector('#cstrk > .wg .wg-col[data-d="' + QA.d + '"]'); if (!col) return;
  const h0 = +col.dataset.h0, el = document.createElement('div');
  el.className = 'wdraft'; el.style.top = (hmMin(QA.t) / 60 - h0) * PXH + 'px'; el.style.height = Math.max(14, QA.dur / 60 * PXH - 2) + 'px';
  el.innerHTML = '<i class="hdl t" data-h="t"></i><i class="hdl b" data-h="b"></i><span>' + QA.t + '–' + hmOf(hmMin(QA.t) + QA.dur) + '</span>';
  col.appendChild(el); qaWire(el, col);
}
/* drag a dot (top = start, bottom = end) or the box itself (moves it), in 15-minute steps */
function qaWire(el, col) {
  let y0 = 0, t0 = 0, d0 = 0, mode = '', pid = null;
  el.addEventListener('pointerdown', (e) => {
    e.stopPropagation(); if (e.button > 0) return;
    mode = e.target.dataset.h || 'm'; y0 = e.clientY; t0 = hmMin(QA.t); d0 = QA.dur; pid = e.pointerId;
    try { el.setPointerCapture(pid); } catch { /* */ }
  });
  el.addEventListener('pointermove', (e) => {
    if (!mode || e.pointerId !== pid) return; e.preventDefault();
    const step = Math.round((e.clientY - y0) / PXH * 4) * 15, lo = +col.dataset.h0 * 60, hi = Math.min(24 * 60, Math.max(lo + 60, Math.round(col.offsetHeight / PXH * 60) + lo));
    let s0 = t0, du = d0;
    if (mode === 't') { s0 = Math.min(t0 + d0 - 15, Math.max(lo, t0 + step)); du = t0 + d0 - s0; }
    else if (mode === 'b') du = Math.max(15, Math.min(hi - t0, d0 + step));
    else s0 = Math.max(lo, Math.min(hi - d0, t0 + step));
    if (s0 === hmMin(QA.t) && du === QA.dur) return;
    QA.t = hmOf(s0); QA.dur = du; QA.moved = true;
    el.style.top = (s0 / 60 - +col.dataset.h0) * PXH + 'px'; el.style.height = Math.max(14, du / 60 * PXH - 2) + 'px';
    el.querySelector('span').textContent = QA.t + '–' + hmOf(s0 + du); qaTimes();
  });
  const end = () => { if (mode) wireCal.drag = Date.now(); mode = ''; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('touchmove', (e) => { if (mode && e.cancelable) e.preventDefault(); }, { passive: false });
  el.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); });
}
function qaTimes() { const s = $('#qaS'), e = $('#qaE'), w = $('#qaW'); if (s) s.value = QA.t; if (e) e.value = hmOf(hmMin(QA.t) + QA.dur); if (w) w.textContent = fullDate(QA.d); }
function quickAdd(d, t, dur) {
  const keep = QA.on && $('#sheet').classList.contains('qadd'), title = keep && $('#qaTi') ? $('#qaTi').value : '';
  Object.assign(QA, { on: true, d, t, dur: dur || 60, moved: false });
  if (keep) { qaTimes(); if (QA.kind !== 'ses') { const b = $('#qaB'); if (b) b.innerHTML = qaBody(); } qaDraw(); return; } // another tap while the panel is open: just move the box
  const kinds = [['pv', 'Việc riêng'], ['ses', 'Buổi học'], ['try', 'Học thử']];
  const h = '<div class="qah"><button class="ic" data-act="close" title="Đóng">' + I.x + '</button><span class="grow"></span><button class="btn pri" data-act="qaSave" id="qaOk"' + (QA.kind === 'ses' ? ' disabled' : '') + '>' + (QA.kind === 'try' ? 'Tiếp' : 'Lưu') + '</button></div>' +
    '<input id="qaTi" class="qatitle' + (QA.kind === 'pv' ? '' : ' hide') + '" placeholder="Thêm tiêu đề" value="' + esc(title) + '">' +
    '<div class="qaw"><b id="qaW">' + fullDate(d) + '</b><span class="tms"><input type="time" id="qaS" value="' + t + '"><span>–</span><input type="time" id="qaE" value="' + hmOf(hmMin(t) + QA.dur) + '"></span></div>' +
    '<div class="qak chips">' + kinds.map(([k, l]) => '<button class="fc' + (QA.kind === k ? ' on' : '') + '" data-act="qaKind" data-k="' + k + '">' + l + '</button>').join('') + '</div>' +
    '<div id="qaB">' + qaBody() + '</div>';
  openSheet(h, null, 'qadd');
  qaDraw();
  const ti = $('#qaTi'); if (ti && QA.kind === 'pv' && UI.wide) setTimeout(() => ti.focus(), 50);
  const q0 = $('#qaQ'); if (q0) q0.oninput = () => qaFilter();
}
function qaFilter() {
  const q0 = $('#qaQ'), v = q0 ? q0.value.toLowerCase() : ''; document.querySelectorAll('#qaL [data-n]').forEach((b) => b.classList.toggle('hide', !b.dataset.n.includes(v)));
  const nb = $('#qaL .qanew'); if (nb) nb.outerHTML = qaNewBtn(q0 ? q0.value.trim() : '');
}
/* đợt 12: "＋ Học viên mới" on top of the student list in the quick-add panel. It opens Thêm học viên with the typed name,
   this weekday + time (+ length if the box was resized) as the weekly schedule, and the tapped day as the start date.
   < / Hủy come back to the panel. After Lưu: if the student now has a lesson in the tapped spot, done;
   if the schedule was removed, go on to Buổi lẻ at the tapped time, like picking an existing student. */
const qaNewBtn = (q) => '<button class="sc qanew" data-act="qaNew"><span class="bar"></span><span class="grow"><span class="nm">' + I.plus + (q ? ' Thêm "' + esc(q) + '" làm học viên mới' : ' Học viên mới') + '</span><span class="nums">Lịch ' + WD[dOf(QA.d).getDay()] + ' ' + esc(QA.t) + ' hằng tuần, sửa được trước khi lưu</span></span></button>';
function qaBody() {
  if (QA.kind === 'pv') return '<select id="qaR" class="qasel">' + Object.keys(REP).map((k) => '<option value="' + k + '">' + (k === 'w' ? 'Hằng tuần vào ' + WDL[dOf(QA.d).getDay()] : k === 'm' ? 'Hằng tháng ngày ' + dOf(QA.d).getDate() : REP[k]) + '</option>').join('') + '</select>';
  if (QA.kind === 'try') return '<div class="sub">Bấm Tiếp để ghi tên và SĐT người học thử.</div>';
  const studs = live('students').filter((x) => !x.off && !x.trial).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  if (!studs.length) return '<div class="none">Chưa có học viên. <button class="btn sm" data-act="qaNew">Thêm học viên</button></div>';
  return '<div class="search">' + I.search + '<input id="qaQ" placeholder="Chọn học viên"></div><div class="pick qapick" id="qaL">' + qaNewBtn() + studs.map((x) => '<button class="sc" style="--m:' + MON[monOf(x)].c + '" data-act="qaStu" data-id="' + x.id + '" data-n="' + esc(x.name.toLowerCase()) + '"><span class="bar"></span><span class="grow"><span class="nm">' + esc(x.name) + '</span><span class="nums">' + esc(wkText(x) || MON[monOf(x)].n) + '</span></span></button>').join('') + '</div>';
}
function qaRead() { const s = $('#qaS'), e = $('#qaE'); if (s && s.value) { const a = hmMin(s.value), b = e && e.value ? hmMin(e.value) : a + QA.dur; if (s.value !== QA.t || b - a !== QA.dur) QA.moved = true; QA.t = s.value; QA.dur = Math.max(15, b > a ? b - a : QA.dur); } }

/* ---------- Điểm danh ---------- */
function attCard(o) {
  const s = stu(o.sid), st = stOf(o), m = stVar(o), abs = st === 'excused' ? 'Có phép' : st === 'absent' ? (ctrAtt(o) ? 'Không lương' : 'Không phép') : st === 'noshow' ? 'Không phép' : '';
  const tag = (o.x && o.x.trial ? '' : o.x && o.x.mkOf ? ' · học bù' : o.x ? ' · buổi lẻ' : '') + (o.moved && o.od ? ' · dời từ ' + WD[dOf(o.od).getDay()] + ' ' + dm(o.od) : o.moved ? ' · đã dời' : '');
  const ctr = centerOf(s), c = !ctr && !s.trial ? counts(s.id) : null, low = c && c.total && c.left <= +S().lowLeft;
  return '<div class="ac st-' + st + (UI.sid === s.id ? ' sel' : '') + '" style="--m:' + m + '" data-act="openStu" data-id="' + s.id + '"><span class="bar"></span><div class="grow"><div class="nm">' + esc(s.name) + (o.x && o.x.trial ? '<span class="tg try">Học thử</span>' : '') + (low ? '<span class="tg org">còn ' + Math.max(0, c.left) + '</span>' : '') + '</div><div class="sub">' + o.t + ' · ' + MON[monOf(s)].n + esc(tag) + (!ctr && s.area ? ' · ' + esc(s.area) : '') + (ctr ? ' <span class="tg ctr">' + esc(ctrShort(ctr)) + '</span>' : '') + '</div></div>' +
    (st === 'cancel' ? '<button class="btn sm" data-act="uncancel" data-k="' + esc(o.k) + '">Đã hủy · Bỏ hủy</button>' :
      '<button class="tick' + (st === 'present' ? ' on' : '') + '" data-act="attTick" data-k="' + esc(o.k) + '" title="Có mặt" aria-label="Có mặt">' + I.att + '</button><button class="dd' + (abs ? ' on ' + st : '') + '" data-act="absMenu" data-k="' + esc(o.k) + '">' + (abs || 'Vắng') + I.down + '</button>') +
    '<button class="ic sm" data-act="ses" data-sub="1" data-k="' + esc(o.k) + '" title="Dời, hủy, nhận xét">' + I.more + '</button></div>';
}
/* ---------- Học viên ---------- */
const SF = { on: 'Đang học', low: 'Sắp hết', unpaid: 'Chưa đóng', trial: 'Học thử', off: 'Ngưng học' };
/* đợt 14: tab "Sắp hết" = private students (Dạy riêng, not trial, not stopped) who have used up their packages (red)
   or have lowLeft sessions or fewer left (orange, same limit as the orange tag). Center students go month to month,
   so they are never here; a center's unpaid salary stays in Tiền → Chưa thu. Fewest sessions left first. */
const lowOf = (s, c, lim) => !s.off && !s.trial && !centerOf(s) && c.total > 0 && c.left <= lim;
function lowCard(s, c, lim) {
  const z = c.left <= 0, tag = z ? 'Hết buổi' + (c.left < 0 ? ' · học quá ' + -c.left : '') : 'Còn ' + c.left + ' buổi';
  return '<div class="lowc' + (z ? ' zero' : '') + '">' + stuCard(s, c, lim, 1) + '<div class="lowa"><span class="tg ' + (z ? 'red' : 'org') + '">' + tag + '</span><span class="grow"></span><button class="btn sm pri" data-act="editPack" data-sid="' + s.id + '">' + I.plus + ' Gói mới</button>' + contactBtns(s, true) + '</div></div>';
}
/* đợt 10: compact card. Line 1: name + where (center in orange, or "Riêng") + at most one tag that needs attention.
   Line 2 (grey): weekly days and time ("T3 · T5 15:00") and the count. Call / Zalo as small icons on the right. */
const wkText = (s) => { const d = slotSteps(s)[0]; return wkList(slotsAt(s, today())) || (d ? 'từ ' + dm(d) + ': ' + wkList(slotsAt(s, d)) : ''); }; // the card stays one line: what is on now
const wkList = (zs) => {
  const by = {}; for (const z of zs.slice().sort((a, b) => ((+a.wd + 6) % 7) - ((+b.wd + 6) % 7))) (by[z.t] = by[z.t] || []).push(WD[+z.wd]);
  const di = (d) => (WD.indexOf(d) + 6) % 7;
  return Object.keys(by).sort((x, y) => di(by[x][0]) - di(by[y][0]) || x.localeCompare(y)).map((t) => by[t].join(' · ') + ' ' + t).join(', ');
};
function stuCard(s, c, lim, noC) {
  const ctr = centerOf(s), unpaid = !s.off && owesNow(s), mk = !s.off && makeups(s.id).filter((m) => !m.plan).length;
  const where = s.trial ? '<span class="tg try">Học thử</span>' : ctr ? '<span class="tg ctr">' + esc(ctrShort(ctr)) + '</span>' : '<span class="tg priv">Riêng</span>';
  const flag = unpaid ? '<span class="tg red">Chưa đóng</span>' : mk ? '<span class="tg org">chờ bù' + (mk > 1 ? ' ' + mk : '') + '</span>' : '';
  const wk = wkText(s), when = s.trial ? 'Học thử ' + (s.trialD ? WD[dOf(s.trialD).getDay()] + ' ' + dm(s.trialD) : '') : wk || 'chưa có lịch';
  let cnt = '';
  if (s.trial) cnt = '';
  else if (ctr) { const m = ctrMonth(s.id, today().slice(0, 7)); cnt = s.off ? '' : 'T' + (+today().slice(5, 7)) + ' đã dạy ' + m.done + '/' + m.plan; }
  else cnt = c.total ? '<span class="' + (c.left <= 0 ? 'zero' : c.left <= lim ? 'low' : '') + '">còn ' + Math.max(0, c.left) + '/' + c.total + '</span>' : 'chưa có gói';
  return '<div role="button" tabindex="0" class="sc cc' + (s.off ? ' off' : '') + (UI.sid === s.id ? ' sel' : '') + '" style="--m:' + MON[monOf(s)].c + '" data-act="openStu" data-id="' + s.id + '"><span class="bar"></span><span class="grow"><span class="l1"><span class="nm">' + esc(s.name) + '</span>' + where + flag + '</span><span class="l2">' + esc(when) + (cnt ? ' · ' + cnt : '') + '</span></span>' + (noC ? '' : contactBtns(s)) + '</div>';
}
/* "Chờ học bù" on top of Học viên: every student with a make-up still to do, nearest deadline first; tap to schedule */
function mkSection() {
  const by = {}; for (const m of makeups()) (by[m.sid] = by[m.sid] || []).push(m);
  const rows = Object.keys(by).map((sid) => ({ s: stu(sid), list: by[sid], open: by[sid].filter((m) => !m.plan) })).sort((a, b) => (!a.open.length - !b.open.length) || a.list[0].due.localeCompare(b.list[0].due));
  if (!rows.length) return '';
  return '<div class="mksec"><div class="mkh">Chờ học bù <span class="tg org">' + rows.filter((r) => r.open.length).length + '</span></div>' + rows.map((r) => {
    const m0 = r.open[0] || r.list[0], over = r.open.some((m) => m.over);
    const txt = r.open.length ? r.open.length + ' buổi chờ bù · ' + (over ? '<span class="red">quá hạn ' + dm(m0.due) + '</span>' : 'hạn ' + dm(m0.due)) : 'Đã xếp bù ' + dm(r.list[0].plan);
    return '<button class="mkr' + (r.open.length ? '' : ' done') + '" style="--m:' + MON[monOf(r.s)].c + '" data-act="mkStu" data-id="' + r.s.id + '"><span class="bar"></span><span class="grow"><b>' + esc(r.s.name) + '</b><small>' + txt + '</small></span><span class="btn sm">' + (r.open.length ? 'Xếp bù' : 'Xem') + '</span></button>';
  }).join('') + '</div>';
}
function stuList() {
  const ql = UI.sq.toLowerCase(), lim = +S().lowLeft, sf = SF[UI.sf] ? UI.sf : 'on';
  const alive = live('students'), cs = {}; alive.forEach((s) => (cs[s.id] = counts(s.id)));
  const inSf = (s) => sf === 'off' ? !!s.off : s.off ? false : sf === 'trial' ? !!s.trial : sf === 'unpaid' ? owesNow(s) : sf === 'low' ? lowOf(s, cs[s.id], lim) : true;
  let all = alive.filter((s) => inSf(s) && (UI.mon === 'all' || monOf(s) === UI.mon) && (!ql || (s.name + ' ' + (s.area || '')).toLowerCase().includes(ql)));
  const az = (a, b) => a.name.localeCompare(b.name, 'vi');
  const by = sf === 'low' ? (a, b) => cs[a.id].left - cs[b.id].left || az(a, b) : { az, new: (a, b) => (b.c || 0) - (a.c || 0) || az(a, b), low: (a, b) => (cs[a.id].total ? cs[a.id].left : 999) - (cs[b.id].total ? cs[b.id].left : 999) }[UI.sort] || ((a, b) => 0);
  all = all.sort(by);
  const lows = alive.filter((s) => lowOf(s, cs[s.id], lim)), nOf = { on: alive.filter((s) => !s.off).length, low: lows.length, unpaid: alive.filter((s) => !s.off && owesNow(s)).length, trial: alive.filter((s) => !s.off && s.trial).length, off: alive.filter((s) => s.off).length };
  const lowCls = lows.some((s) => cs[s.id].left <= 0) ? ' warn' : lows.length ? ' low' : '';
  let b = '<div class="utabs" role="tablist">' + Object.keys(SF).map((k) => '<button role="tab" class="' + (sf === k ? 'on' : '') + (k === 'unpaid' && nOf.unpaid ? ' warn' : k === 'low' ? lowCls : '') + '" data-act="sfF" data-f="' + k + '" aria-selected="' + (sf === k) + '">' + SF[k] + '<i>' + nOf[k] + '</i></button>').join('') + '</div>';
  b += sf === 'on' && !ql ? mkSection() : '';
  b += '<div class="srow"><div class="search">' + I.search + '<input placeholder="Tìm học viên" value="' + esc(UI.sq) + '" data-in="sq"></div>' + (sf === 'low' ? '</div>' : '<select data-sort="1" title="Sắp xếp"><option value="az"' + (UI.sort === 'az' ? ' selected' : '') + '>A–Z</option><option value="new"' + (UI.sort === 'new' ? ' selected' : '') + '>Mới thêm</option><option value="low"' + (UI.sort === 'low' ? ' selected' : '') + '>Sắp hết buổi</option></select></div>');
  if (sf === 'low') b += '<div class="sub lowh">Học viên dạy riêng hết buổi (đỏ) hoặc còn ' + lim + ' buổi trở xuống (cam). Học viên trung tâm tính theo tháng nên không có ở đây.</div>';
  b += '<div class="filt mons"><div class="chips">' + [['all', 'Tất cả môn']].concat(Object.keys(MON).map((k) => [k, MON[k].n])).map(([k, l]) => '<button class="fc' + (UI.mon === k ? ' on' : '') + '" data-act="monF" data-m="' + k + '"' + (k !== 'all' ? ' style="--m:' + MON[k].c + '"' : '') + '>' + l + '</button>').join('') + '</div></div>';
  b += all.map((s) => sf === 'low' ? lowCard(s, cs[s.id], lim) : stuCard(s, cs[s.id], lim)).join('') || '<div class="none">' + (live('students').length ? (sf === 'off' ? 'Chưa có học viên nào ngưng học.' : sf === 'low' ? 'Chưa có ai sắp hết buổi.' : sf === 'trial' ? 'Không có ai đang học thử.' : sf === 'unpaid' ? 'Không có ai chưa đóng học phí.' : 'Không có học viên nào khớp.') : 'Chưa có học viên nào.') + '</div>';
  return b;
}
function viewStu() {
  const right = '<button class="ic" data-act="addMenu" title="Thêm học viên hoặc học thử">' + I.plus + '</button>';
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
    h += '<button class="sday ' + k + (mo && dOf(ds).getMonth() !== m ? ' out' : '') + (ds === t ? ' today' : '') + '" data-act="scday" data-d="' + ds + '" data-id="' + s.id + '">' + dOf(ds).getDate() + '</button>';
  }
  return h + '</div><div class="legend"><span class="present">Có mặt</span>' + '<span class="excused">Có phép</span><span class="' + (centerOf(s) ? 'noshow' : 'absent') + '">Không phép</span>' + '<span class="plan">Có lịch</span></div><div class="sub">Bấm một ngày để điểm danh, dời, hủy buổi hoặc thêm buổi.</div></div>';
}
function packRows(s) {
  const ps = packsOf(s.id).slice().reverse();
  return ps.map((x) => { const p = x.p, paid = isPaid(p), ps0 = packState(s, x), due = packDue(s, x), fee = num(p.fee);
    const feeTxt = !fee ? ' · chưa ghi học phí' : perTxt(p, due !== fee ? '<s>' + money(fee) + '</s> ' + money(due) + (x.short.length ? ' <small class="shrt">(' + x.short.map((u) => lenTxt(+u.a.len) + ' ' + dm(u.d)).join(', ') + ')</small>' : '') : money(fee));
    return '<div class="li pk' + (ps0 === 'owed' ? ' unpaid' : '') + '"><button class="grow" data-act="editPack" data-id="' + p.id + '"><span><b>' + esc(p.n) + ' buổi</b>' + feeTxt + '</span><small>' + (packDate(p) ? 'Từ ' + dmy(packDate(p)) + ' · ' : '') + 'đã học ' + x.used + '/' + x.n + (p.note ? ' · ' + esc(p.note) : '') + '</small></button>' +
      (paid ? '<span class="pst ok">Đã đóng' + (p.paid ? ' ' + dm(p.paid) : '') + '</span>' : (ps0 === 'wait' ? '<span class="pst wait">' + waitTxt(x) + '</span>' : '<span class="pst bad">Chưa đóng</span>') + '<button class="btn sm" data-act="packPaid" data-id="' + p.id + '">Đã thu</button>') + '</div>'; }).join('') || '<div class="sub">Chưa có gói nào. Thêm gói để app đếm số buổi còn lại.</div>';
}
function stuDetail(s) {
  const c = counts(s.id), tl = tally(s.id), lim = +S().lowLeft, m = MON[monOf(s)], ctr = centerOf(s);
  const row = (k, v, cls) => '<div class="kv' + (cls ? ' ' + cls : '') + '"><span>' + k + '</span><b>' + v + '</b></div>';
  let b = '<div class="dhead" style="--m:' + m.c + '"><div class="grow"><div class="big">' + esc(s.name) + '</div><span class="mtag">' + m.n + '</span>' + (ctr ? '<span class="tg ctr">' + esc(ctr.name) + '</span>' : s.trial ? '' : '<span class="tg priv">Dạy riêng</span>') + (s.trial ? '<span class="tg try">Học thử</span>' : '') + (s.off ? ' <span class="tg">ngưng học</span>' : '') + '</div>' + (UI.wide ? '<button class="btn sm" data-act="editStu" data-id="' + s.id + '">' + I.edit + ' Sửa</button>' : '') + '</div>';
  if (phoneOf(s)) b += '<div class="row acts">' + contactBtns(s, 1) + '</div>';
  if (s.trial && !s.off) b += '<div class="card trybox"><b>Học thử ' + (s.trialD ? WDL[dOf(s.trialD).getDay()] + ', ' + dm(s.trialD) : '') + '</b><div class="sub">Buổi học thử miễn phí, không trừ buổi, không tính tiền. Sau buổi học thử:</div><div class="foot fl"><button class="btn pri" data-act="trialYes" data-id="' + s.id + '">Đăng ký học</button><button class="btn" data-act="trialNo" data-id="' + s.id + '">Không học</button></div></div>';
  if (s.off) b += '<div class="banner">Ngưng học từ ' + dmy(s.off) + '. Lịch sử vẫn giữ. <button class="btn sm" data-act="stuBack" data-id="' + s.id + '">Học lại</button></div>';
  if (s.trial) b += '<div class="kvs">' + row('SĐT phụ huynh', esc(s.phone || '–')) + row('Ngày thêm', dmy(s.reg) || '–') + '</div>';
  else if (ctr) b += '<div class="kvs">' + ctrRow(ctr) + (s.off ? '' : row('Tháng ' + (+today().slice(5, 7)), (() => { const mm = ctrMonth(s.id, today().slice(0, 7)); return 'đã dạy ' + mm.done + '/' + mm.plan + ' buổi'; })())) + row('Lịch học', esc(slotText(s)) || '–') + row('Ngày bắt đầu', dmy(s.start) || '–') + row('Có mặt', tl.p, 'p') + row('Có phép', tl.e, 'e') + row('Không phép', tl.n, 'a') + (tl.a ? row('Không phép, không lương', tl.a, 'a') : '') + '</div>';
  else b += '<div class="kvs">' + row('Ngày đăng ký', dmy(s.reg) || '–') + row('Ngày bắt đầu', dmy(s.start) || '–') + row('Lịch học', esc(slotText(s)) || '–') + row('Số buổi đăng ký', c.total) + row('Có mặt', tl.p, 'p') + row('Có phép', tl.e, 'e') + row('Không phép', tl.a, 'a') + row('Tổng còn lại', c.total ? c.left : '–', c.total && c.left <= 0 ? 'rest zero' : c.total && c.left <= lim ? 'rest low' : 'rest') + '</div>';
  b += '<button class="line" data-act="noteLine" data-id="' + s.id + '"><span>Ghi chú</span><em class="one">' + (s.note ? esc(s.note) : '<i class="sub">Thêm ghi chú…</i>') + '</em></button>';
  const cm = cmtsOf(s.id), last = cm[0];
  b += '<div class="line col"><div class="row"><span class="lbl">Nhận xét</span><span class="grow"></span><button class="btn sm" data-act="cmtNew" data-sid="' + s.id + '">' + I.plus + ' Nhận xét</button></div>' + (last ? '<div class="cmt-last' + (last.text.length > 90 || /\n/.test(last.text) ? ' long' : '') + '"><small>' + dmy(last.d) + '</small> ' + mdLite(last.text) + '</div>' : '<div class="sub">Chưa có nhận xét.</div>') + '</div>';
  if (!ctr && !s.trial) b += '<h3>Học phí · ' + (payModeOf(s) === 'pre' ? 'Đóng trước' : 'Đóng sau') + ' <button class="btn sm" data-act="editPack">' + I.plus + ' Gói mới</button></h3><div class="pks">' + packRows(s) + '</div>';
  b += stuCal(s);
  const mks = makeups(s.id); if (mks.length) b += '<h2>Chờ học bù</h2>' + mks.map(mkCard).join('');
  if (cm.length) b += '<h2>Tất cả nhận xét (' + cm.length + ')</h2><div class="cmts">' + cm.map((x) => '<button class="cmt" data-act="cmtEdit" data-id="' + x.id + '"><small>' + WD[dOf(x.d).getDay()] + ' ' + dmy(x.d) + '</small><div>' + mdLite(x.text) + '</div></button>').join('') + '</div>';
  // the rest, folded
  const info = [['SĐT phụ huynh', s.trial ? '' : s.phone], ['Tuổi', s.age], ['Trình độ', s.level], ['Nghề nghiệp', s.job], ['Địa chỉ', s.addr], ['Khu vực', s.area], ['Liên hệ khác', s.contact], ['Hạn học bù', s.makeupDays ? s.makeupDays + ' ngày (riêng)' : S().makeupDays + ' ngày (mặc định)']].filter((x) => x[1]);
  const songs = live('songs').filter((z) => z.sid === s.id).sort((x, y) => (x.status === 'done') - (y.status === 'done') || (y.u - x.u));
  b += '<details class="more"' + (UI.more ? ' open' : '') + '><summary data-act="moreTg">Thêm</summary>' +
    '<div class="row acts">' + (s.maps ? '<a class="btn sm" href="' + esc(s.maps) + '" target="_blank" rel="noopener">' + I.pin + ' Bản đồ</a>' : '') + '<button class="btn sm" data-act="editStu" data-id="' + s.id + '">' + I.edit + ' Sửa thông tin</button></div>' +
    (info.length ? '<div class="kvs">' + info.map((x) => row(x[0], esc(x[1]))).join('') + '</div>' : '') +
    '<h3>Bài đang học</h3><div class="songs">' + songRows(songs) + '<div class="row"><input class="grow" placeholder="Tên bài mới" data-song-new="' + s.id + '"><button class="btn sm" data-act="addSong" data-sid="' + s.id + '">Thêm</button></div></div>' +
    '<h3>Các buổi đã ghi</h3>' + histList(s) + '</details>';
  return '<div class="detail">' + b + '</div>';
}
/* đợt 7: tap Nơi dạy → that center's sheet (same as ⚙ → Nơi dạy) */
function ctrRow(ctr) {
  const ym = today().slice(0, 7), pl = centerPlan(ctr.id, ym), many = live('students').filter((x) => x.loc === ctr.id && !x.off).length > 1;
  return '<button class="kv link" data-act="centerEdit" data-id="' + ctr.id + '" title="Sửa trung tâm"><span>Nơi dạy</span><span class="kvr"><b>' + esc(ctr.name) + '</b><small>' + (ctr.rate ? money(ctr.rate) + '/giờ' : 'chưa ghi lương mỗi giờ') + '</small><small>Tháng ' + (+ym.slice(5)) + ' dự kiến ≈ ' + money(pl.proj || '0') + (many ? ' (cả trung tâm)' : '') + '</small></span>' + I.right + '</button>';
}
function histList(s) {
  const tl = live('att').filter((a) => a.sid === s.id).map((a) => ({ a, o: occByKey(a.id) })).filter((x) => x.o).sort((x, y) => (y.o.d + y.o.t).localeCompare(x.o.d + x.o.t)).slice(0, 60);
  return tl.length ? '<div class="hist">' + tl.map(({ a, o }) => '<button class="hi st-' + (a.cancel ? 'cancel' : a.st || '') + '" data-act="ses" data-k="' + esc(o.k) + '"><b>' + WD[dOf(o.d).getDay()] + ' ' + dmy(o.d) + ' ' + o.t + '</b><span>' + (a.cancel ? 'Hủy buổi' : stName(o, a.st) || 'Chưa điểm danh') + '</span></button>').join('') + '</div>' : '<div class="sub">Chưa có buổi nào được ghi.</div>';
}
function songRows(songs) { return songs.map((z) => '<div class="song"><span class="grow">' + esc(z.name) + '</span><button class="tg ' + (z.status || 'new') + '" data-act="songSt" data-id="' + z.id + '">' + SONG[z.status || 'new'] + '</button><button class="ic sm" data-act="songDel" data-id="' + z.id + '">' + I.x + '</button></div>').join('') || '<div class="sub">Chưa có bài nào.</div>'; }
function mkCard(m) {
  const s = stu(m.sid), o = occByKey(m.a.id);
  return '<div class="card mk' + (m.over ? ' over' : '') + '"><div><b>' + esc(s.name) + '</b> nghỉ có phép ' + (o ? WD[dOf(o.d).getDay()] + ' ' + dmy(o.d) : '') + ' · <span class="' + (m.over ? 'red' : 'yel') + '">' + (m.plan ? 'Đã xếp bù ' + dmy(m.plan) : (m.over ? 'Quá hạn ' : 'Hạn bù ') + dmy(m.due)) + '</span></div><div class="row"><button class="btn sm" data-act="mkPlan" data-sub="1" data-k="' + esc(m.a.id) + '">Xếp buổi bù</button><button class="btn sm" data-act="mkExt" data-k="' + esc(m.a.id) + '">Gia hạn</button><button class="btn sm bad" data-act="mkDed" data-k="' + esc(m.a.id) + '">Trừ buổi</button><button class="btn sm" data-act="mkWaive" data-k="' + esc(m.a.id) + '">Không bù</button></div></div>';
}

/* ---------- Tiền (đợt 5): Chưa thu, tháng này, Thống kê. Each teacher's file holds only their own numbers. ---------- */
const sinceTxt = (ds) => { const n = Math.round((dOf(today()) - dOf(ds)) / 864e5); return n <= 0 ? 'từ hôm nay' : n === 1 ? 'từ hôm qua' : 'từ ' + dm(ds) + ' (' + n + ' ngày)'; };
const privIncome = (ym) => live('packs').filter((p) => isPaid(p) && (p.paid || '').startsWith(ym)).reduce((n, p) => n + (p.got != null && p.got !== '' ? num(p.got) : num(p.fee)), 0);
function monthStats(ym) {
  const occs = monthOccs(ym), end = ym + '-31', beg = ym + '-01';
  const r = { taught: 0, ex: 0, ab: 0, min: 0, active: 0, nw: 0, stop: 0, trials: 0, conv: 0, priv: privIncome(ym), ctr: 0 };
  for (const o of occs) { if (o.x && o.x.trial) continue; const st = stOf(o); if (paidSt(st)) { r.taught++; r.min += +o.dur || 60; } else if (st === 'excused') r.ex++; else if (st === 'absent') r.ab++; }
  for (const s of live('students')) {
    if (s.trialD && s.trialD.startsWith(ym)) { r.trials++; if (s.trialRes === 'yes') r.conv++; }
    if (s.trial || s.trialRes === 'no') continue;
    const st0 = s.start || s.reg || '';
    if (st0 && st0 > end) continue;
    if (!(s.off && s.off < beg)) r.active++;
    if (st0.startsWith(ym)) r.nw++;
    if (s.off && s.off.startsWith(ym)) r.stop++;
  }
  for (const c of live('centers')) r.ctr += centerWork(c.id, ym, occs).amt;
  return r;
}
function viewMoney() {
  const t = today(), ym = t.slice(0, 7), op = owedParents(), oc = owedCenters(), nud = payNudges(), tot = op.reduce((n, x) => n + x.amt, 0) + oc.reduce((n, x) => n + x.w.amt, 0);
  const cs = live('centers'), prev = ymAdd(ym, -1), plan = {}; cs.forEach((c) => (plan[c.id] = centerPlan(c.id, ym)));
  // đợt 8: one big card on top. Dự kiến = học phí đã thu tháng này + học phí chưa thu + lương trung tâm dự kiến (giờ dạy tháng này, trả tháng sau)
  const priv = privIncome(ym), owedP = op.reduce((n, x) => n + x.amt, 0), ctrP = cs.reduce((n, c) => n + plan[c.id].proj, 0), wait = owedP + ctrP;
  let b = '<div class="mbig"><small>Tháng ' + (+ym.slice(5)) + ' · dự kiến cả tháng</small><b>' + money(priv + wait || '0') + '</b><span>Đã thu ' + money(priv || '0') + ' · còn chờ ' + money(wait || '0') + '</span>' +
    (cs.length ? '<span class="bk">Học phí ' + money(priv + owedP || '0') + ' · Lương trung tâm ≈ ' + money(ctrP || '0') + '</span>' : '') + '</div>';
  // Chưa thu: only when something is owed
  if (op.length || oc.length) {
    b += '<div class="mh2"><h2>Chưa thu</h2><span class="sub">' + (op.length + oc.length) + ' khoản' + (tot ? ' · ' + money(tot) : '') + '</span></div>';
    b += op.map((x) => '<button class="mrow" data-act="owedP" data-id="' + x.p.id + '" style="--m:' + MON[monOf(x.s)].c + '"><span class="bar"></span><span class="grow"><b>' + esc(x.s.name) + '</b><small>Gói ' + esc(x.p.n) + ' buổi · ' + (payModeOf(x.s) === 'pre' ? 'đóng trước' : 'học xong gói') + (x.short ? ' · có ' + x.short + ' buổi dạy ngắn' : '') + ' · ' + sinceTxt(x.since) + '</small></span><span class="amt">' + (x.amt ? money(x.amt) : 'chưa ghi số tiền') + '</span></button>').join('');
    b += oc.map((x) => '<button class="mrow ctr' + (x.over ? ' over' : '') + '" data-act="owedC" data-id="' + x.c.id + '" data-m="' + x.ym + '"><span class="bar"></span><span class="grow"><b>' + esc(x.c.name) + '</b><small>Lương ' + ymName(x.ym) + ' · ' + fmtH(x.w.h) + ' · ' + (x.over ? 'quá ngày trả ' + dm(x.due) : 'hôm nay là ngày trả') + '</small></span><span class="amt">' + money(x.w.amt) + '</span></button>').join('');
  }
  // Sắp đến kỳ đóng: one short line per student
  if (nud.length) b += '<div class="mh2"><h2>Sắp đến kỳ đóng</h2><span class="sub">' + nud.length + '</span></div><div class="card nlist">' + nud.map((x) => '<button class="nrow' + (x.near ? ' near' : '') + '" data-act="openStu" data-id="' + x.s.id + '" style="--m:' + MON[monOf(x.s)].c + '" title="' + esc(x.txt) + '"><i class="dot"></i><b>' + esc(x.s.name) + '</b><span>· ' + esc(x.sh) + '</span></button>').join('') + '</div>';
  // Trung tâm: progress bar of hours taught vs scheduled, projected pay, pay day; last month's pay only when there is one
  if (cs.length) {
    b += '<div class="mh2"><h2>Trung tâm</h2></div>' + cs.map((c) => {
      const w = centerWork(c.id, prev), rec = payRec(c.id, prev), x = w.n || rec ? { w, rec, due: payDay(c, prev) } : null, now = plan[c.id];
      const pc = now.ph ? Math.min(100, Math.round(now.dh / now.ph * 100)) : 0;
      return '<div class="card ccard"><div class="ch"><b>' + esc(c.name) + '</b><span class="proj">≈ ' + money(now.proj || '0') + '</span></div>' +
        '<div class="pbar" role="progressbar" aria-valuenow="' + pc + '" aria-valuemin="0" aria-valuemax="100"><i style="width:' + pc + '%"></i></div>' +
        '<small>' + ymName(ym).replace(/^t/, 'T') + ' · đã dạy ' + fmtH(now.dh).replace(' giờ', '') + ' / ' + fmtH(now.ph) + ' · trả ' + dm(payDay(c, ym)) + '</small>' +
        (x ? '<div class="cprev"><small class="grow">Lương ' + ymName(prev) + ': ' + fmtH(x.w.h) + ' × ' + money(c.rate || 0) + ' = ' + money(x.w.amt || '0') + ' · trả ' + dm(x.due) + '</small>' +
          (x.rec ? '<button class="pst ok" data-act="owedC" data-id="' + c.id + '" data-m="' + prev + '">Đã nhận ' + dm(x.rec.rec) + '</button>' : '<button class="btn sm' + (t > x.due ? ' bad' : '') + '" data-act="owedC" data-id="' + c.id + '" data-m="' + prev + '">Đã nhận lương</button>') + '</div>' : '') + '</div>';
    }).join('') + (cs.length > 1 ? '<div class="sub ctot">Lương trung tâm dự kiến ' + ymName(ym) + ' (trả tháng sau): <b>' + money(ctrP || '0') + '</b></div>' : '');
  }
  // Thống kê: folded by default, tap to open; small tiles in 2 columns
  const op2 = !!UI.mst;
  b += '<button class="mh2 fold' + (op2 ? ' open' : '') + '" data-act="mstat" aria-expanded="' + op2 + '"><h2>Thống kê</h2><span class="grow"></span>' + I.down + '</button>';
  if (op2) {
    const m = UI.mm || ym, a = monthStats(m), pv = monthStats(ymAdd(m, -1));
    const dl = (k, money0) => { const d = a[k] - pv[k]; if (!d) return '<i class="dl">=</i>'; return '<i class="dl ' + (d > 0 ? 'up' : 'dn') + '">' + (d > 0 ? '+' : '−') + (money0 ? money(Math.abs(d)) : Math.abs(d)) + '</i>'; };
    const tile = (lbl, val, k, mon, wide) => '<div class="stile' + (wide ? ' w2' : '') + '"><small>' + lbl + '</small><span class="sv"><b>' + val + '</b>' + (k ? dl(k, mon) : '') + '</span></div>';
    b += '<div class="dnav"><button class="ic" data-act="mmove" data-n="-1">' + I.left + '</button><b>' + ymName(m).replace(/^t/, 'T') + '</b><button class="ic" data-act="mmove" data-n="1"' + (m >= ym ? ' disabled' : '') + '>' + I.right + '</button></div>' +
      '<div class="stiles">' + tile('Buổi đã dạy', a.taught, 'taught') + tile('Giờ dạy', fmtH(a.min / 60)) + tile('Vắng có phép', a.ex, 'ex') + tile('Vắng không phép', a.ab, 'ab') + tile('Đang học', a.active, 'active') + tile('Học viên mới', a.nw, 'nw') + tile('Ngưng học', a.stop, 'stop') + tile('Học thử', a.trials + (a.trials ? ' · ' + a.conv + ' đăng ký' : ''), 'conv') +
      tile('Học phí đã thu', money(a.priv || '0'), 'priv', 1, !cs.length) + (cs.length ? tile('Lương trung tâm', money(a.ctr || '0'), 'ctr', 1) : '') + '</div><div class="sub">Số nhỏ: so với ' + ymName(ymAdd(m, -1)) + '. Lương trung tâm tính theo giờ dạy tháng đó.</div>';
  }
  return { title: 'Tiền', body: '<div class="moneyp">' + b + '</div>' };
}
const fmtH = (h) => (Math.round(h * 10) / 10).toString().replace('.', ',') + ' giờ';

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

/* ---------- Nhập lịch (đợt 10): Google Lịch (chỉ đọc) và file .ics (Lịch Apple) ----------
   Repeating weekly events become rows like "Piano Vũ Minh · T5 15:00–16:00". Each row is mapped to an existing student,
   a new student (môn, nơi dạy, ngày bắt đầu) or a Việc riêng, or skipped. The app makes the weekly schedule; Google is
   never changed. Every row done is remembered (collection imp), so "Nhập lại" shows only series it has not seen. */
const CAL_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const IMP = { rows: [], src: '', name: '', single: 0, showSkip: false };
async function calToken(interactive) {
  if (PLAT === 'android') {
    if (!DDCap.GCal) throw new Error('Bản Android này chưa có phần đọc Google Lịch. Cập nhật app rồi thử lại.');
    try { return (await DDCap.GCal.token({ interactive: !!interactive })).token; } catch (e) { const m = String(e && e.message || e); if (/needs-signin/.test(m)) throw new NeedSignin(); throw new Error(/cancel/.test(m) ? 'Bạn chưa cho phép đọc Google Lịch.' : 'Google chưa cho đọc lịch: ' + m); }
  }
  if (PLAT === 'pc') { if (!ddDesk.calToken) throw new Error('Bản PC này chưa có phần đọc Google Lịch. Cập nhật app rồi thử lại.'); return ddDesk.calToken(!!interactive); }
  const c = JSON.parse(localStorage.getItem('dd.ctok') || 'null');
  if (c && c.exp > Date.now() + 60000) return c.t;
  if (!interactive) throw new NeedSignin();
  if (!webClientId()) throw new Error('Chưa có Client ID web (Cài đặt).');
  const st = 'cal-' + uid(); sessionStorage.setItem('dd.state', st);
  const qs = new URLSearchParams({ client_id: webClientId(), redirect_uri: location.origin + location.pathname.replace(/index\.html$/, ''), response_type: 'token', scope: CAL_SCOPE, include_granted_scopes: 'true', state: st });
  if (EMAIL) qs.set('login_hint', EMAIL);
  location.href = 'https://accounts.google.com/o/oauth2/v2/auth?' + qs.toString();
  return new Promise(() => {});
}
async function capi(path) {
  const t = await calToken(true);
  const r = await fetch('https://www.googleapis.com/calendar/v3/' + path, { headers: { Authorization: 'Bearer ' + t } });
  if (r.ok) return r.json();
  const j = await r.json().catch(() => ({})), msg = (j.error && j.error.message) || '';
  if (r.status === 401) { localStorage.removeItem('dd.ctok'); throw new Error('Google cần cho phép đọc lịch lại. Bấm Nhập từ Google Lịch lần nữa.'); }
  if (r.status === 403 && /has not been used|disabled|accessNotConfigured|SERVICE_DISABLED/i.test(msg + JSON.stringify(j))) throw new Error('Dự án Google của app chưa bật "Google Calendar API". Bật một lần ở console.cloud.google.com → APIs & Services → Library → Google Calendar API → Enable, rồi thử lại.');
  throw new Error('Google Lịch báo lỗi ' + r.status + (msg ? ': ' + msg : ''));
}
/* ---- RRULE / iCalendar helpers ---- */
const ICAL_WD = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
function rrule(txt) { const o = {}; String(txt || '').replace(/^RRULE:/i, '').split(';').forEach((kv) => { const [k, v] = kv.split('='); if (k) o[k.toUpperCase()] = v || ''; }); return o; }
function icsDate(v, tzid) { // → Date (local); all-day → null
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(String(v || '').trim()); if (!m || !m[4]) return null;
  if (m[7]) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)));
  if (tzid && tzid !== Intl.DateTimeFormat().resolvedOptions().timeZone) { // another time zone: shift by its offset
    try { const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])); const p = new Intl.DateTimeFormat('en-US', { timeZone: tzid, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d).reduce((o, x) => ((o[x.type] = x.value), o), {}); const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute); return new Date(d.getTime() - (asUtc - d.getTime())); } catch { /* fall back to wall time */ }
  }
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
}
const untilOf = (v) => { const m = /^(\d{4})(\d\d)(\d\d)/.exec(String(v || '')); return m ? m[1] + '-' + m[2] + '-' + m[3] : ''; };
/* one repeating event → a row (or null when it is not a weekly lesson-like series) */
function impRow(key, title, start, end, rr) {
  if (!start) return null;
  const r = rrule(rr), from = ymd(start), dur = Math.max(15, Math.round(((end ? end - start : 3600e3) / 60000)));
  const days = (r.BYDAY ? r.BYDAY.split(',').map((x) => ICAL_WD[x.replace(/^[+-]?\d+/, '').toUpperCase()]).filter((x) => x != null) : [start.getDay()]);
  let until = untilOf(r.UNTIL);
  if (!until && r.COUNT) until = addDays(from, Math.ceil(+r.COUNT / Math.max(1, days.length)) * 7 * (+r.INTERVAL || 1) - 1);
  const weekly = (r.FREQ || '').toUpperCase() === 'WEEKLY' && (+r.INTERVAL || 1) === 1 && !/^[+-]?\d/.test(r.BYDAY || '');
  return { key, title: String(title || '').trim() || '(không tên)', days: [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)), t: pad(start.getHours()) + ':' + pad(start.getMinutes()), dur, from, until, weekly, ended: !!(until && until < today()) };
}
function parseIcs(txt) {
  const lines = String(txt || '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n'), evs = []; let ev = null;
  for (const ln of lines) {
    if (/^BEGIN:VEVENT/i.test(ln)) { ev = {}; continue; }
    if (/^END:VEVENT/i.test(ln)) { if (ev) evs.push(ev); ev = null; continue; }
    if (!ev) continue;
    const i = ln.indexOf(':'); if (i < 0) continue;
    const [name, ...ps] = ln.slice(0, i).split(';'), val = ln.slice(i + 1), prm = {}; ps.forEach((p) => { const [k, v] = p.split('='); prm[(k || '').toUpperCase()] = (v || '').replace(/^"|"$/g, ''); });
    const N = name.toUpperCase();
    if (N === 'SUMMARY') ev.title = val.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1');
    else if (N === 'DTSTART') ev.start = icsDate(val, prm.TZID);
    else if (N === 'DTEND') ev.end = icsDate(val, prm.TZID);
    else if (N === 'DURATION') { const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/.exec(val); if (m) ev.durMin = (+(m[1] || 0)) * 1440 + (+(m[2] || 0)) * 60 + (+(m[3] || 0)); }
    else if (N === 'RRULE') ev.rr = val;
    else if (N === 'UID') ev.uid = val;
    else if (N === 'RECURRENCE-ID') ev.rid = 1;
    else if (N === 'STATUS') ev.status = val.toUpperCase();
  }
  const rows = []; let single = 0;
  for (const e of evs) {
    if (e.rid || e.status === 'CANCELLED' || !e.start) continue;
    if (!e.rr) { single++; continue; }
    const end = e.end || (e.durMin ? new Date(e.start.getTime() + e.durMin * 60000) : null);
    const r = impRow('ics:' + (e.uid || e.title + '|' + e.start.getTime()), e.title, e.start, end, e.rr); if (r) rows.push(r);
  }
  return { rows, single };
}
async function gcalRows(calId) {
  const items = []; let pt = '';
  for (let i = 0; i < 10; i++) { const j = await capi('calendars/' + encodeURIComponent(calId) + '/events?maxResults=2500&singleEvents=false&showDeleted=false' + (pt ? '&pageToken=' + encodeURIComponent(pt) : '')); items.push(...(j.items || [])); pt = j.nextPageToken; if (!pt) break; }
  const rows = []; let single = 0;
  for (const e of items) {
    if (e.status === 'cancelled' || e.recurringEventId || !e.start || !e.start.dateTime) continue;
    const rr = (e.recurrence || []).find((x) => /^RRULE:/i.test(x));
    if (!rr) { single++; continue; }
    const r = impRow('g:' + e.id, e.summary, new Date(e.start.dateTime), e.end && e.end.dateTime ? new Date(e.end.dateTime) : null, rr); if (r) rows.push(r);
  }
  return { rows, single };
}
/* guesses for a new row: the student's name without the instrument word, the môn, a center named in the title */
const fold = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim();
function impGuess(r) {
  const f = fold(r.title);
  const mon = /violin|vi ?cam/.test(f) ? 'violin' : /guitar|ghi ?ta/.test(f) ? 'guitar' : /vocal|thanh nhac|\bhat\b/.test(f) ? 'vocal' : 'piano';
  const name = r.title.replace(/^\s*(piano|violin|guitar|ghi ?ta|thanh nhạc|vocal|đàn|organ|hát|dạy|học)\b[\s:–-]*/i, '').replace(/^\s*(piano|violin|guitar|đàn)\b[\s:–-]*/i, '').trim() || r.title;
  const ctr = live('centers').find((c) => { const k = fold(ctrShort(c)); return k.length >= 2 && f.includes(k); });
  const same = live('students').find((s) => !s.off && (fold(s.name) === fold(name) || fold(s.name) === f));
  return { act: !r.weekly || r.ended ? 'skip' : same ? same.id : 'new', name, mon, loc: ctr ? ctr.id : '', start: today() };
}
function impSheet() {
  const seen = {}; live('imp').forEach((x) => (seen[x.id] = x));
  const rows = IMP.rows.map((r, i) => ({ r, i, done: seen[r.key] })).filter((x) => !x.done || (IMP.showSkip && x.done.act === 'skip'));
  const hidden = IMP.rows.length - rows.length, skipN = IMP.rows.filter((r) => seen[r.key] && seen[r.key].act === 'skip').length;
  const studs = live('students').filter((s) => !s.off).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  const ctrOpts = (cur) => '<option value="">Dạy riêng</option>' + live('centers').sort((a, b) => a.name.localeCompare(b.name, 'vi')).map((c) => '<option value="' + c.id + '"' + (cur === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('');
  let h = hd('Nhập lịch · ' + esc(IMP.name)) + '<div class="sub">Chọn mỗi dòng thành học viên, việc riêng hoặc bỏ qua. ' + (IMP.src === 'g' ? 'Google Lịch không bị đổi gì.' : '') + '</div>';
  if (hidden) h += '<div class="sub">' + hidden + ' dòng đã nhập trước đây nên không hiện lại.' + (skipN ? ' <button class="tg link" data-act="impSkipTg">' + (IMP.showSkip ? 'Ẩn dòng đã bỏ qua' : 'Hiện ' + skipN + ' dòng đã bỏ qua') + '</button>' : '') + '</div>';
  if (IMP.single) h += '<div class="sub">' + IMP.single + ' sự kiện một lần (không lặp lại) không nhập.</div>';
  h += rows.map(({ r, i }) => {
    const g = r.g || (r.g = impGuess(r));
    const info = r.days.map((w) => WD[w]).join(' · ') + ' ' + r.t + '–' + hmOf(hmMin(r.t) + r.dur) + (r.from ? ' · từ ' + dmy(r.from) : '') + (r.ended ? ' · đã kết thúc ' + dmy(r.until) : r.until ? ' · đến ' + dmy(r.until) : '') + (!r.weekly ? ' · không lặp hằng tuần' : '');
    return '<div class="imr' + (g.act === 'skip' ? ' off' : '') + '" data-i="' + i + '"><div class="ih"><b>' + esc(r.title) + '</b><small>' + esc(info) + '</small></div>' +
      '<select data-imp="act" data-i="' + i + '"><option value="skip"' + (g.act === 'skip' ? ' selected' : '') + '>Bỏ qua</option><option value="new"' + (g.act === 'new' ? ' selected' : '') + '>Học viên mới</option><option value="priv"' + (g.act === 'priv' ? ' selected' : '') + '>Việc riêng</option>' +
      (studs.length ? '<optgroup label="Thêm vào học viên có sẵn">' + studs.map((s) => '<option value="' + s.id + '"' + (g.act === s.id ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') + '</optgroup>' : '') + '</select>' +
      '<div class="imnew' + (g.act === 'skip' ? ' hide' : '') + '">' +
      (g.act === 'new' ? '<div class="w2"><label>Tên học viên</label><input data-imp="name" data-i="' + i + '" value="' + esc(g.name) + '"></div><div><label>Môn</label><select data-imp="mon" data-i="' + i + '">' + Object.keys(MON).map((k) => '<option value="' + k + '"' + (g.mon === k ? ' selected' : '') + '>' + MON[k].n + '</option>').join('') + '</select></div><div><label>Nơi dạy</label><select data-imp="loc" data-i="' + i + '">' + ctrOpts(g.loc) + '</select></div>' : '') +
      '<div' + (g.act === 'new' ? '' : ' class="w2"') + '><label>' + (g.act === 'priv' ? 'Hiện trên lịch từ ngày' : 'Lịch này bắt đầu từ ngày') + '</label><input type="date" data-imp="start" data-i="' + i + '" value="' + esc(g.start) + '"></div>' +
      '</div></div>';
  }).join('') || '<div class="none">Không có dòng nào mới để nhập.</div>';
  const n = rows.filter(({ r }) => r.g.act !== 'skip').length;
  h += '<div class="imfoot"><button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="impSave"' + (rows.length ? '' : ' disabled') + '>' + (n ? 'Nhập ' + n + ' dòng' : 'Lưu (bỏ qua hết)') + '</button></div>';
  openSheet(h, null, 'full imp');
}
function impSave() {
  const seen = {}; live('imp').forEach((x) => (seen[x.id] = 1));
  const made = {}, out = { stu: 0, add: 0, pv: 0, skip: 0 };
  for (const r of IMP.rows) {
    const g = r.g; if (!g || (seen[r.key] && !(IMP.showSkip && get('imp', r.key) && get('imp', r.key).act === 'skip'))) continue;
    const start = g.start || today(), slots = r.days.map((w) => ({ wd: w, t: r.t, dur: r.dur }));
    let rec = { id: r.key, act: g.act === 'new' || g.act === 'priv' || g.act === 'skip' ? g.act : 'stu', at: today(), title: r.title };
    if (g.act === 'skip') out.skip++;
    else if (g.act === 'priv') {
      rec.pids = r.days.map((w) => { let d = start; while (dOf(d).getDay() !== w) d = addDays(d, 1); return pvPut('', { title: r.title, d, t: r.t, dur: r.dur, rep: 'w', until: r.until || '' }).id; });
      out.pv++;
    } else if (g.act === 'new') {
      const nm = (g.name || r.title).trim(), k = fold(nm);
      if (made[k]) { const s = stu(made[k]); put('students', Object.assign({}, s, { slots: mergeSlots(s.slots, slots, '') })); rec.sid = s.id; }
      else { const s = { id: uid(), c: Date.now(), name: nm, mon: g.mon || 'piano', loc: g.loc || '', payMode: S().payMode || 'pre', reg: today(), start, slots }; put('students', s); made[k] = s.id; rec.sid = s.id; out.stu++; }
    } else {
      const s = stu(g.act); if (!s) continue;
      put('students', Object.assign({}, s, { slots: mergeSlots(s.slots, slots, start > (s.start || '') ? start : '') })); rec.sid = s.id; out.add++;
    }
    put('imp', rec);
  }
  if (out.stu) ensureCodes();
  closeSheet(false);
  toast([out.stu && out.stu + ' học viên mới', out.add && out.add + ' lịch thêm vào học viên có sẵn', out.pv && out.pv + ' việc riêng', out.skip && out.skip + ' dòng bỏ qua'].filter(Boolean).join(' · ') || 'Không nhập gì');
}
/* add weekly times to a student; a time added later starts on its own day (slot.from), the old weeks stay as they were */
function mergeSlots(old, add, from) {
  const out = (old || []).map((z) => Object.assign({}, z));
  for (const z of add) if (!out.some((x) => +x.wd === +z.wd && x.t === z.t)) out.push(Object.assign({}, z, from ? { from } : {}));
  return out;
}

/* ---------- Cài đặt ---------- */
function viewSettings() {
  const s = S(), st = sst();
  let b = '<div class="card"><b>Trang mở đầu</b><select data-start="1">' + Object.entries(START).map(([k, l]) => '<option value="' + k + '"' + (startKey() === k ? ' selected' : '') + '>' + l + '</option>').join('') + '</select><div class="sub">Trang hiện ra mỗi lần mở app trên máy này.</div></div>';
  b += profCards();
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
  b += '<div class="card"><b>Học bù và nhắc đóng tiền</b><label>Hạn học bù mặc định (ngày sau buổi nghỉ có phép)</label><input type="number" min="1" max="120" value="' + esc(s.makeupDays) + '" data-set="makeupDays"><div class="sub">Hạn chỉ để nhắc, app không tự trừ buổi.</div><label>Báo sắp hết buổi khi còn (buổi)</label><input type="number" min="0" max="20" value="' + esc(s.lowLeft) + '" data-set="lowLeft"><div class="sub">Học viên còn từ số buổi này trở xuống có nhãn cam, và hiện ở Tiền → Sắp đến kỳ đóng.</div></div>';
  b += '<div class="card"><b>Học phí</b><label>Cách đóng mặc định cho học viên mới</label><select data-set="payMode"><option value="pre"' + (s.payMode !== 'post' ? ' selected' : '') + '>Đóng trước (đóng khi bắt đầu gói)</option><option value="post"' + (s.payMode === 'post' ? ' selected' : '') + '>Đóng sau (học xong gói rồi đóng)</option></select><div class="sub">Mỗi học viên vẫn đổi riêng được trong Sửa học viên.</div></div>';
  b += '<div class="card"><b>Nhập lịch dạy</b><div class="sub">Chuyển các lịch lặp hằng tuần sang app: mỗi dòng chọn thành học viên, việc riêng hoặc bỏ qua. Lịch gốc không bị đổi gì. Nhập lại lần sau chỉ hiện các lịch mới.</div><div class="foot fl"><button class="btn sm" data-act="impG">Nhập từ Google Lịch</button><button class="btn sm" data-act="impIcs">Nhập file .ics (Lịch Apple)</button></div><input type="file" id="icsIn" accept=".ics,text/calendar" class="hide"></div>';
  b += '<div class="card"><b>Nơi dạy (trung tâm)</b><div class="sub">Học viên ở trung tâm không có gói buổi và học phí; trung tâm trả lương theo giờ dạy của cả tháng trước, vào một ngày cố định.</div>' + live('centers').sort((a, c) => a.name.localeCompare(c.name, 'vi')).map((c) => '<button class="li" data-act="centerEdit" data-id="' + c.id + '"><b>' + esc(c.name) + '</b><small>' + (c.rate ? money(c.rate) + '/giờ' : 'chưa ghi lương mỗi giờ') + ' · trả ngày ' + (c.payday || 10) + ' hằng tháng · ' + live('students').filter((x) => x.loc === c.id && !x.off).length + ' học viên</small></button>').join('') + '<div class="foot fl"><button class="btn sm" data-act="centerEdit">' + I.plus + ' Thêm trung tâm</button></div></div>';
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
/* đợt 10: sheets opened from another sheet (Nhận xét from a lesson, Dời buổi, Xin nghỉ…) are "children":
   their top-left button is < and closing them (<, Hủy, Lưu, Android back) goes back to the sheet under them.
   SHS keeps the sheets underneath: a sheet that shows data comes back redrawn (cur), a form comes back as it was. */
const SHS = [];
function openSheet(html, onClose, cls, cur) {
  const sh = $('#sheet'), open = sheetOpen();
  if (openSheet.subNext && open && sh.firstChild && !sh.classList.contains('qadd')) SHS.push({ node: sh.firstChild, cls: sh.className, onClose: openSheet.onClose, cur: openSheet.cur, y: sh.firstChild.scrollTop });
  else if (!open && !openSheet.keep) SHS.length = 0;
  openSheet.subNext = false;
  if (cls !== 'qadd') qaGone();
  sh.className = 'sheet' + (cls ? ' ' + cls : ''); sh.innerHTML = '<div class="in">' + html + '</div>';
  openSheet.onClose = onClose || null; openSheet.cur = cur || null;
  if (SHS.length) { const x = sh.querySelector('.hd [data-act="close"]'); if (x && x.parentNode.firstChild !== x) { x.innerHTML = I.back; x.title = 'Quay lại'; x.classList.add('bk'); x.parentNode.insertBefore(x, x.parentNode.firstChild); } }
  const f = sh.querySelector('[autofocus]'); if (f) setTimeout(() => f.focus(), 50);
}
const sub = (fn) => { openSheet.subNext = true; try { fn(); } finally { openSheet.subNext = false; } };
function closeSheet(save = true) {
  const f = openSheet.onClose; openSheet.onClose = null; openSheet.cur = null; UI.adT = ''; UI.adM = 0;
  if (save && f) f();
  const sh = $('#sheet'); sh.className = 'sheet hide'; sh.innerHTML = ''; qaGone();
  rerender();
  while (SHS.length) { // back to the sheet underneath
    const p = SHS.pop();
    if (p.cur) { openSheet.keep = 1; try { p.cur(); } finally { openSheet.keep = 0; } if (sheetOpen()) { if (sh.firstChild) sh.firstChild.scrollTop = p.y; return; } }
    else { sh.className = p.cls; sh.innerHTML = ''; sh.appendChild(p.node); p.node.scrollTop = p.y; openSheet.onClose = p.onClose; openSheet.cur = null; return; }
  }
}
function closeSheetQuiet() { const f = openSheet.onClose; openSheet.onClose = null; openSheet.cur = null; SHS.length = 0; UI.adT = ''; UI.adM = 0; if (f) f(); $('#sheet').className = 'sheet hide'; $('#sheet').innerHTML = ''; qaGone(); }
const sheetOpen = () => !$('#sheet').classList.contains('hide');
const hd = (t) => '<div class="hd"><h3>' + t + '</h3><button class="ic" data-act="close" title="Đóng">' + I.x + '</button></div>';
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const micBtn = (id) => (SR ? '<button class="ic mic" data-act="mic" data-for="' + id + '" title="Nói để ghi">' + I.mic + '</button>' : '');
// in-app text box (Electron has no window.prompt)
function askText(title, val, ph, done, up) {
  askText.done = done; askText.up = up || 1; if (sheetOpen()) openSheet.subNext = true;
  openSheet(hd(esc(title)) + '<input id="askIn" value="' + esc(val || '') + '" placeholder="' + esc(ph || '') + '" autofocus><div class="foot"><button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="askOk">Lưu</button></div>');
  setTimeout(() => { const i = $('#askIn'); if (i) { i.focus(); i.select(); } }, 60);
}
function askYes(html, yesLabel, done, bad, up) { askYes.done = done; askYes.up = up || 1; if (sheetOpen()) openSheet.subNext = true; openSheet('<div class="ask">' + html + '</div><div class="foot"><button class="btn" data-act="close">Hủy</button><button class="btn ' + (bad ? 'danger' : 'pri') + '" data-act="askYesOk">' + yesLabel + '</button></div>', null, 'small'); }

/* little drop-down under a button */
function openPop(el, html) { closePop(); const p = document.createElement('div'); p.id = 'pop'; p.className = 'pop'; p.innerHTML = html; document.body.appendChild(p); const r = el.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight; let top = r.bottom + 4; if (top + h > innerHeight - 8) top = r.top - h - 4; p.style.top = top + 'px'; p.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + 'px'; openPop.at = Date.now(); }
function closePop() { const p = $('#pop'); if (p) p.remove(); }

/* free slots for a make-up: the days after the absence (about a week, up to the deadline when it is later),
   at the student's usual times and the teacher's usual teaching times, where nothing else is on the calendar */
function freeSlots(sid, fromD, dur, due, max = 6) {
  const s = stu(sid), t0 = today(), times = new Set();
  (s && s.slots || []).forEach((z) => times.add(z.t));
  live('students').filter((x) => !x.off).forEach((x) => (x.slots || []).forEach((z) => times.add(z.t)));
  if (!times.size) ['08:00', '17:00', '18:00', '19:00'].forEach((x) => times.add(x));
  const mins = (hm0) => { const [h, m] = hm0.split(':').map(Number); return h * 60 + m; };
  const tl = [...times].sort((a, b) => ((s && (s.slots || []).some((z) => z.t === b)) - (s && (s.slots || []).some((z) => z.t === a))) || a.localeCompare(b));
  const out = [], start = fromD >= t0 ? addDays(fromD, 1) : addDays(t0, 1), end = due && due > addDays(start, 6) ? due : addDays(start, 6);
  for (let ds = start; ds <= end && out.length < max * 3; ds = addDays(ds, 1)) {
    const os = occsOn(ds).filter((o) => stOf(o) !== 'cancel');
    if (os.some((o) => o.sid === sid)) continue; // already has a lesson that day
    for (const tm of tl) {
      const a = mins(tm), b = a + dur;
      if (a < 7 * 60 || b > 21 * 60 + 30) continue;
      if (ds === t0 && tm <= nowHM()) continue;
      if (os.concat(privOn(ds)).some((o) => { const x = mins(o.t); return x < b && a < x + (+o.dur || 60); })) continue;
      out.push({ d: ds, t: tm }); break; // one suggestion per day keeps the list short
    }
  }
  return out.slice(0, max);
}
function excusedSheet(k) {
  if (sheetOpen()) openSheet.subNext = true;
  const o = occByKey(k), s = stu(o.sid), due = addDays(o.d, mkDays(o.sid)), sl = freeSlots(o.sid, o.d, o.dur, due);
  openSheet('<div class="ask"><h3>Nghỉ có phép</h3><p><b>' + esc(s.name) + '</b> · ' + fullDate(o.d) + ' · ' + o.t + '</p><p class="sub">Không trừ buổi. Buổi này chờ học bù, hạn ' + dmy(due) + '.</p>' +
    '<label>Xếp bù luôn (giờ còn trống)</label>' + (sl.length ? '<div class="slots2">' + sl.map((x) => '<button class="btn sm" data-act="exSave" data-k="' + esc(k) + '" data-d="' + x.d + '" data-t="' + x.t + '" data-m="' + o.dur + '">' + WD[dOf(x.d).getDay()] + ' ' + dm(x.d) + ' · ' + x.t + (x.d > due ? ' <small>(sau hạn)</small>' : '') + '</button>').join('') + '</div>' : '<div class="sub">Tuần tới không thấy giờ trống trùng giờ dạy quen.</div>') +
    '<button class="btn ghost wide" data-act="exPick" data-k="' + esc(k) + '">Chọn ngày giờ khác…</button></div><div class="foot"><button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="exSave" data-k="' + esc(k) + '">Lưu, để sau</button></div>', null, 'small');
}
function sesSheet(k) {
  const o = occByKey(k); if (!o) return;
  const s = stu(o.sid), st = stOf(o), c = counts(o.sid), a = o.a || {};
  let h = hd(esc(s.name));
  h += '<div class="sub">' + fullDate(o.d) + ' · ' + o.t + '–' + hmOf(hmMin(o.t) + o.dur) + ' (' + lenTxt(o.dur) + ')' + (s.area ? ' · ' + esc(s.area) : '') + '</div>' + (o.moved && o.od ? '<div class="banner mv">' + (a.kept ? 'Giữ ngày giờ cũ khi đổi lịch. Theo lịch mới: ' : 'Dời từ ') + WDL[dOf(o.od).getDay()] + ', ' + dm(o.od) + ' · ' + o.ot + ' <button class="btn sm" data-act="unmove" data-k="' + esc(k) + '">' + (a.kept ? 'Đưa sang giờ mới' : 'Đưa về ngày cũ') + '</button></div>' : '');
  h += '<div class="row chipsrow">' + (o.x && o.x.trial ? '<span class="tg try">Học thử · miễn phí, không trừ buổi</span>' : centerOf(s) ? '<span class="tg ctr">' + esc(centerOf(s).name) + '</span><span class="tg">' + esc(ctrMonthTxt(s.id, o.d.slice(0, 7))) + '</span>' : '<span class="tg">Còn ' + c.left + '/' + c.total + ' buổi</span>') + (o.x && o.x.mkOf ? '<span class="tg yel">Buổi học bù</span>' : '') + (s.maps ? '<a class="tg" href="' + esc(s.maps) + '" target="_blank" rel="noopener">Bản đồ</a>' : '') + '<button class="tg link" data-act="openStu" data-id="' + s.id + '">Trang học viên ›</button></div>';
  const ctr = centerOf(s) && !(o.x && o.x.trial), opts = ctr ? ['present', 'noshow', 'excused'].concat(st === 'absent' ? ['absent'] : []) : ['present', 'absent', 'excused'];
  h += '<div class="att3' + (opts.length > 3 ? ' n4' : '') + '">' + opts.map((x) => '<button class="' + x + (st === x ? ' on' : '') + '" data-act="att" data-k="' + esc(k) + '" data-st="' + x + '">' + (ctr ? CST[x] : ST[x]) + '</button>').join('') + '</div>';
  if (ctr) h += '<div class="sub att3h">' + (st === 'absent' ? 'Buổi cũ, ghi không tính lương. Bấm Nghỉ không phép nếu buổi này có lương.' : 'Không phép: vẫn tính lương, học viên mất buổi. Có phép: chưa tính lương, chờ học bù.') + '</div>';
  if (st === 'excused' && a.mk) h += '<div class="banner">Chờ học bù, hạn ' + dmy(a.mk.due) + (a.mk.ded ? ' · đã trừ buổi' : '') + '</div>';
  // đợt 10: this one lesson shorter / longer than the schedule (rare: out of the way, one small row)
  if (!(o.x && o.x.trial) && st !== 'cancel') {
    const lens = [...new Set([30, 45, 60, 90, o.full])].sort((x, y) => x - y), post = !centerOf(s) && payModeOf(s) === 'post';
    h += '<div class="lenrow"><span class="sub">Thời lượng buổi này</span><span class="chips">' + lens.map((m) => '<button class="fc sm' + (o.dur === m ? ' on' : '') + '" data-act="sesLen" data-k="' + esc(k) + '" data-m="' + m + '">' + lenTxt(m) + '</button>').join('') + '</span></div>';
    if (o.dur !== o.full) {
      const x = !centerOf(s) && packsOf(s.id).find((y) => y.short.some((u) => u.a.id === k)), per = x && x.n ? num(x.p.fee) / x.n : 0, cut = per && o.dur < o.full ? Math.round(per * (1 - o.dur / o.full) / 1000) * 1000 : 0;
      h += '<div class="sub lennote">Lịch vẫn ' + lenTxt(o.full) + ', chỉ buổi này ' + lenTxt(o.dur) + '. ' + (centerOf(s) ? 'Lương tính ' + fmtH(o.dur / 60) + '.' : 'Vẫn trừ 1 buổi' + (post && cut ? '; học phí gói này bớt ' + money(cut) + '.' : post && o.dur < o.full ? '; học phí bớt khi điểm danh buổi này.' : '.')) + '</div>';
    }
  }
  if (st === 'cancel') h += '<div class="banner">Buổi này đã hủy (không trừ buổi). <button class="btn sm" data-act="uncancel" data-k="' + esc(k) + '">Bỏ hủy</button></div>';
  const cm = cmtsOf(s.id).filter((x) => x.d === o.d);
  h += '<label>Nhận xét buổi này</label>' + (cm.map((x) => '<button class="cmt" data-act="cmtEdit" data-sub="1" data-id="' + x.id + '"><div>' + mdLite(x.text) + '</div></button>').join('') || '') + '<button class="btn sm" data-act="cmtNew" data-sub="1" data-sid="' + s.id + '" data-d="' + o.d + '">' + I.plus + ' Nhận xét</button>';
  h += '<div class="foot"><button class="btn sm" data-act="moveSes" data-sub="1" data-k="' + esc(k) + '">Dời buổi</button>' + (st !== 'cancel' ? '<button class="btn sm" data-act="cancelSes" data-k="' + esc(k) + '">Hủy buổi</button>' : '') + (o.x ? '<button class="btn sm bad" data-act="delExtra" data-id="' + o.x.id + '">Xoá buổi lẻ</button>' : '') + '<button class="btn pri" data-act="close">Xong</button></div>';
  openSheet(h, null, '', () => sesSheet(k));
}
/* đợt 6: a day in a student's own calendar. One lesson → the same sheet as Lịch; none → add a buổi lẻ / học bù that day. */
function stuDaySheet(sid, ds) {
  const s = stu(sid); if (!s) return;
  const os = occsOn(ds).filter((o) => o.sid === sid);
  const away = live('att').filter((a) => a.sid === sid && a.moveTo && a.id.split('|')[1] === ds).map((a) => occByKey(a.id)).filter(Boolean);
  const xaway = live('extra').filter((x) => x.sid === sid && x.od === ds && x.d !== ds).map((x) => occByKey('x:' + x.id)).filter(Boolean);
  const gone = away.concat(xaway);
  if (os.length === 1 && !gone.length) return sesSheet(os[0].k);
  if (!os.length && !gone.length) return addDaySheet(ds, sid);
  const stx = stTxt;
  let h = hd(esc(s.name) + ' · ' + fullDate(ds));
  h += os.map((o) => '<button class="li dayses st-' + stOf(o) + '" data-act="ses" data-sub="1" data-k="' + esc(o.k) + '"><b>' + o.t + '</b><span class="grow">' + (o.x && o.x.mkOf ? 'Học bù · ' : o.x && o.x.trial ? 'Học thử · ' : o.x ? 'Buổi lẻ · ' : '') + stx(o) + '</span>' + I.right + '</button>').join('');
  h += gone.map((o) => '<button class="li dayses" data-act="ses" data-sub="1" data-k="' + esc(o.k) + '"><b>' + o.ot + '</b><span class="grow">Đã dời sang ' + WD[dOf(o.d).getDay()] + ' ' + dm(o.d) + ' ' + o.t + '</span>' + I.right + '</button>').join('');
  h += '<div class="foot"><button class="btn" data-act="adMode" data-sub="1" data-d="' + ds + '" data-id="' + sid + '" data-m="x">' + I.plus + ' Buổi lẻ</button><button class="btn" data-act="adMode" data-sub="1" data-d="' + ds + '" data-id="' + sid + '" data-m="mk">' + I.plus + ' Học bù</button><button class="btn pri" data-act="close">Xong</button></div>';
  openSheet(h, null, 'small', () => stuDaySheet(sid, ds));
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
    openSheet(hd('Thêm vào ' + fullDate(d) + (UI.adT ? ' · ' + UI.adT : '')) + '<div class="row two"><button class="btn ghost grow try" data-act="trialNew" data-d="' + d + '">' + I.plus + ' Học thử</button><button class="btn ghost grow pvb" data-act="pvNew" data-d="' + d + '">' + I.plus + ' Việc riêng</button></div><div class="search">' + I.search + '<input id="adQ" placeholder="Tìm học viên" autofocus></div><div class="pick" id="adL">' + studs.map((s) => '<button class="sc" style="--m:' + MON[monOf(s)].c + '" data-act="adStu" data-d="' + d + '" data-id="' + s.id + '" data-n="' + esc(s.name.toLowerCase()) + '"><span class="bar"></span><span class="grow"><span class="nm">' + esc(s.name) + '</span><span class="nums">' + esc(slotText(s) || MON[monOf(s)].n) + '</span></span></button>').join('') + '</div>');
    const q0 = $('#adQ'); if (q0) q0.oninput = () => { const v = q0.value.toLowerCase(); document.querySelectorAll('#adL [data-n]').forEach((b) => b.classList.toggle('hide', !b.dataset.n.includes(v))); };
    return;
  }
  const s = stu(sid), mks = makeups(sid).filter((m) => !m.plan);
  const movable = []; for (let i = -14; i <= 21; i++) { const ds = addDays(d, i); if (ds === d) continue; for (const o of occsOn(ds)) if (o.sid === sid && !o.x && !stOf(o)) movable.push(o); }
  const time = '<div class="row"><div class="grow"><label>Giờ</label><input type="time" id="adT" value="' + (UI.adT || usualTime(sid) || '17:00') + '"></div><div class="w90"><label>Phút</label><input type="number" id="adM" value="' + (UI.adM || (s.slots && s.slots[0] && s.slots[0].dur) || 60) + '"></div></div>';
  const back = (txt) => '<div class="foot"><button class="btn" data-act="adStu" data-d="' + d + '" data-id="' + sid + '">' + txt + '</button></div>';
  let h = hd(esc(s.name) + ' · ' + fullDate(d));
  if (!mode) { // step 1: only the choice
    h += '<div class="sub">Thêm buổi gì cho ngày này?</div><div class="choose2">' +
      '<button class="ch2" data-act="adMode" data-d="' + d + '" data-id="' + sid + '" data-m="x"><b>Buổi lẻ</b><span class="sub">' + (centerOf(s) ? 'Dạy thêm một buổi, có mặt thì tính giờ lương' : 'Học thêm một buổi, trừ 1 buổi khi điểm danh') + '</span></button>' +
      '<button class="ch2' + (mks.length ? '' : ' dim') + '"' + (mks.length ? '' : ' disabled') + ' data-act="adMode" data-d="' + d + '" data-id="' + sid + '" data-m="mk"><b>Học bù' + (mks.length ? '<i class="obub">' + mks.length + '</i>' : '') + '</b><span class="sub">' + (mks.length ? mks.length + ' buổi đang chờ bù' : 'Không có buổi nào chờ bù') + '</span></button></div>' +
      (movable.length ? '<button class="btn ghost wide" data-act="adMode" data-d="' + d + '" data-id="' + sid + '" data-m="mv">Dời một buổi trong lịch sang ngày này</button>' : '') +
      '<div class="foot"><button class="btn" data-act="addDay" data-keep="1" data-d="' + d + '">Chọn học viên khác</button></div>';
  } else if (mode === 'x') {
    h += '<div class="steplb">Buổi lẻ</div>' + time + '<div class="foot"><button class="btn" data-act="adStu" data-d="' + d + '" data-id="' + sid + '">Quay lại</button><button class="btn pri" data-act="adExtra" data-d="' + d + '" data-id="' + sid + '">Thêm buổi lẻ</button></div>';
  } else if (mode === 'mk') {
    h += '<div class="steplb">Học bù</div>' + (mks.length ? time + '<label>Bù cho buổi nào?</label><div class="menu">' + mks.map((m) => { const o = occByKey(m.a.id); return '<button class="btn" data-act="adMk" data-d="' + d + '" data-id="' + sid + '" data-k="' + esc(m.a.id) + '">Buổi ' + (o ? WD[dOf(o.d).getDay()] + ' ' + dm(o.d) : '') + ' · hạn ' + dm(m.due) + '</button>'; }).join('') + '</div>' : '<div class="none">Không có buổi nghỉ có phép nào đang chờ học bù.</div>') + back('Quay lại');
  } else {
    h += '<div class="steplb">Dời buổi sang ngày này</div><label>Giờ ở ngày mới</label><input type="time" id="adT" value="' + (UI.adT || usualTime(sid) || '17:00') + '"><input type="hidden" id="adM" value=""><label>Chọn buổi muốn dời</label><div class="menu">' + movable.map((o) => '<button class="btn" data-act="adMove" data-d="' + d + '" data-k="' + esc(o.k) + '">' + WD[dOf(o.d).getDay()] + ' ' + dm(o.d) + ' · ' + o.t + '</button>').join('') + '</div>' + back('Quay lại');
  }
  openSheet(h);
}
/* mode 'reg' = Đăng ký học after a trial: schedule, start date, first package */
function editStuSheet(id, mode, pre) {
  const s = id ? stu(id) : Object.assign({ slots: [], start: today(), reg: today(), mon: 'piano' }, pre || {});
  const qa = mode === 'qa';
  const reg = mode === 'reg', fresh = !id || reg;
  const f = (k, label, type = 'text', ph = '') => '<label>' + label + '</label><input id="s_' + k + '" type="' + type + '" value="' + esc(k === 'start' && reg ? today() : s[k] || '') + '" placeholder="' + esc(ph) + '">';
  const mon = monOf(s), slots = s.slots || [];
  editStuSheet.loc = s.loc && get('centers', s.loc) ? s.loc : ''; editStuSheet.pm = s.payMode || S().payMode || 'pre'; editStuSheet.mon = mon;
  let h = hd(reg ? 'Đăng ký học · ' + esc(s.name) : id ? 'Sửa học viên' : 'Thêm học viên') + '<label>Tên *</label><input id="s_name" value="' + esc(s.name || '') + '" placeholder="Tên học viên"' + (id ? '' : ' autofocus') + '>';
  h += '<label>Môn</label><div class="chips" id="monC">' + Object.keys(MON).map((k) => '<button class="fc' + (k === mon ? ' on' : '') + '" style="--m:' + MON[k].c + '" data-act="monPick" data-m="' + k + '">' + MON[k].n + '</button>').join('') + '</div>';
  h += '<label>Nơi dạy</label><div class="chips" id="locC">' + locChips(editStuSheet.loc) + '</div>';
  h += '<label>Lịch học (bấm thứ, rồi chọn giờ)</label><div class="wdays" id="wdC">' + [1, 2, 3, 4, 5, 6, 0].map((w) => '<button class="wd' + (slots.some((z) => +z.wd === w) ? ' on' : '') + '" data-act="wdTg" data-w="' + w + '">' + WD[w] + '</button>').join('') + '</div><div id="slots">' + slots.slice().sort((a, b) => ((+a.wd + 6) % 7) - ((+b.wd + 6) % 7)).map(slotRow).join('') + '</div>' + (() => { const o = (s.slotsOld || []).filter((z) => z.until >= today() && slotOn(z, today())); const n = slots.filter((z) => z.from && z.from > today()); return (n.length ? '<div class="sub" id="slN">' + n.map((z) => WD[+z.wd] + ' ' + z.t + ' bắt đầu từ ' + dm(z.from)).concat(o.map((z) => 'tới ' + dm(z.until) + ' vẫn học ' + WD[+z.wd] + ' ' + z.t)).join('; ') + '.</div>' : o.length ? '<div class="sub" id="slN">' + o.map((z) => WD[+z.wd] + ' ' + z.t + ' học tới hết ' + dm(z.until)).join('; ') + '.</div>' : ''); })();
  h += '<div class="row"><div class="grow">' + f('reg', 'Ngày đăng ký', 'date') + '</div><div class="grow">' + f('start', 'Ngày bắt đầu', 'date') + '</div></div>';
  h += f('phone', 'SĐT phụ huynh (để Gọi / Zalo)', 'tel', '0901 234 567');
  // học phí: only for Dạy riêng
  h += '<div id="feeBox"' + (editStuSheet.loc ? ' class="hide"' : '') + '><label>Đóng tiền</label><div class="chips" id="pmC">' + pmChips(editStuSheet.pm) + '</div><div class="sub" id="pmHint">' + pmHint(editStuSheet.pm) + '</div>';
  if (fresh) h += '<div class="row"><div class="grow"><label>Gói đầu tiên: số buổi</label><input id="s_pn" type="number" min="0" value="8" data-tot="s"></div><div class="grow"><label>Học phí mỗi buổi</label><input id="s_pf" inputmode="numeric" data-money="1" data-tot="s" placeholder="200.000"></div></div><div class="sub" id="s_tot">' + totTxt(8, 0) + '</div><label class="chk"><input type="checkbox" id="s_pp"' + (editStuSheet.pm === 'pre' ? ' checked' : '') + '> Đã đóng tiền gói này</label>';
  h += '</div>';
  const extra = ['age', 'level', 'job', 'contact', 'addr', 'area', 'maps', 'note', 'makeupDays'].some((k) => s[k]);
  h += '<details class="more"' + (extra ? ' open' : '') + '><summary>Thêm thông tin</summary><div class="row"><div class="grow">' + f('age', 'Tuổi', 'number') + '</div><div class="grow">' + f('level', 'Trình độ', 'text', 'Mới học, Cấp 2…') + '</div></div>' + f('job', 'Nghề nghiệp') + f('contact', 'Liên hệ khác') + f('addr', 'Địa chỉ nhà') + f('area', 'Khu vực ngắn (hiện trên lịch)', 'text', 'Q12, Gò Vấp…') + f('maps', 'Link Google Maps', 'url', 'https://maps.app.goo.gl/…') + f('note', 'Ghi chú (một dòng)') + f('makeupDays', 'Hạn học bù riêng (ngày)', 'number', 'mặc định ' + S().makeupDays) + '</details>';
  const stop = id && !reg ? (s.off ? '<button class="btn" data-act="stuBack" data-id="' + id + '">Học lại</button><button class="btn bad" data-act="delStu" data-id="' + id + '">Xoá hẳn</button>' : '<button class="btn bad" data-act="stuStop" data-id="' + id + '">Ngưng học</button>') : '';
  h += '<div class="foot">' + stop + '<button class="btn" data-act="' + (qa ? 'qaBack' : 'close') + '">Hủy</button><button class="btn pri" data-act="saveStu" data-id="' + (id || '') + '" data-mode="' + (mode || '') + '">' + (reg ? 'Đăng ký' : 'Lưu') + '</button></div>';
  openSheet(h);
  if (qa) { // from the quick-add panel: X becomes < back to it
    const x = $('#sheet .hd [data-act="close"]'); if (x) { x.dataset.act = 'qaBack'; x.innerHTML = I.back; x.title = 'Quay lại'; x.classList.add('bk'); x.parentNode.insertBefore(x, x.parentNode.firstChild); }
  }
}
const locChips = (cur) => '<button class="fc' + (!cur ? ' on' : '') + '" data-act="locPick" data-l="">Dạy riêng</button>' + live('centers').sort((a, b) => a.name.localeCompare(b.name, 'vi')).map((c) => '<button class="fc' + (cur === c.id ? ' on' : '') + '" data-act="locPick" data-l="' + c.id + '">' + esc(c.name) + '</button>').join('') + '<button class="fc add" data-act="centerEdit" data-from="stu">' + I.plus + ' Trung tâm</button>';
const pmChips = (cur) => [['pre', 'Đóng trước'], ['post', 'Đóng sau']].map(([k, l]) => '<button class="fc' + (cur === k ? ' on' : '') + '" data-act="pmPick" data-v="' + k + '">' + l + '</button>').join('');
const pmHint = (v) => (v === 'pre' ? 'Đóng tiền khi bắt đầu gói. Gói chưa đóng hiện ở Tiền → Chưa thu.' : 'Học xong gói rồi đóng. Gói học hết mà chưa đóng hiện ở Tiền → Chưa thu.');
const slotRow = (z) => '<div class="slot" data-w="' + z.wd + '"' + (z.o === 0 ? '' : ' data-o="' + esc(slotKey(z)) + '"') + '><b>' + WDL[+z.wd] + '</b><input type="time" value="' + esc(z.t || '17:00') + '"><input type="number" value="' + esc(z.dur || 60) + '" title="phút"><span class="sub">phút</span></div>';
function packSheet(id, sid) {
  // đợt 13: Gói mới starts as a copy of the last package (same number of sessions, same price of one session)
  const last = id ? null : packsOf(sid || UI.sid).slice(-1)[0];
  const p = id ? get('packs', id) : { n: last ? last.n || 8 : 8, per: last ? perOf(last.p) || (num(last.p.fee) && last.n ? Math.round(num(last.p.fee) / last.n) : '') : '', d: today(), pay: payModeOf(stu(sid || UI.sid)) === 'pre' ? 'yes' : 'no', paid: today() };
  const paid = isPaid(p), per0 = id ? perOf(p) || (num(p.fee) && +p.n ? Math.round(num(p.fee) / +p.n) : 0) : num(p.per);
  openSheet(hd(id ? 'Sửa gói học' : 'Gói học mới') + (last ? '<div class="sub">Đã điền như gói trước. Chỉ sửa khi đổi số buổi hay giá.</div>' : '') + '<div class="row"><div class="grow"><label>Số buổi</label><input id="p_n" type="number" min="1" value="' + esc(p.n) + '" data-tot="p"></div><div class="grow"><label>Học phí mỗi buổi</label><input id="p_per" inputmode="numeric" data-money="1" data-tot="p" data-p0="' + per0 + '" value="' + esc(moneyIn(per0)) + '" placeholder="200.000"></div></div><div class="sub" id="p_tot">' + totTxt(+p.n || 0, per0) + '</div>' +
    '<label>Gói bắt đầu từ ngày</label><input id="p_d" type="date" value="' + esc(packDate(p)) + '">' +
    '<label class="chk"><input type="checkbox" id="p_pay"' + (paid ? ' checked' : '') + ' data-chg="paidBox"> Đã đóng tiền</label><div id="paidBox"' + (paid ? '' : ' class="hide"') + '><label>Ngày đóng tiền</label><input id="p_paid" type="date" value="' + esc(p.paid || today()) + '"></div>' +
    '<label>Ghi chú</label><input id="p_note" value="' + esc(p.note || '') + '"><div class="foot">' + (id ? '<button class="btn bad" data-act="delPack" data-id="' + id + '">Xoá</button>' : '') + '<button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="savePack" data-id="' + (id || '') + '" data-sid="' + esc(sid || '') + '">Lưu</button></div>');
}
/* Học thử: only name, parent's phone and the trial lesson's time */
function trialSheet(d) {
  openSheet(hd('Học thử') + '<div class="sub">Buổi đầu miễn phí: không trừ buổi, không tính tiền.</div><label>Tên *</label><input id="t_name" placeholder="Tên học viên" autofocus><label>SĐT phụ huynh</label><input id="t_phone" type="tel" placeholder="0901 234 567">' +
    '<div class="row"><div class="grow"><label>Ngày</label><input type="date" id="t_d" value="' + (d || today()) + '"></div><div class="grow"><label>Giờ</label><input type="time" id="t_t" value="' + (UI.adT || '17:00') + '"></div><div class="w90"><label>Phút</label><input type="number" id="t_m" value="60"></div></div>' +
    '<label>Môn</label><div class="chips" id="monC">' + Object.keys(MON).map((k) => '<button class="fc' + (k === 'piano' ? ' on' : '') + '" style="--m:' + MON[k].c + '" data-act="monPick" data-m="' + k + '">' + MON[k].n + '</button>').join('') + '</div>' +
    '<div class="foot"><button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="trialSave">Thêm học thử</button></div>');
  editStuSheet.mon = 'piano';
}
/* a teaching center: hourly rate + fixed payday each month (pay for the whole previous month) */
function centerSheet(id, from) {
  const c = id ? get('centers', id) : { payday: 10 };
  openSheet(hd(id ? 'Sửa trung tâm' : 'Trung tâm mới') + '<label>Tên trung tâm *</label><input id="c_name" value="' + esc(c.name || '') + '" placeholder="Trung tâm Âm nhạc …" autofocus><div class="row"><div class="grow"><label>Lương mỗi giờ</label><input id="c_rate" inputmode="numeric" data-money="1" value="' + esc(moneyIn(c.rate)) + '" placeholder="150.000"></div><div class="grow"><label>Ngày trả lương hằng tháng</label><input id="c_pd" type="number" min="1" max="31" value="' + esc(c.payday || 10) + '"></div></div>' +
    (id ? (() => { const ym = today().slice(0, 7), pl = centerPlan(id, ym); return '<div class="banner ctrm"><span class="grow">Tháng ' + (+ym.slice(5)) + ': đã dạy ' + fmtH(pl.dh) + ' / theo lịch ' + fmtH(pl.ph) + '<br>Dự kiến cả tháng ≈ <b>' + money(pl.proj || '0') + '</b></span></div>'; })() : '') + '<div class="sub">Lương = số giờ dạy (các buổi có mặt, tính từ giờ bắt đầu đến giờ kết thúc) × lương mỗi giờ, cho cả tháng trước, trả vào ngày này của tháng sau.</div>' +
    '<div class="foot">' + (id ? '<button class="btn bad" data-act="centerDel" data-id="' + id + '">Xoá</button>' : '') + '<button class="btn" data-act="' + (from === 'stu' ? 'centerBack' : 'close') + '">Hủy</button><button class="btn pri" data-act="centerSave" data-id="' + (id || '') + '" data-from="' + esc(from || '') + '">Lưu</button></div>');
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
function goPage(p, extra) { closePop(); UI.page = p; UI.sid = ''; UI.hist = []; Object.assign(UI, extra || {}); viewCal.scrolled = false; render(); const sc = $('#scroll'); if (sc && p !== 'chat' && p !== 'cal') sc.scrollTop = 0; }
function goBack() {
  closePop();
  if (sheetOpen()) return closeSheet(true), true;
  if (UI.page === 'set') { const p = UI.hist.pop() || { page: startPage(), sid: '' }; UI.page = p.page; UI.sid = p.sid || ''; render(); return true; }
  if (UI.sid && !UI.wide) { UI.sid = ''; render(); const sc = $('#scroll'); if (sc) sc.scrollTop = UI.ly[UI.page] || 0; return true; }
  if (UI.page !== startPage()) { goPage(startPage()); return true; }
  return false;
}
const ACT = {
  tab: (d) => { if (d.t === 'chat') { CH.rd0 = CH.read; CH.back = 0; } goPage(d.t); if (d.t === 'chat') { const sc = $('#scroll'); if (sc) sc.scrollTop = sc.scrollHeight; chPoll(); chTick(); } },
  back: () => goBack(),
  goSettings: () => { closePop(); if (UI.page === 'set') return; UI.hist.push({ page: UI.page, sid: UI.sid }); UI.page = 'set'; viewSettings.asChecked = 0; render(); $('#scroll').scrollTop = 0; },
  cv: (d) => { closePop(); UI.cv = cvOf(d.v); UI.cpop = false; localStorage.setItem('dd.cv', UI.cv); render(); const sc = $('#scroll'); if (sc && UI.cv !== 'week') sc.scrollTop = 0; },
  cvMenu: (d, el) => openPop(el, Object.keys(CV).map((k) => '<button class="' + (UI.cv === k ? 'on' : '') + '" data-act="cv" data-v="' + k + '">' + CV[k] + (UI.cv === k ? ' <b>✓</b>' : '') + '</button>').join('')),
  cmove: (d) => {
    const n = +d.n, cv = UI.cv; UI.cpop = false;
    if (!n) { UI.cd = today(); UI.tgo = 1; }
    else UI.cd = calStep(cv, UI.cd, n);
    UI.slide = n; rerender();
  },
  calPick: () => { UI.cpop = !UI.cpop; UI.pm = UI.cd.slice(0, 7); render(); const sc = $('#scroll'); if (sc && UI.cpop) sc.scrollTop = 0; },
  cpm: (d) => { calMonth(d.m); rerender(); },
  cdrop: (d) => { UI.cd = d.d; UI.cpop = false; render(); },
  cpick: (d) => { UI.cd = d.d; UI.cv = 'week'; localStorage.setItem('dd.cv', 'week'); render(); },
  daySheet: (d) => daySheet(d.d),
  goAtt: (d) => { goPage('cal', { cd: d.d || today() }); daySheet(d.d || today()); },
  mkGo: () => goPage('stu', { sf: 'on' }),
  monF: (d) => { UI.mon = d.m; rerender(); },
  ses: (d) => sesSheet(d.k),
  addSes: (d) => addSesSheet(d.d || UI.cd, ''),
  addDay: (d) => { if (!d.keep) UI.adT = ''; addDaySheet(d.d || UI.cd, ''); },
  adStu: (d) => addDaySheet(d.d, d.id),
  adMode: (d) => addDaySheet(d.d, d.id, d.m),
  unmove: (d) => {
    const o = occByKey(d.k); if (!o || !o.moved) return;
    const back = () => {
      const o2 = occByKey(d.k); if (!o2) return;
      if (o2.x) { const x = Object.assign({}, o2.x, { d: o2.od, t: o2.ot }); delete x.od; delete x.ot; put('extra', x); }
      else { const a = Object.assign({}, get('att', d.k)); delete a.moveTo; delete a.dur; delete a.kept; a.d0 = o2.od; put('att', a); }
      closeSheet(false); toast('Đã đưa về ' + dm(o2.od) + ' ' + o2.ot); rerender();
    };
    const st = stOf(o);
    if (st && st !== 'cancel') return askYes('<h3>Đưa về ngày cũ?</h3><p>Buổi này đã điểm danh <b>' + stName(o, st) + '</b> ở ngày ' + dm(o.d) + '.</p><p class="sub">Đưa về ' + WDL[dOf(o.od).getDay()] + ', ' + dm(o.od) + ' ' + o.ot + ' thì điểm danh cũng đi theo sang ngày cũ.</p>', 'Đưa về', back);
    back();
  },
  adExtra: (d) => { const t = $('#adT').value; if (!t) return toast('Chọn giờ.'); put('extra', { id: uid(), sid: d.id, d: d.d, t, dur: +$('#adM').value || 60 }); closeSheet(false); toast('Đã thêm buổi lẻ ' + dm(d.d) + ' ' + t); },
  adMk: (d) => { const t = $('#adT').value; if (!t) return toast('Chọn giờ.'); put('extra', { id: uid(), sid: d.id, d: d.d, t, dur: +$('#adM').value || 60, mkOf: d.k }); closeSheet(false); toast('Đã xếp học bù ' + dm(d.d) + ' ' + t); },
  adMove: (d) => { const t = $('#adT').value; if (!t) return toast('Chọn giờ.'); const o = occByKey(d.k); const a = Object.assign({ id: d.k, sid: o.sid }, get('att', d.k) || {}); a.moveTo = { d: d.d, t }; delete a.kept; a.dur = +$('#adM').value || o.dur; a.d0 = d.d; put('att', a); closeSheet(false); toast('Đã dời buổi ' + dm(o.d) + ' sang ' + dm(d.d) + ' ' + t); },
  attTick: (d) => { closePop(); const o = occByKey(d.k); setAtt(o, 'present'); rerender(); },
  absMenu: (d, el) => { const o = occByKey(d.k), st = stOf(o), cc = ctrAtt(o); openPop(el, (cc ? ['excused', 'noshow'].concat(st === 'absent' ? ['absent'] : []) : ['excused', 'absent']).map((x) => '<button class="' + (st === x ? 'on' : '') + '" data-act="absPick" data-k="' + esc(d.k) + '" data-st="' + x + '">' + (x === 'excused' ? 'Có phép' : cc && x === 'absent' ? 'Không phép, không lương' : 'Không phép') + (st === x ? ' <b>✓</b>' : '') + '</button>').join('')); },
  absPick: (d) => {
    closePop(); const o = occByKey(d.k), st = stOf(o), s = stu(o.sid);
    if (st === d.st) { setAtt(o, d.st); rerender(); return; } // picking the ticked one again clears it
    const ex = d.st === 'excused';
    if (ex && !(o.x && o.x.trial)) return excusedSheet(d.k);
    if (d.st === 'noshow') return askYes('<h3>Nghỉ không phép</h3><p><b>' + esc(s.name) + '</b> · ' + fullDate(o.d) + ' · ' + o.t + '</p><p class="sub">Học viên mất buổi này, không học bù. Bạn vẫn được tính lương.</p>', 'Lưu', () => { setAtt(occByKey(d.k), d.st); });
    askYes('<h3>' + (ex ? 'Nghỉ có phép' : 'Nghỉ không phép') + '</h3><p><b>' + esc(s.name) + '</b> · ' + fullDate(o.d) + ' · ' + o.t + '</p><p class="sub">' + (ex ? 'Không trừ buổi.' : 'Trừ 1 buổi.') + '</p>', 'Lưu', () => { setAtt(occByKey(d.k), d.st); });
  },
  exSave: (d) => { const o = occByKey(d.k); setAtt(o, 'excused'); if (d.d) { const a = get('att', d.k); if (a && a.mk) put('extra', { id: uid(), sid: o.sid, d: d.d, t: d.t, dur: +d.m || o.dur, mkOf: d.k }); toast('Nghỉ có phép · đã xếp bù ' + WD[dOf(d.d).getDay()] + ' ' + dm(d.d) + ' ' + d.t); } closeSheet(false); },
  exPick: (d) => { const o = occByKey(d.k); setAtt(o, 'excused'); closeSheet(false); addSesSheet('', o.sid, d.k); },
  askYesOk: () => { const f = askYes.done, n = askYes.up || 1; askYes.done = null; for (let i = 0; i < n && sheetOpen(); i++) closeSheet(false); if (f) f(); rerender(); if (sheetOpen() && openSheet.cur) openSheet.cur(); },
  askOk: () => { const v = $('#askIn').value.trim(); const f = askText.done, n = askText.up || 1; askText.done = null; if (!v) return toast('Nhập tên.'); for (let i = 0; i < n && sheetOpen(); i++) closeSheet(false); if (f) f(v); if (sheetOpen() && openSheet.cur) openSheet.cur(); },
  att: (d) => { const o = occByKey(d.k); if (d.st === 'excused' && stOf(o) !== 'excused' && !(o.x && o.x.trial)) return excusedSheet(d.k); setAtt(o, d.st); sesSheet(d.k); },
  pvEdit: (d) => pvSheet(d.id, d.d),
  pvNew: (d) => pvSheet('', d.d || UI.cd),
  pvSave: (d) => {
    const ti = $('#pvT').value.trim(), dd = $('#pvD').value, a = $('#pvS').value, b = $('#pvE').value; if (!dd || !a) return toast('Chọn ngày và giờ.');
    const dur = b && hmMin(b) > hmMin(a) ? hmMin(b) - hmMin(a) : 60;
    pvPut(d.id, { title: ti || 'Việc riêng', d: dd, t: a, dur, rep: $('#pvR').value, note: $('#pvN').value.trim() }); closeSheet(false); toast('Đã lưu việc riêng');
  },
  pvDel: (d) => {
    const p = get('priv', d.id); if (!p) return;
    if (!p.rep) return askYes('<h3>Xoá việc riêng này?</h3><p class="sub">' + esc(p.title || '') + '</p>', 'Xoá', () => del('priv', d.id), 1, 2);
    if (sheetOpen()) openSheet.subNext = true;
    openSheet('<div class="ask"><h3>Xoá việc lặp lại</h3><p class="sub">' + esc(p.title || '') + ' · ' + esc(repTxt(p)) + '</p></div><div class="menu"><button class="btn" data-act="pvDelOne" data-id="' + d.id + '" data-d="' + d.d + '">Chỉ ngày ' + dm(d.d) + '</button><button class="btn" data-act="pvDelOn" data-id="' + d.id + '" data-d="' + d.d + '">Ngày ' + dm(d.d) + ' và các ngày sau</button><button class="btn bad" data-act="pvDelAll" data-id="' + d.id + '">Cả chuỗi</button></div><div class="foot"><button class="btn" data-act="close">Hủy</button></div>', null, 'small');
  },
  pvDelOne: (d) => { const p = get('priv', d.id); put('priv', Object.assign({}, p, { skip: Object.assign({}, p.skip || {}, { [d.d]: 1 }) })); closeSheet(false); closeSheet(false); toast('Đã xoá ngày ' + dm(d.d)); },
  pvDelOn: (d) => { const p = get('priv', d.id); if (d.d <= p.d) del('priv', d.id); else put('priv', Object.assign({}, p, { until: addDays(d.d, -1) })); closeSheet(false); closeSheet(false); toast('Đã xoá từ ' + dm(d.d)); },
  pvDelAll: (d) => { del('priv', d.id); closeSheet(false); closeSheet(false); toast('Đã xoá cả chuỗi'); },
  qaKind: (d) => {
    qaRead(); QA.kind = d.k;
    document.querySelectorAll('.qak .fc').forEach((b) => b.classList.toggle('on', b.dataset.k === d.k));
    const ti = $('#qaTi'); if (ti) ti.classList.toggle('hide', d.k !== 'pv');
    const ok = $('#qaOk'); if (ok) { ok.disabled = d.k === 'ses'; ok.textContent = d.k === 'try' ? 'Tiếp' : 'Lưu'; }
    $('#qaB').innerHTML = qaBody(); const q0 = $('#qaQ'); if (q0) q0.oninput = () => qaFilter();
  },
  qaSave: () => {
    qaRead();
    if (QA.kind === 'try') { const d0 = QA.d; UI.adT = QA.t; UI.adM = QA.dur; trialSheet(d0); const m = $('#t_m'); if (m) m.value = QA.dur; return; }
    if (QA.kind !== 'pv') return;
    const r = $('#qaR') ? $('#qaR').value : '';
    pvPut('', { title: ($('#qaTi').value || '').trim() || 'Việc riêng', d: QA.d, t: QA.t, dur: QA.dur, rep: r });
    closeSheet(false); toast('Đã thêm việc riêng ' + dm(QA.d) + ' ' + QA.t);
  },
  qaStu: (d) => { qaRead(); const dd = QA.d; UI.adT = QA.t; UI.adM = QA.moved ? QA.dur : 0; addDaySheet(dd, d.id); },
  qaNew: () => {
    qaRead(); const q0 = $('#qaQ');
    QA.back = { d: QA.d, t: QA.t, dur: QA.dur, moved: QA.moved, q: q0 ? q0.value : '' };
    editStuSheet('', 'qa', { name: QA.back.q.trim(), start: QA.d, slots: [{ wd: dOf(QA.d).getDay(), t: QA.t, dur: QA.dur }] });
  },
  qaBack: () => {
    const b = QA.back; if (!b) return closeSheet(false);
    QA.kind = 'ses'; QA.on = false; quickAdd(b.d, b.t, b.dur); QA.moved = b.moved;
    const q0 = $('#qaQ'); if (q0 && b.q) { q0.value = b.q; qaFilter(); }
  },
  impG: async () => {
    if (DEMO) return toast('Bản thử không đọc Google Lịch được.');
    openSheet(hd('Nhập từ Google Lịch') + '<div class="sub" id="impSt">Đang đọc danh sách lịch…</div>', null, 'small');
    try {
      const j = await capi('users/me/calendarList?minAccessRole=reader'), list = (j.items || []).sort((a, b) => (b.primary ? 1 : 0) - (a.primary ? 1 : 0) || String(a.summary).localeCompare(String(b.summary), 'vi'));
      if (!sheetOpen()) return;
      openSheet(hd('Chọn lịch để nhập') + '<div class="sub">Chọn lịch dạy của bạn. App chỉ đọc lịch này.</div><div class="impick">' + list.map((c) => '<button class="btn" data-act="impGCal" data-id="' + esc(c.id) + '" data-n="' + esc(c.summaryOverride || c.summary || '') + '"><i style="background:' + esc(c.backgroundColor || '#888') + '"></i>' + esc(c.summaryOverride || c.summary || c.id) + (c.primary ? ' <small class="sub">(lịch chính)</small>' : '') + '</button>').join('') + '</div>', null, 'small');
    } catch (e) { const el = $('#impSt'); if (el) { el.textContent = e instanceof NeedSignin ? 'Cần đăng nhập Google.' : e.message; el.classList.add('red'); } }
  },
  impGCal: async (d) => {
    openSheet(hd('Nhập lịch · ' + esc(d.n)) + '<div class="sub" id="impSt">Đang đọc các lịch lặp lại…</div>', null, 'small');
    try { const r = await gcalRows(d.id); Object.assign(IMP, { rows: r.rows, single: r.single, src: 'g', name: d.n, showSkip: false }); if (sheetOpen()) impSheet(); }
    catch (e) { const el = $('#impSt'); if (el) { el.textContent = e.message; el.classList.add('red'); } }
  },
  impIcs: () => { const i = $('#icsIn'); if (i) { i.value = ''; i.click(); } },
  impSkipTg: () => { IMP.showSkip = !IMP.showSkip; impSheet(); },
  impSave: () => impSave(),
  sesLen: (d) => { const o = occByKey(d.k); if (!o) return; const a = Object.assign({ id: d.k, sid: o.sid, d0: o.d }, get('att', d.k) || {}); if (+d.m === o.full) delete a.len; else a.len = +d.m; put('att', a); toast(+d.m === o.full ? 'Buổi này theo lịch: ' + lenTxt(o.full) : 'Buổi này ' + lenTxt(+d.m)); sesSheet(d.k); },
  cancelSes: (d) => askYes('<h3>Hủy buổi này?</h3><p class="sub">Không trừ buổi, không cần học bù.</p>', 'Hủy buổi', () => { const o = occByKey(d.k); const a = Object.assign({ id: d.k, sid: o.sid, d0: o.d }, get('att', d.k) || {}, { cancel: 1 }); delete a.st; delete a.mk; put('att', a); toast('Đã hủy buổi'); }, 1),
  uncancel: (d) => { const a = Object.assign({}, get('att', d.k)); delete a.cancel; put('att', a); if (sheetOpen()) sesSheet(d.k); else rerender(); },
  moveSes: (d) => {
    const o = occByKey(d.k), z = weeklyOf(o);
    openSheet(hd('Dời buổi') + '<div class="row"><div class="grow"><label>Ngày mới</label><input type="date" id="mD" value="' + o.d + '"></div><div class="grow"><label>Giờ mới</label><input type="time" id="mT" value="' + o.t + '"></div></div>' +
      (z ? '<label>Dời buổi nào?</label><div class="choose2"><button class="ch2" data-act="saveMove" data-k="' + esc(d.k) + '"><b>Chỉ buổi này</b><span class="sub">Các tuần khác vẫn ' + slotTx(z) + '</span></button><button class="ch2" data-act="saveMove" data-all="1" data-k="' + esc(d.k) + '"><b>Từ buổi này về sau</b><span class="sub" id="mvH"></span></button></div><div class="foot"><button class="btn" data-act="close">Quay lại</button></div>'
        : '<div class="foot"><button class="btn" data-act="close">Quay lại</button><button class="btn pri" data-act="saveMove" data-k="' + esc(d.k) + '">Dời</button></div>'));
    if (z) { const f = () => { const h = $('#mvH'), nd = $('#mD').value, nt = $('#mT').value; if (h) h.textContent = nd && nt && (WD[dOf(nd).getDay()] !== WD[+z.wd] || nt !== z.t) ? 'Đổi hẳn sang ' + WD[dOf(nd).getDay()] + ' ' + nt + ' hằng tuần, từ ' + dm(nd) + '. Các tuần trước giữ nguyên' : 'Đổi luôn giờ cố định, các tuần trước giữ nguyên'; }; ['mD', 'mT'].forEach((x) => { const i = $('#' + x); i.oninput = i.onchange = f; }); f(); }
  },
  saveMove: (d) => {
    const o = occByKey(d.k), nd = $('#mD').value, nt = $('#mT').value; if (!nd || !nt) return toast('Chọn ngày và giờ.');
    if (d.all) {
      const e = moveOn(o, nd, nt); if (e) return toast(e);
      closeSheet(false); if (sheetOpen()) closeSheet(false); return toast('Đã đổi lịch sang ' + WD[dOf(nd).getDay()] + ' ' + nt + ' hằng tuần, từ ' + dm(nd));
    }
    if (nd === o.d && nt === o.t) return toast('Chọn ngày hoặc giờ mới trước.');
    if (o.x) { const x = Object.assign({}, o.x, { d: nd, t: nt }); if (!x.od) { x.od = o.x.d; x.ot = o.x.t; } if (x.od === nd && x.ot === nt) { delete x.od; delete x.ot; } put('extra', x); }
    else { const a = Object.assign({ id: d.k, sid: o.sid }, get('att', d.k) || {}); const [, od, ot] = d.k.split('|'); if (nd === od && nt === ot) delete a.moveTo; else { a.moveTo = { d: nd, t: nt }; a.dur = o.dur; } delete a.kept; a.d0 = nd; put('att', a); }
    closeSheet(false); toast('Đã dời sang ' + dm(nd) + ' ' + nt);
  },
  saveExtra: (d) => {
    const sid = $('#xS').value, dd = $('#xD').value, t = $('#xT').value; if (!sid || !dd || !t) return toast('Chọn đủ học viên, ngày, giờ.');
    const x = { id: uid(), sid, d: dd, t, dur: +$('#xM').value || 60 }; if (d.mk) x.mkOf = d.mk;
    put('extra', x); closeSheet(false); toast('Đã thêm buổi ' + dm(dd) + ' ' + t);
  },
  delExtra: (d) => askYes('<h3>Xoá buổi lẻ này?</h3>', 'Xoá', () => { del('extra', d.id); del('att', 'x:' + d.id); }, 1, 2),
  mkList: () => openSheet(hd('Quá hạn học bù') + (makeups().filter((m) => m.over).map(mkCard).join('') || '<div class="none">Không còn buổi nào quá hạn.</div>'), null, '', ACT.mkList),
  unList: () => openSheet(hd('Chưa điểm danh') + (unmarked().filter((o) => o.d < today()).reverse().map((o) => '<div class="sub">' + fullDate(o.d) + '</div>' + sesChip(o)).join('') || '<div class="none">Đã điểm danh hết.</div>'), null, '', ACT.unList),
  mkPlan: (d) => {
    const a = get('att', d.k), o = occByKey(d.k), s = stu(a.sid), sl = freeSlots(a.sid, today() > o.d ? today() : o.d, o.dur, a.mk && a.mk.due);
    openSheet(hd('Xếp buổi bù · ' + esc(s.name)) + '<div class="sub">Bù cho buổi ' + WD[dOf(o.d).getDay()] + ' ' + dm(o.d) + (a.mk ? ' · hạn ' + dmy(a.mk.due) : '') + '</div><label>Giờ còn trống</label>' + (sl.length ? '<div class="slots2">' + sl.map((x) => '<button class="btn sm" data-act="mkSlot" data-k="' + esc(d.k) + '" data-d="' + x.d + '" data-t="' + x.t + '" data-m="' + o.dur + '">' + WD[dOf(x.d).getDay()] + ' ' + dm(x.d) + ' · ' + x.t + '</button>').join('') + '</div>' : '<div class="sub">Không thấy giờ trống trùng giờ dạy quen.</div>') + '<button class="btn ghost wide" data-act="mkOther" data-k="' + esc(d.k) + '">Chọn ngày giờ khác…</button>', null, 'small');
  },
  mkOther: (d) => { const a = get('att', d.k); addSesSheet('', a.sid, d.k); },
  mkExt: (d) => { const a = Object.assign({}, get('att', d.k)); const base = a.mk.due > today() ? a.mk.due : today(); a.mk = Object.assign({}, a.mk, { due: addDays(base, mkDays(a.sid)) }); put('att', a); toast('Gia hạn đến ' + dmy(a.mk.due)); refreshSheet(); },
  mkDed: (d) => askYes('<h3>Trừ 1 buổi cho buổi nghỉ này?</h3>', 'Trừ buổi', () => { const a = Object.assign({}, get('att', d.k)); a.mk = Object.assign({}, a.mk, { ded: 1 }); put('att', a); toast('Đã trừ 1 buổi'); }, 1),
  mkWaive: (d) => askYes('<h3>Không học bù?</h3><p class="sub">Không bù và không trừ buổi.</p>', 'Đồng ý', () => { const a = Object.assign({}, get('att', d.k)); a.mk = Object.assign({}, a.mk, { waive: 1 }); put('att', a); }),
  openStu: (d) => {
    closePop(); if (sheetOpen()) closeSheetQuiet();
    if (!(UI.page === 'stu' || (UI.page === 'cal' && !UI.wide))) { UI.page = 'stu'; UI.hist = []; }
    if (!UI.wide) { const sc = $('#scroll'); UI.ly[UI.page] = sc ? sc.scrollTop : 0; }
    UI.sid = d.id; UI.scd = today(); UI.more = false; render(); if (!UI.wide && $('#scroll')) $('#scroll').scrollTop = 0;
  },
  moreTg: () => { UI.more = !UI.more; },
  scv: (d) => { UI.scv = d.v; rerender(); },
  scday: (d) => stuDaySheet(d.id, d.d),
  scmove: (d) => { if (UI.scv === 'month') { const x = dOf(UI.scd.slice(0, 8) + '01'); x.setMonth(x.getMonth() + +d.n); UI.scd = ymd(x); } else UI.scd = addDays(UI.scd, 7 * +d.n); rerender(); },
  noteLine: (d) => { const s = stu(d.id); askText('Ghi chú · ' + s.name, s.note || '', 'Một dòng ngắn', (v) => { put('students', Object.assign({}, s, { note: v })); }); },
  cmtNew: (d) => cmtSheet(d.sid, '', d.d),
  cmtEdit: (d) => cmtSheet('', d.id),
  cmtTpl: () => { const t = $('#cmT'); const tpl = '• Đã học: \n• Chỗ yếu: \n• Bài về nhà: '; t.value = t.value.trim() ? t.value.replace(/\s*$/, '\n') + tpl : tpl; t.focus(); t.setSelectionRange(t.value.indexOf('Đã học: ') + 8, t.value.indexOf('Đã học: ') + 8); },
  cmtSave: (d) => { const text = $('#cmT').value.trim(), dd = $('#cmD').value || today(); if (!text) return toast('Viết nhận xét trước.'); const cur = d.id ? get('cmts', d.id) : null; put('cmts', Object.assign({ id: uid(), sid: d.sid, c: Date.now() }, cur || {}, { d: dd, text })); closeSheet(false); toast('Đã lưu nhận xét'); },
  cmtDel: (d) => askYes('<h3>Xoá nhận xét này?</h3>', 'Xoá', () => del('cmts', d.id), 1, 2),
  editStu: (d) => editStuSheet(d.id || ''),
  monPick: (d) => { editStuSheet.mon = d.m; document.querySelectorAll('#monC .fc').forEach((b) => b.classList.toggle('on', b.dataset.m === d.m)); },
  wdTg: (d, el) => {
    const w = d.w, box = $('#slots'), ex = box.querySelector('.slot[data-w="' + w + '"]');
    if (ex) { ex.remove(); el.classList.remove('on'); return; }
    el.classList.add('on'); const prev = box.querySelector('.slot input[type=time]');
    box.insertAdjacentHTML('beforeend', slotRow({ wd: w, t: prev ? prev.value : '17:00', dur: 60, o: 0 }));
    [...box.children].sort((a, b) => ((+a.dataset.w + 6) % 7) - ((+b.dataset.w + 6) % 7)).forEach((x) => box.appendChild(x));
    const ni = box.querySelector('.slot[data-w="' + w + '"] input[type=time]'); if (ni) ni.focus();
  },
  saveStu: (d) => {
    const v = (k) => ($('#s_' + k) ? $('#s_' + k).value.trim() : '');
    const name = v('name'); if (!name) return toast('Nhập tên học viên.');
    const slots = [...document.querySelectorAll('#slots .slot')].map((r) => { const [t, m] = r.querySelectorAll('input'); return { wd: +r.dataset.w, t: t.value, dur: +m.value || 60, o: r.dataset.o || '' }; }).filter((z) => z.t);
    const old = d.id ? stu(d.id) : null, reg = d.mode === 'reg', loc = editStuSheet.loc || '';
    const s = Object.assign({}, old || { id: uid(), c: Date.now() }, { name, mon: editStuSheet.mon || 'piano', loc, payMode: editStuSheet.pm || 'pre', reg: v('reg'), start: v('start'), phone: v('phone'), age: v('age'), level: v('level'), job: v('job'), addr: v('addr'), area: v('area'), maps: v('maps'), contact: v('contact'), makeupDays: v('makeupDays'), note: v('note') });
    // đợt 15: weekly times changed on a student who already has weeks behind → ask from which day; the weeks before keep the old times
    const df = slotDiff(old ? old.slots : [], slots);
    if (old && !reg && slotChanged(df)) {
      const go = (D) => { const c = stu(old.id) || old, n = Object.assign({}, c, s, { slots: c.slots || [], u: c.u }); if (c.slotsOld) n.slotsOld = c.slotsOld; slotSave(n, slotPlan(n, slotDiff(n.slots, slots), D, D)); };
      if (!s.start || s.start < today() || live('att').some((a) => a.sid === s.id)) return slotAsk(s, df, (D) => { go(D); toast('Đã lưu ' + name + ' · lịch mới từ ' + dm(s.start && D < s.start ? s.start : D)); });
      go(s.start); closeSheet(false); return toast('Đã lưu ' + name);
    }
    if (!old || reg) s.slots = slots.map((z) => ({ wd: z.wd, t: z.t, dur: z.dur }));
    if (reg) { delete s.trial; s.trialRes = 'yes'; s.trialResAt = today(); }
    put('students', s);
    if ((!old || reg) && !loc && +v('pn') > 0) { const paid = $('#s_pp') && $('#s_pp').checked; const per = num(v('pf')); put('packs', { id: uid(), sid: s.id, c: Date.now(), n: +v('pn'), per: per || '', fee: per ? per * +v('pn') : '', d: v('start') || v('reg') || today(), pay: paid ? 'yes' : 'no', paid: paid ? today() : '' }); }
    if (!old) ensureCodes();
    if (d.mode === 'qa' && QA.back) { // from the quick-add panel (đợt 12)
      const b = QA.back; QA.back = null; closeSheet(false);
      if (occsOn(b.d).some((o) => o.sid === s.id && o.t === b.t)) return toast('Đã thêm ' + name + ' · học ' + WD[dOf(b.d).getDay()] + ' ' + b.t + ' hằng tuần');
      UI.adT = b.t; UI.adM = b.moved ? b.dur : 0; toast('Đã lưu ' + name + ' · thêm buổi lẻ ' + dm(b.d)); return addDaySheet(b.d, s.id, 'x');
    }
    closeSheet(false); toast(reg ? 'Đã đăng ký học cho ' + name : 'Đã lưu ' + name);
  },
  slotAskOk: () => { const D = $('#sfD').value, q = slotAsk.q; if (!D) return toast('Chọn ngày.'); if (!q) return; slotAsk.q = null; closeSheet(false); if (sheetOpen()) closeSheet(false); q.done(D); rerender(); if (sheetOpen() && openSheet.cur) openSheet.cur(); },
  delStu: (d) => { const s = stu(d.id); askYes('<h3>Xoá hẳn ' + esc(s.name) + '?</h3><p class="sub">Xoá cả các buổi, gói học, nhận xét đã ghi. Không lấy lại được.</p>', 'Xoá hẳn', () => { del('students', d.id); ['att', 'packs', 'extra', 'songs', 'cmts'].forEach((c) => live(c).filter((a) => a.sid === d.id).forEach((a) => del(c, a.id))); UI.sid = ''; }, 1, 2); },
  stuStop: (d) => { const s = stu(d.id); askYes('<h3>Ngưng học: ' + esc(s.name) + '?</h3><p class="sub">Ẩn khỏi lịch từ ngày mai. Các buổi đã học, gói học, nhận xét vẫn giữ. Xem lại ở Học viên → Ngưng học, bấm Học lại khi cần.</p>', 'Ngưng học', () => { put('students', Object.assign({}, s, { off: today() })); toast('Đã chuyển ' + s.name + ' sang Ngưng học'); }, 1, 2); },
  stuBack: (d) => { const s = stu(d.id); const x = Object.assign({}, s, { off: '' }); if (x.trialRes === 'no') { delete x.trialRes; } put('students', x); if (sheetOpen()) closeSheet(false); toast(s.name + ' học lại'); rerender(); },
  sfF: (d) => { UI.sf = d.f; rerender(); },
  mstat: () => { UI.mst = !UI.mst; localStorage.setItem('dd.mst', UI.mst ? '1' : ''); rerender(); },
  mmove: (d) => { UI.mm = ymAdd(UI.mm || today().slice(0, 7), +d.n); if (UI.mm > today().slice(0, 7)) UI.mm = today().slice(0, 7); rerender(); },
  owedP: (d) => {
    const p = get('packs', d.id), s = stu(p.sid), x = owedParents().find((z) => z.p.id === d.id);
    openSheet(hd(esc(s.name)) + '<div class="kvs"><div class="kv"><span>Gói</span><b>' + esc(p.n) + ' buổi</b></div><div class="kv"><span>Học phí</span><b>' + (num(p.fee) ? (perOf(p) ? p.n + ' × ' + money(perOf(p)) + ' = ' : '') + (x && x.amt && x.amt !== num(p.fee) ? '<s>' + money(p.fee) + '</s> ' + money(x.amt) : money(p.fee)) : '–') + '</b></div><div class="kv"><span>Chưa đóng</span><b>' + (x ? sinceTxt(x.since) : '–') + '</b></div><div class="kv"><span>Cách đóng</span><b>' + (payModeOf(s) === 'pre' ? 'Đóng trước' : 'Đóng sau') + '</b></div></div>' +
      '<label>Ngày đóng</label><input type="date" id="opD" value="' + today() + '"><div class="row acts">' + contactBtns(s, 1) + '<button class="btn sm" data-act="openStu" data-id="' + s.id + '">Trang học viên</button></div>' +
      '<div class="foot"><button class="btn" data-act="close">Đóng</button><button class="btn pri" data-act="owedPOk" data-id="' + d.id + '">Đã thu</button></div>', null, 'small');
  },
  owedPOk: (d) => { const p = get('packs', d.id); put('packs', Object.assign({}, p, gotFor(d.id), { pay: 'yes', paid: $('#opD').value || today() })); closeSheet(false); toast('Đã ghi nhận đóng tiền'); },
  owedC: (d) => {
    const c = get('centers', d.id), w = centerWork(d.id, d.m), r = payRec(d.id, d.m);
    openSheet(hd(esc(c.name) + ' · lương ' + ymName(d.m)) + '<div class="kvs"><div class="kv"><span>Số buổi</span><b>' + w.n + '</b></div><div class="kv"><span>Giờ dạy</span><b>' + fmtH(w.h) + '</b></div><div class="kv"><span>Lương mỗi giờ</span><b>' + money(c.rate || '0') + '</b></div><div class="kv"><span>Thành tiền</span><b>' + money(w.amt || '0') + '</b></div><div class="kv"><span>Ngày trả</span><b>' + dmy(payDay(c, d.m)) + '</b></div></div>' +
      (r ? '<div class="banner ok">Đã nhận ' + money(r.amt || w.amt) + ' ngày ' + dmy(r.rec) + '</div><div class="foot"><button class="btn bad" data-act="payUndo" data-id="' + d.id + '" data-m="' + d.m + '">Bỏ đánh dấu</button><button class="btn pri" data-act="close">Xong</button></div>'
        : '<div class="row"><div class="grow"><label>Số tiền nhận</label><input id="cpA" inputmode="numeric" data-money="1" value="' + moneyIn(w.amt) + '"></div><div class="grow"><label>Ngày nhận</label><input type="date" id="cpD" value="' + today() + '"></div></div><div class="foot"><button class="btn" data-act="close">Đóng</button><button class="btn pri" data-act="payOk" data-id="' + d.id + '" data-m="' + d.m + '">Đã nhận lương</button></div>'), null, 'small');
  },
  payOk: (d) => { put('pays', { id: d.id + '|' + d.m, cid: d.id, m: d.m, amt: num($('#cpA').value), rec: $('#cpD').value || today() }); closeSheet(false); toast('Đã ghi nhận lương'); },
  payUndo: (d) => { del('pays', d.id + '|' + d.m); closeSheet(false); },
  centerEdit: (d) => {
    if (d.from !== 'stu') return centerSheet(d.id || '');
    if ($('#ncBox')) return $('#nc_name').focus();
    $('#locC').insertAdjacentHTML('afterend', '<div class="card inl" id="ncBox"><div class="hd"><b>Trung tâm mới</b><button class="ic sm" data-act="centerCancel" title="Đóng">' + I.x + '</button></div><input id="nc_name" placeholder="Tên trung tâm"><div class="row"><div class="grow"><label>Lương mỗi giờ</label><input id="nc_rate" inputmode="numeric" data-money="1" placeholder="150.000"></div><div class="grow"><label>Ngày trả lương</label><input id="nc_pd" type="number" min="1" max="31" value="10"></div></div><div class="foot fl"><button class="btn sm" data-act="centerCancel">Huỷ</button><button class="btn sm pri" data-act="centerSave" data-from="stu">Thêm trung tâm</button></div></div>');
    $('#nc_name').focus();
  },
  centerSave: (d) => {
    const inl = d.from === 'stu', g = (k) => ($('#' + (inl ? 'nc_' : 'c_') + k) || {}).value || '';
    const name = g('name').trim(); if (!name) return toast('Nhập tên trung tâm.');
    const c = Object.assign({}, d.id ? get('centers', d.id) : { id: uid(), c: Date.now() }, { name, rate: feeVal(g('rate')), payday: Math.min(31, Math.max(1, +g('pd') || 10)) });
    put('centers', c);
    if (inl) { $('#ncBox').remove(); ACT.locPick({ l: c.id }); toast('Đã thêm ' + name); } else { closeSheet(false); toast('Đã lưu ' + name); }
  },
  centerDel: (d) => { const n = live('students').filter((s) => s.loc === d.id).length; askYes('<h3>Xoá trung tâm này?</h3><p class="sub">' + (n ? n + ' học viên đang ghi nơi dạy này sẽ thành Dạy riêng. ' : '') + 'Các tháng đã ghi nhận lương vẫn giữ.</p>', 'Xoá', () => { live('students').filter((s) => s.loc === d.id).forEach((s) => put('students', Object.assign({}, s, { loc: '' }))); del('centers', d.id); }, 1, 2); },
  mkStu: (d) => { const s = stu(d.id); openSheet(hd('Học bù · ' + esc(s.name)) + (makeups(d.id).map(mkCard).join('') || '<div class="none">Không còn buổi nào chờ bù.</div>') + '<div class="foot"><button class="btn" data-act="openStu" data-id="' + d.id + '">Trang học viên</button><button class="btn pri" data-act="close">Xong</button></div>', null, '', () => ACT.mkStu({ id: d.id })); },
  mkSlot: (d) => { const a = get('att', d.k); if (!a) return; put('extra', { id: uid(), sid: a.sid, d: d.d, t: d.t, dur: +d.m || 60, mkOf: d.k }); closeSheet(false); toast('Đã xếp học bù ' + WD[dOf(d.d).getDay()] + ' ' + dm(d.d) + ' ' + d.t); },
  trialNew: (d) => trialSheet(d.d || UI.cd),
  trialSave: () => {
    const name = $('#t_name').value.trim(), dd = $('#t_d').value, t = $('#t_t').value; if (!name) return toast('Nhập tên.'); if (!dd || !t) return toast('Chọn ngày và giờ học thử.');
    const s = { id: uid(), c: Date.now(), name, phone: $('#t_phone').value.trim(), mon: editStuSheet.mon || 'piano', trial: 1, trialD: dd, reg: today(), slots: [] };
    put('students', s); put('extra', { id: uid(), sid: s.id, d: dd, t, dur: +$('#t_m').value || 60, trial: 1 }); ensureCodes();
    closeSheet(false); toast('Đã thêm học thử ' + dm(dd) + ' ' + t);
  },
  trialYes: (d) => editStuSheet(d.id, 'reg'),
  trialNo: (d) => { const s = stu(d.id); askYes('<h3>' + esc(s.name) + ' không học?</h3><p class="sub">Chuyển sang Ngưng học. Thông tin vẫn giữ.</p>', 'Không học', () => { const x = Object.assign({}, s, { off: today(), trialRes: 'no', trialResAt: today() }); put('students', x); }); },
  addMenu: () => openSheet(hd('Thêm') + '<div class="choose2"><button class="ch2" data-act="editStu"><b>Học viên mới</b><span class="sub">Lịch học, gói buổi, học phí</span></button><button class="ch2" data-act="trialNew"><b>Học thử</b><span class="sub">Chỉ tên, SĐT phụ huynh, giờ học thử</span></button></div>', null, 'small'),
  centerCancel: () => { const b = $('#ncBox'); if (b) b.remove(); },
  locPick: (d) => { const nb = $('#ncBox'); if (nb) nb.remove(); editStuSheet.loc = d.l || ''; $('#locC').innerHTML = locChips(d.l); $('#feeBox').classList.toggle('hide', !!d.l); },
  pmPick: (d) => { editStuSheet.pm = d.v; $('#pmC').innerHTML = pmChips(d.v); $('#pmHint').textContent = pmHint(d.v); const pp = $('#s_pp'); if (pp) pp.checked = d.v === 'pre'; },
  packPaid: (d) => { const p = get('packs', d.id); askText('Đã thu học phí · ngày', today(), 'yyyy-mm-dd', () => {}); const i = $('#askIn'); if (i) { i.type = 'date'; i.value = today(); } askText.done = (v) => { put('packs', Object.assign({}, p, gotFor(p.id), { pay: 'yes', paid: /^\d{4}-\d\d-\d\d$/.test(v) ? v : today() })); toast('Đã ghi nhận đóng tiền'); rerender(); }; },
  editPack: (d) => packSheet(d.id || '', d.sid || ''),
  savePack: (d) => { const n = +$('#p_n').value; if (!n) return toast('Nhập số buổi.'); const paid = $('#p_pay').checked, old = d.id ? get('packs', d.id) : null; const p = Object.assign({}, old || { id: uid(), sid: d.sid || UI.sid, c: Date.now() }, paid ? (old && isPaid(old) ? {} : gotFor(d.id)) : { got: '' }, packFee(old, n, num($('#p_per').value), +$('#p_per').dataset.p0 || 0), { n, d: $('#p_d').value, pay: paid ? 'yes' : 'no', paid: paid ? $('#p_paid').value || today() : '', note: $('#p_note').value.trim() }); put('packs', p); closeSheet(false); },
  delPack: (d) => askYes('<h3>Xoá gói học này?</h3>', 'Xoá', () => del('packs', d.id), 1, 2),
  addSong: (d) => { const i = document.querySelector('[data-song-new="' + d.sid + '"]'); const name = i.value.trim(); if (!name) return; put('songs', { id: uid(), sid: d.sid, name, status: 'new' }); UI.more = true; rerender(); },
  songSt: (d) => { const z = get('songs', d.id); const nx = { new: 'doing', doing: 'done', done: 'new' }[z.status || 'new']; put('songs', Object.assign({}, z, { status: nx })); UI.more = true; rerender(); },
  songDel: (d) => { UI.more = true; askYes('<h3>Xoá bài này khỏi danh sách?</h3>', 'Xoá', () => del('songs', d.id), 1); },
  ntab: (d) => { UI.ntab = d.id; rerender(); },
  addTab: () => askText('Tab mới', '', 'Tên tab', (name) => { const id = uid(); put('tabs', { id, name, o: live('tabs').length }); UI.ntab = id; rerender(); }),
  tabRen: (d) => { const t = get('tabs', d.id); askText('Đổi tên tab', t.name, 'Tên tab', (name) => put('tabs', Object.assign({}, t, { name })), 2); },
  tabMove: (d) => { const list = live('tabs').sort((a, b) => (a.o || 0) - (b.o || 0)); const i = list.findIndex((t) => t.id === d.id), j = i + +d.n; if (j < 0 || j >= list.length) return; const [m] = list.splice(i, 1); list.splice(j, 0, m); reorderTabs(list); closeSheet(false); },
  tabDel: (d) => askYes('<h3>Xoá tab này?</h3><p class="sub">Các Note trong tab chuyển về "không có tab".</p>', 'Xoá tab', () => { live('notes').filter((n) => n.tab === d.id).forEach((n) => put('notes', Object.assign({}, n, { tab: '' }))); del('tabs', d.id); UI.ntab = 'all'; }, 1, 2),
  editNote: (d) => noteSheet(d.id || ''),
  delNote: (d) => { const n = get('notes', d.id); if (!n) { openSheet.onClose = null; return closeSheet(false); } askYes('<h3>Xoá Note này?</h3>', 'Xoá', () => del('notes', d.id), 1, 2); },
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
function impField(el, redraw) {
  const r = IMP.rows[+el.dataset.i]; if (!r) return; const g = r.g || (r.g = impGuess(r));
  g[el.dataset.imp] = el.value;
  if (el.dataset.imp === 'act' && redraw) { const y = $('#sheet .in') ? $('#sheet .in').scrollTop : 0; impSheet(); $('#sheet .in').scrollTop = y; }
}
function refreshSheet() { if (sheetOpen() && openSheet.cur) openSheet.cur(); else closeSheet(false); }

/* top bar (đợt 9): a finger tap acts on lift-off, so a tap that the browser keeps for itself
   (e.g. to stop the page still coasting after a scroll) is not lost; the click that follows is skipped */
const topTap = { el: null, x: 0, y: 0, t: 0, at: 0 };
document.addEventListener('pointerdown', (e) => { topTap.el = e.pointerType !== 'mouse' && e.isPrimary && e.button <= 0 ? e.target.closest('.top [data-act]') : null; topTap.x = e.clientX; topTap.y = e.clientY; topTap.t = Date.now(); }, true);
document.addEventListener('pointerup', (e) => {
  const el = topTap.el; topTap.el = null;
  if (!el || !el.isConnected || el.disabled || e.target.closest('.top [data-act]') !== el || Math.abs(e.clientX - topTap.x) > 12 || Math.abs(e.clientY - topTap.y) > 12 || Date.now() - topTap.t > 700) return;
  const f = ACT[el.dataset.act]; if (!f) return;
  topTap.at = Date.now(); if (closePopFor(el)) return; f(el.dataset, el);
}, true);
document.addEventListener('pointercancel', () => { topTap.el = null; }, true);
// lifting the finger after a long-press on the week grid: the click it may bring would land on the sheet that just opened
document.addEventListener('pointerup', () => { if (topTap.lp) { topTap.lp = 0; topTap.at = Date.now(); } }, true);
// a tap outside an open pop menu closes it (the click that would do so is skipped)
function closePopFor(el) { const pop = $('#pop'); if (pop && !pop.contains(el) && Date.now() - (openPop.at || 0) > 50) { closePop(); return true; } return false; }
document.addEventListener('click', (e) => {
  // the browser aims that click at whatever is under the finger now (maybe the sheet just opened), so skip it wherever it lands
  if (Date.now() - topTap.at < 450) { topTap.at = 0; e.preventDefault(); e.stopPropagation(); return; }
  const pop = $('#pop'); if (pop && !pop.contains(e.target) && Date.now() - (openPop.at || 0) > 50) { closePop(); if (!e.target.closest('[data-act="absMenu"]')) { e.preventDefault(); return; } }
  if (e.target.id === 'sheet') return closeSheet(true);
  if (e.target.closest('a[href]')) return; // call / Zalo / maps links open by themselves
  const el = e.target.closest('[data-act]'); if (!el || el.disabled) return;
  const f = ACT[el.dataset.act]; if (!f) return;
  if (el.tagName === 'SUMMARY') { f(el.dataset, el); return; }
  e.preventDefault(); e.stopPropagation();
  if (el.dataset.sub) sub(() => f(el.dataset, el)); else f(el.dataset, el);
});
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.tot) setTimeout(() => totUpd(el.dataset.tot)); // đợt 13: "Cả gói: 2 × 200.000đ = 400.000đ" under the fields
  if (el.dataset.imp && el.tagName === 'INPUT') { impField(el, false); return; }
  if (el.dataset.money) { // keep the caret after the same digit while dots come and go
    const v = el.value, pos = el.selectionStart == null ? v.length : el.selectionStart, nd = v.slice(0, pos).replace(/\D/g, '').length, f = moneyIn(v);
    if (f !== v) { el.value = f; let i = 0, k = 0; while (i < f.length && k < nd) { if (/\d/.test(f[i])) k++; i++; } try { el.setSelectionRange(i, i); } catch (er) { /* type=number etc. */ } }
    return;
  }
  if (el.dataset.in) { UI[el.dataset.in] = el.value; clearTimeout(document.t); document.t = setTimeout(() => { rerender(); const i = document.querySelector('[data-in="' + el.dataset.in + '"]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'icsIn' && el.files && el.files[0]) { const f = el.files[0]; f.text().then((txt) => { const r = parseIcs(txt); Object.assign(IMP, { rows: r.rows, single: r.single, src: 'ics', name: f.name.replace(/\.ics$/i, ''), showSkip: false }); if (!r.rows.length && !r.single) return toast('File này không có lịch nào.'); impSheet(); }).catch(() => toast('Không đọc được file.')); return; }
  if (el.id === 'peFile') { if (el.files && el.files[0]) peFile(el.files[0]); el.value = ''; return; }
  if (el.dataset.role) return roleSet(el.dataset.role, el.value);
  if (el.dataset.imp) { impField(el, true); return; }
  if (el.dataset.chg) { const bx = $('#' + el.dataset.chg); if (bx) bx.classList.toggle('hide', !el.checked); return; }
  if (el.dataset.sort) { UI.sort = el.value; localStorage.setItem('dd.sort', el.value); return rerender(); }
  if (el.dataset.start) { localStorage.setItem('dd.start', el.value); return toast('Đã lưu'); }
  if (!el.dataset.set) return;
  const k = el.dataset.set, v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Math.max(0, +el.value || 0) : el.value;
  setS({ [k]: v }); toast('Đã lưu'); if (k === 'chatHide' && pushOn()) pushRegister();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if ($('#pop')) return closePop(); if (sheetOpen()) return closeSheet(true); }
  if (e.key === 'Enter' && e.target.id === 'askIn') { e.preventDefault(); ACT.askOk(); }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.getAttribute && e.target.getAttribute('role') === 'button') { e.preventDefault(); e.target.click(); }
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
/* đợt 11: chat files split by month. Each teacher now writes chat-<email>-YYYY-MM.json (month of the message, phone's
   local time), so a file stops growing when its month ends and every 12-second poll moves only small files.
   The old single file chat-<email>.json is never written again and never deleted: it is still read (once, then
   only when it changes, e.g. an old app version on another device still writes there), so nothing is lost.
   Read by default: the old file, this month and last month, plus each person's newest month (keeps "Đã xem"
   and push tokens across a quiet month). Older months come in on demand ("Xem tin cũ hơn"), then stay cached.
   The header (name, readTs, push tokens, pushHide) goes into every month file I write; readers merge all files
   of one person: messages by id, readTs = max, push tokens newest per device (a removed token is {del, u}). */
const ymTs = (ts) => ymd(new Date(ts)).slice(0, 7);
const chFileM = (ym) => 'chat-' + ME + '-' + ym + '.json';
function chParse(name) {
  let m = /^chat-(.+)-(\d{4}-\d{2})\.json$/.exec(name || '');
  if (m && m[1].includes('@')) return { em: m[1], ym: m[2] };
  m = /^chat-(.+)\.json$/.exec(name || ''); return m ? { em: m[1], ym: '' } : null;
}
function pushMerge(a, b) { const o = Object.assign({}, a || {}); for (const [k, v] of Object.entries(b || {})) if (v && (!o[k] || (+v.u || 0) > (+o[k].u || 0))) o[k] = v; return o; }
function chMark(ym) { CH.mine.pend = 1; (CH.mine.pendM = CH.mine.pendM || {})[ym || ymTs(Date.now())] = 1; }
function chLoad() {
  let c = {};
  try { c = JSON.parse(localStorage.getItem(chKey()) || 'null') || {}; } catch { c = {}; }
  CH.mine = c.mine || null; CH.read = c.read || 0; CH.seen = c.seen || 0; CH.upTs = c.upTs || 0; CH.of = c.of || {}; CH.known = c.known || [];
  // saved by an older version: one entry per person (their single file) → one cached file each, nothing downloaded again
  if (!c.of && c.others) for (const [em, o] of Object.entries(c.others)) if (o && o.msgs) CH.of[o.fid || 'old:' + em] = { em, ym: '', mod: o.mod || '', j: o };
  if (!CH.mine) CH.mine = { v: 1, email: ME, name: myName(), msgs: [] };
  if (!CH.upTs && !CH.mine.pend) CH.upTs = Math.max(0, ...CH.mine.msgs.map((m) => m.ts));
  // never replay old messages; đợt 14: without a saved mark, start from the last message that reached Drive, so a message
  // written while signed out (iPhone web token expired) is still announced once it uploads after signing in again
  CH.pushTs = +(localStorage.getItem('dd.pusht.' + ME) || 0) || (CH.mine.pend && CH.upTs ? CH.upTs : Math.max(Date.now(), ...CH.mine.msgs.map((m) => m.ts)));
  chRebuild(); CH.rd0 = CH.read; CH.back = 0; CH.cln = cleanTs();
}
/* CH.others = one merged entry per other teacher, built from all their cached files */
function chRebuild() {
  const by = {};
  for (const f of Object.values(CH.of || {})) if (f && f.j && f.em !== ME) (by[f.em] = by[f.em] || []).push(f);
  const out = {};
  for (const [em, fs] of Object.entries(by)) {
    fs.sort((x, y) => String(x.mod || '').localeCompare(String(y.mod || ''))); // newest written last
    const o = { email: em, name: '', msgs: [], readTs: 0, push: {}, pushHide: false, rx: {} };
    for (const f of fs) { const j = f.j; o.msgs = unionMsgs(o.msgs, j.msgs); o.readTs = Math.max(o.readTs, +j.readTs || 0); o.push = pushMerge(o.push, j.push); o.rx = pushMerge(o.rx, j.rx); if (j.name) o.name = j.name; o.pushHide = !!j.pushHide; }
    out[em] = o;
  }
  CH.others = out;
}
function chSave() { localStorage.setItem(chKey(), JSON.stringify({ mine: CH.mine, of: CH.of, known: CH.known, read: CH.read, seen: CH.seen, upTs: CH.upTs })); }
function myName() { return S().myName || localStorage.getItem('dd.gname.' + ME) || localStorage.getItem('dd.gname.' + EMAIL) || (ME.split('@')[0] || 'Mình'); }
function allMsgs() {
  const out = [];
  const add = (f, mine) => (f && f.msgs || []).forEach((m) => out.push(Object.assign({ from: f.email, name: m.ai ? 'Gemini' : mine ? myName() : pName(f.email), by: mine ? myName() : pName(f.email), mine: mine && !m.ai }, m)));
  add(CH.mine, true); Object.values(CH.others).forEach((f) => add(f, false));
  return out.sort((a, b) => a.ts - b.ts);
}
const unread = () => allMsgs().filter((m) => !m.mine && !m.rc && !(m.ai && m.from === ME) && m.ts > (CH.read || 0)).length;
function unionMsgs(a, b) { const m = {}; [...(a || []), ...(b || [])].forEach((x) => { const o = m[x.id]; if (!o || (+x.e || 0) >= (+o.e || 0)) m[x.id] = x; }); return Object.values(m).sort((x, y) => x.ts - y.ts); } // đợt 14: e = edited (a file deleted); the newer edit wins
/* a file of mine written by my other device: keep both */
const chSig = () => CH.mine.msgs.length + ':' + CH.mine.msgs.reduce((n, m) => n + (+m.e || 0), 0) + ':' + Object.values(CH.mine.rx || {}).reduce((n, r) => n + (+r.u || 0), 0);
function chTakeMine(j, ym) {
  if (!j) return false;
  const n = chSig(); CH.mine.msgs = unionMsgs(j.msgs, CH.mine.msgs); CH.mine.rx = pushMerge(CH.mine.rx, j.rx);
  /* đợt 16: my other device wrote this month at the same moment from an older copy (or runs an older app, which drops rx):
     what is missing there (a recall, a deleted file, a reaction, a message) is written again */
  if (ym && !(CH.mine.pendM || {})[ym]) {
    const by = {}; (j.msgs || []).forEach((m) => (by[m.id] = m)); const old = chOldIds(), up = CH.upTs || 0;
    if (CH.mine.msgs.some((m) => ymTs(m.ts) === ym && (m.e ? !by[m.id] || (+by[m.id].e || 0) < m.e : !by[m.id] && m.ts <= up && !old.has(m.id))) || Object.entries(CH.mine.rx).some(([id, r]) => r.ym === ym && (+((j.rx || {})[id] || {}).u || 0) < r.u)) chMark(ym);
  }
  CH.mine.readTs = Math.max(+CH.mine.readTs || 0, +j.readTs || 0); CH.mine.push = pushMerge(j.push, CH.mine.push);
  return chSig() !== n;
}
/* a month file holds that month's messages, minus those already in my old single file (an older app on another
   device would otherwise show them twice) */
const chOldIds = () => { const s = new Set(); for (const f of Object.values(CH.of || {})) if (f && f.em === ME && !f.ym) (f.ids || []).forEach((i) => s.add(i)); return s; };
const chBody = (ym) => { const old = chOldIds(); return JSON.stringify({ v: 2, email: ME, name: CH.mine.name, month: ym, msgs: CH.mine.msgs.filter((m) => ymTs(m.ts) === ym && (!old.has(m.id) || m.e)), push: CH.mine.push || {}, pushHide: !!CH.mine.pushHide, readTs: +CH.mine.readTs || 0, rx: Object.fromEntries(Object.entries(CH.mine.rx || {}).filter(([, r]) => r.ym === ym)) }); };
const chGet = async (id) => { const txt = await api('files/' + id + '?alt=media&supportsAllDrives=true', { text: true }); try { return JSON.parse(txt); } catch { return null; } };
/* every chat file in the folder (all pages; the old 50-file limit would be reached after a couple of years) */
async function chList(st) {
  const out = []; let pt = '';
  do {
    const r = await api('files?q=' + q("'" + st.folderId + "' in parents and name contains 'chat-' and mimeType != 'application/vnd.google-apps.folder' and trashed=false") + '&fields=nextPageToken,files(id,name,modifiedTime)&pageSize=200' + (pt ? '&pageToken=' + encodeURIComponent(pt) : '') + ALL);
    for (const f of r.files || []) { const p = chParse(f.name); if (p) out.push({ id: f.id, mod: f.modifiedTime, em: p.em, ym: p.ym }); }
    pt = r.nextPageToken || '';
  } while (pt);
  return out;
}
/* uploads run one after another, so two quick sends never create the same month file twice */
function chUpload() { CH.upQ = (CH.upQ || Promise.resolve()).catch(() => {}).then(chUpload1); return CH.upQ; }
async function chUpload1() {
  const st = sst(); if (DEMO || !st.folderId || !CH.mine.pend) return;
  CH.mine.name = myName(); const snap = Math.max(0, ...CH.mine.msgs.map((m) => m.ts));
  const yms = Object.keys(CH.mine.pendM || {}).sort(); if (!yms.length) yms.push(ymTs(Date.now()));
  CH.mine.pend = 0; CH.mine.pendM = {};
  try {
    st.chatM = st.chatM || {};
    for (const ym of yms) {
      let cur = st.chatM[ym];
      if (!cur) {
        const r = await api('files?q=' + q("'" + st.folderId + "' in parents and name='" + chFileM(ym) + "' and trashed=false") + '&fields=files(id,modifiedTime)' + ALL);
        if (r.files && r.files[0]) cur = st.chatM[ym] = { id: r.files[0].id, mod: '' };
      }
      if (cur) {
        const m = await api('files/' + cur.id + '?fields=modifiedTime&supportsAllDrives=true');
        if (m.modifiedTime !== cur.mod) chTakeMine(await chGet(cur.id)); // my other device wrote too (đợt 16: when it cannot be read, stop and try again later, never write over it)
        const f = await updateFile(cur.id, chBody(ym)); cur.mod = f.modifiedTime;
      } else { const f = await createFile(chFileM(ym), st.folderId, chBody(ym)); cur = st.chatM[ym] = { id: f.id, mod: f.modifiedTime }; }
      CH.of[cur.id] = { em: ME, ym, mod: cur.mod, own: 1 };
      sstSave(st);
    }
    await chRecallOld();
  } catch (e) { CH.mine.pend = 1; yms.forEach((ym) => ((CH.mine.pendM = CH.mine.pendM || {})[ym] = 1)); chSave(); throw e; }
  CH.upTs = Math.max(CH.upTs || 0, snap); chSave();
  if (UI.page === 'chat') chRender(); pushAfterUpload(snap);
}
async function chPoll(quiet) {
  const st = sst(); if (DEMO || !st.folderId || CH.busy || !EMAIL) return;
  CH.busy = true; hsSync().catch(() => {});
  try {
    if (CH.mine.pend) await chUpload();
    const files = await chList(st), cur = ymTs(Date.now()), prev = ymAdd(cur, -1), newest = {};
    for (const f of files) if (f.ym && (!newest[f.em] || f.ym > newest[f.em])) newest[f.em] = f.ym;
    let got = false; const before = CH.seen || 0, ids = new Set(files.map((f) => f.id));
    for (const f of files) {
      const c = CH.of[f.id];
      if (c && c.mod === f.mod) continue;
      if (!c && f.ym && f.ym < prev && f.ym !== newest[f.em] && !(CH.oldFrom && f.ym >= CH.oldFrom)) continue; // older month: only on demand
      const j = await chGet(f.id).catch(() => null); if (!j) continue;
      if (f.em === ME) {
        got = chTakeMine(j, f.ym) || got; CH.of[f.id] = Object.assign({ em: ME, ym: f.ym, mod: f.mod, own: 1 }, f.ym ? {} : { ids: (j.msgs || []).map((m) => m.id) });
        if (f.ym) { st.chatM = st.chatM || {}; if (!st.chatM[f.ym] || st.chatM[f.ym].id === f.id) st.chatM[f.ym] = { id: f.id, mod: f.mod }; sstSave(st); }
      } else { CH.of[f.id] = { em: f.em, ym: f.ym, mod: f.mod, j }; got = true; }
    }
    for (const id of Object.keys(CH.of)) if (!ids.has(id) && !/^old:/.test(id)) { delete CH.of[id]; got = true; } // file removed from Drive
    const kn = files.map((f) => ({ id: f.id, em: f.em, ym: f.ym })), knew = JSON.stringify(kn) !== JSON.stringify(CH.known || []); CH.known = kn;
    if (got) chRebuild();
    if (got) {
      const fresh = allMsgs().filter((m) => !m.mine && !(m.ai && m.from === ME) && m.ts > before && !m.rc);
      CH.seen = Math.max(before, ...allMsgs().map((m) => m.ts), 0);
      const looking = UI.page === 'chat' && !document.hidden;
      if (looking) CH.read = CH.seen;
      chSave();
      const tell = fresh.length && !looking && !quiet && !(pushOn() && PLAT === 'android');
      if (tell) await hsSync(true).catch(() => {}); // đợt 16: muted a moment ago on my other device?
      if (tell && !muteOf(ME)) { const m = fresh[fresh.length - 1]; notify(m.name, S().chatHide ? 'Có tin nhắn mới' : unmask(m.text || (m.files && m.files.length ? '📎 ' + m.files[0].name : '')).slice(0, 120), { chat: 1 }); }
      if (UI.page === 'chat') chRender(); else navBadge();
    } else if (knew) chSave();
  } catch (e) { if (e instanceof NeedSignin) { SY.need = true; syncUi(); } }
  finally { CH.busy = false; }
}
/* the newest month on Drive that is not loaded yet ('' = none): "Xem tin cũ hơn" loads it */
const chOlder = () => (CH.known || []).filter((f) => f.ym && !CH.of[f.id]).map((f) => f.ym).sort().pop() || '';
async function chLoadOld() {
  const ym = chOlder(); if (!ym || CH.oldBusy) return; CH.oldBusy = 1; chRender();
  try {
    CH.oldFrom = CH.oldFrom && CH.oldFrom < ym ? CH.oldFrom : ym;
    for (const f of (CH.known || []).filter((x) => x.ym === ym && !CH.of[x.id])) {
      const j = await chGet(f.id); if (!j) continue;
      if (f.em === ME) { chTakeMine(j); CH.of[f.id] = { em: ME, ym, mod: '', own: 1 }; } else CH.of[f.id] = { em: f.em, ym, mod: '', j };
    }
    chRebuild(); chSave();
  } catch (e) { toast(e instanceof NeedSignin ? 'Cần đăng nhập lại' : 'Chưa tải được tin cũ'); }
  finally { CH.oldBusy = 0; }
  const sc = $('#scroll'), h0 = sc ? sc.scrollHeight - sc.scrollTop : 0;
  chRender(); const s2 = $('#scroll'); if (s2 && CH.view === 'msg') s2.scrollTop = s2.scrollHeight - h0; // stay at the same message
}
const chOldBtn = () => { const ym = chOlder(); return ym ? '<button class="btn ghost wide chold" data-act="chOld"' + (CH.oldBusy ? ' disabled' : '') + '>' + (CH.oldBusy ? 'Đang tải…' : 'Xem tin cũ hơn · tháng ' + (+ym.slice(5)) + '/' + ym.slice(0, 4)) + '</button>' : ''; };
function chTick() { clearTimeout(CH.poll); const fast = UI.page === 'chat' && !document.hidden; CH.poll = setTimeout(() => { if (!document.hidden || PLAT === 'pc') chPoll(); chTick(); }, fast ? 12000 : 45000); }

async function chSend(text, files) {
  text = String(text || '').trim(); if (!text && !(files && files.length)) return;
  const m = { id: uid(), ts: Date.now(), text }; if (files && files.length) m.files = files;
  CH.mine.msgs.push(m); chMark(ymTs(m.ts)); CH.read = CH.seen = Math.max(CH.seen || 0, m.ts); chSave(); chRender(true);
  chUpload().catch(() => {});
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
    t = t.replace(new RegExp('(^|[^\\p{L}\\p{N}])' + reEsc(name) + '(?![\\p{L}\\p{N}])', 'giu'), '$1' + code); // đợt 14: no look-behind (old iPhones)
    const last = name.trim().split(/\s+/).pop(); // Vietnamese given name ("Bé An" → "An"), only when written with a capital
    if (last && last.length >= 2 && last !== name && /^\p{Lu}/u.test(last)) t = t.replace(new RegExp('(^|[^\\p{L}\\p{N}])' + reEsc(last) + '(?![\\p{L}\\p{N}])', 'gu'), '$1' + code);
  }
  return t;
}
function unmask(t) { t = String(t || ''); for (const { name, code } of nameMap()) t = t.replace(new RegExp('\\b' + code + '\\b', 'g'), name); return t; }
function gemFacts() {
  const rows = live('students').filter((s) => !s.off).map((s) => { const c = counts(s.id), p = live('packs').filter((x) => x.sid === s.id).sort((a, b) => (b.paid || '').localeCompare(a.paid || ''))[0]; return { ma: s.code, da_hoc: c.used, con_lai: c.left, tong_buoi_da_dong: c.total, ngay_dong_tien_gan_nhat: p && p.paid || '', so_buoi_cho_hoc_bu: makeups(s.id).length }; });
  const out = { hom_nay: today() + ' (' + WDL[new Date().getDay()] + ')', giao_vien_hoi: myName(), hoc_vien_cua_giao_vien_nay: rows, so_tep_trong_chat: allMsgs().reduce((n, m) => n + (m.files ? m.files.length : 0), 0) };
  if (S().gemMoney !== false) { // totals only: no names, nothing about who owes what
    const ym = today().slice(0, 7), tong = (m) => { const a = monthStats(m); return { hoc_phi_da_thu: a.priv, luong_trung_tam_theo_gio_day: a.ctr, buoi_da_day: a.taught }; };
    const op = owedParents(), oc = owedCenters();
    out.tien_tong = { thang_nay: Object.assign({ thang: ym }, tong(ym)), thang_truoc: Object.assign({ thang: ymAdd(ym, -1) }, tong(ymAdd(ym, -1))), luong_trung_tam_du_kien_thang_nay: live('centers').reduce((n, c) => n + centerPlan(c.id, ym).proj, 0), so_khoan_chua_thu: op.length + oc.length, tong_chua_thu: op.reduce((n, x) => n + x.amt, 0) + oc.reduce((n, x) => n + x.w.amt, 0) };
  }
  return out;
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
/* đợt 14: Gemini has its own section (Chat → Gemini), one private conversation per teacher. It is stored in the
   teacher's own gv file (collection gem), so it follows them to their other devices and the other teacher never
   sees it in the app (anyone with the Drive folder could still open the file). Gemini sees the masked numbers as
   before (gemFacts) and the last 20 turns of this private conversation, no longer the shared chat.
   "Gửi vào chat" copies one answer (and its question) into the shared chat as a Gemini card: { ai: 1, sh: 1, q }. */
const gmList = () => live('gem').sort((a, b) => a.ts - b.ts);
async function gmAsk(text, qid) {
  text = String(text || '').trim(); if (!text && !qid) return;
  if (!gKey()) return toast('Chưa có key Gemini. Dán key trong Cài đặt → Gemini.');
  if (CH.aiBusy) return toast('Gemini đang trả lời câu trước…');
  const qm = qid ? get('gem', qid) : { id: uid(), ts: Date.now(), text }; if (!qm) return;
  if (!qid) put('gem', qm);
  CH.aiBusy = true; chRender(true);
  try {
    await otherNames();
    const hist = gmList().filter((x) => x.ts <= qm.ts).slice(-20).map((x) => ({ role: x.ai ? 'model' : 'user', parts: [{ text: x.ai ? x.text || '' : mask(x.text || '') }] }));
    const merged = []; for (const h of hist) { const p = merged[merged.length - 1]; if (p && p.role === h.role) p.parts[0].text += '\n' + h.parts[0].text; else merged.push(h); }
    while (merged[0] && merged[0].role === 'model') merged.shift();
    const sys = 'Bạn là Gemini, trợ lý riêng của một giáo viên piano trong app "Dạy đàn" (anh Minh và em của Minh cùng dùng app; mỗi người có cuộc trò chuyện riêng với bạn). Người đang hỏi tên ' + myName() + '. Họ dạy đàn tại nhà học viên và ở trung tâm. ' +
      'Trả lời bằng tiếng Việt, thân thiện, ngắn gọn như nhắn tin, đúng trọng tâm; dùng gạch đầu dòng khi liệt kê. ' +
      'Bạn giỏi về dạy piano: giáo trình, bài tập, kỹ thuật, cách giữ học viên chăm tập, cách nói chuyện với phụ huynh, sắp xếp lịch dạy. Có thể tra web khi cần thông tin mới. ' +
      'Học viên được gọi bằng mã (HV + số). Không bao giờ đoán hay hỏi tên thật, địa chỉ, liên hệ của học viên; app tự đổi mã thành tên khi hiện cho giáo viên, nên cứ dùng đúng mã. ' +
      'Khi được hỏi báo cáo (ai sắp hết buổi, ai cần đóng tiền, ai chờ học bù, tổng số buổi...), chỉ dựa vào DỮ LIỆU bên dưới, tính toán cẩn thận, nói rõ nếu dữ liệu không đủ. Không bịa số. ' +
      'Nếu có mục tien_tong thì đó chỉ là các con số tổng của giáo viên đang hỏi (đơn vị đồng); bạn không biết ai đóng hay chưa đóng. ' +
      'Bạn không xem được tin nhắn chung, tệp, ghi chú buổi học hay Note riêng; nếu được hỏi về chúng, nói vậy. Bạn chỉ trò chuyện và báo cáo, không thay đổi được gì trong app.\n\nDỮ LIỆU (của giáo viên đang hỏi, cập nhật lúc này):\n' + JSON.stringify(gemFacts());
    const r = await gemCall(merged, sys);
    put('gem', { id: uid(), ts: Math.max(Date.now(), qm.ts + 1), ai: 1, re: qm.id, model: r.model, text: r.text.replace(/@gemini/gi, 'Gemini') });
  } catch (e) { toast(e.message); }
  finally { CH.aiBusy = false; chRender(true); }
}
function gmShare(id) {
  const a = get('gem', id); if (!a || a.del || !a.ai) return;
  const qm = a.re ? get('gem', a.re) : null;
  const m = { id: uid(), ts: Date.now(), ai: 1, sh: 1, q: qm && !qm.del ? String(qm.text || '').slice(0, 300) : '', text: a.text };
  CH.mine.msgs.push(m); chMark(ymTs(m.ts)); CH.read = CH.seen = Math.max(CH.seen || 0, m.ts); chSave(); chUpload().catch(() => {});
  put('gem', Object.assign({}, a, { sh: m.ts })); toast('Đã gửi vào chat'); chRender();
}
function gmView() {
  const L = gmList();
  let b = '<div class="gmintro">' + I.spark + '<span>Chỉ mình bạn thấy cuộc trò chuyện này trong app. Gemini chỉ thấy mã học viên (HV…) và các con số, không thấy tên, liên hệ, tin nhắn chung hay tệp. Bấm <b>Gửi vào chat</b> dưới câu trả lời để chia sẻ.</span></div>';
  if (!gKey()) b += '<div class="card gmkey"><b>Chưa có key Gemini trên máy này</b><div class="sub">Lấy key miễn phí ở aistudio.google.com (Get API key), rồi dán vào Cài đặt → Gemini.</div><button class="btn sm pri" data-act="goSettings">Mở Cài đặt</button></div>';
  let prev = null;
  L.forEach((m, i) => {
    const dt = new Date(m.ts);
    if (!prev || dt.toDateString() !== new Date(prev.ts).toDateString()) b += '<div class="ctime">' + (dt.toDateString() === new Date().toDateString() ? 'Hôm nay' : WD[dt.getDay()] + ', ' + dm(ymd(dt))) + ' · ' + hm(m.ts) + '</div>';
    if (m.ai) {
      const txt = unmask(m.text || ''), long = txt.length > 420 || (txt.match(/\n/g) || []).length > 7, open = CH.exp[m.id];
      b += '<div class="dm ai gm"><div class="aih">' + I.spark + '<b>Gemini</b><small>' + hm(m.ts) + '</small></div><div class="tx' + (long && !open ? ' fold' : '') + '">' + mdLite(txt) + '</div>' + (long ? '<button class="more" data-act="chExp" data-id="' + esc(m.id) + '">' + (open ? 'Thu gọn' : 'Xem thêm') + '</button>' : '') +
        '<div class="gma">' + (m.sh ? '<span class="sub">Đã gửi vào chat ' + hm(m.sh) + '</span><button class="btn sm ghost" data-act="gmShare" data-id="' + esc(m.id) + '">Gửi lại</button>' : '<button class="btn sm" data-act="gmShare" data-id="' + esc(m.id) + '">' + I.send + ' Gửi vào chat</button>') + '</div></div>';
    } else {
      const nx = L[i + 1], open = !nx || !nx.ai;
      b += '<div class="bm me first last"><div class="bc"><div class="bb">' + mdLite(m.text || '') + '</div></div></div>' + (open && !(CH.aiBusy && i === L.length - 1) ? '<div class="seen"><span>Chưa có trả lời</span><button class="btn sm ghost" data-act="gmRetry" data-id="' + esc(m.id) + '">Hỏi lại</button></div>' : '');
    }
    prev = m;
  });
  if (CH.aiBusy) b += '<div class="dm ai gm"><div class="aih">' + I.spark + '<b>Gemini</b></div><div class="tx sub">Đang nghĩ…</div></div>';
  if (!L.length) b += '<div class="none">Hỏi Gemini bất cứ gì về dạy đàn, hoặc nhờ báo cáo, ví dụ: "tuần này ai sắp hết buổi?"</div>';
  else b += '<div class="gmclr"><button class="btn sm ghost" data-act="gmClear">Xoá cuộc trò chuyện</button></div>';
  const comp = '<div class="comp gmc"><textarea id="gmIn" rows="1" placeholder="Hỏi Gemini…"></textarea><button class="ic send" data-act="gmSend" title="Hỏi">' + I.send + '</button></div>';
  return { body: '<div class="msgs" id="msgs">' + b + '</div>', after: comp };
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
    CH.mine.push = Object.assign({}, CH.mine.push, { [id]: { t, p: PLAT, u: Date.now() } }); CH.mine.pushHide = hide; chMark(); chSave(); chUpload().catch(() => {});
    localStorage.setItem('dd.pushid.' + ME, id);
    return true;
  } catch (e) { toast(e.message || String(e)); return false; }
}
async function pushOff() {
  const id = localStorage.getItem('dd.pushid.' + ME); localStorage.removeItem('dd.push.' + ME);
  if (id && CH.mine.push && CH.mine.push[id] && !CH.mine.push[id].del) { CH.mine.push = Object.assign({}, CH.mine.push, { [id]: { del: 1, u: Date.now() } }); chMark(); /* đợt 11: a mark, so my other device does not bring it back */ chSave(); chUpload().catch(() => {}); }
}
/* after my chat file reached Drive: notify the other teacher's devices about my new messages (and Gemini answers I shared).
   This runs on every device that sends, whether or not that device can receive push itself (an iPhone below iOS 16.4
   cannot receive, but it still sends). đợt 14: the outcome is kept (dd.pushlast.<ME>) and shown in Cài đặt → Chat. */
const pushLast = () => { try { return JSON.parse(localStorage.getItem('dd.pushlast.' + ME) || 'null'); } catch { return null; } };
const pushLastSet = (o) => localStorage.setItem('dd.pushlast.' + ME, JSON.stringify(Object.assign({ ts: Date.now() }, o)));
async function pushAfterUpload(snap) {
  const c = PCFG(); if (!c || !c.url || DEMO) return;
  const from = CH.pushTs || 0; CH.pushTs = Math.max(from, snap); localStorage.setItem('dd.pusht.' + ME, String(CH.pushTs));
  const fresh = CH.mine.msgs.filter((m) => m.ts > from && m.ts <= snap && (!m.ai || m.sh) && !m.rc); if (!fresh.length) return;
  const last = fresh[fresh.length - 1], prev = last.ai ? 'Gemini: ' + unmask(last.text || '').replace(/\s+/g, ' ').slice(0, 100) : unmask(last.text || (last.files && last.files.length ? '📎 ' + last.files[0].name : '')).slice(0, 120);
  const people = Object.values(CH.others || {});
  if (!people.length) return pushLastSet({ ok: 0, why: 'none', who: '' });
  await hsSync(true).catch(() => {}); // đợt 16: the newest mute setting of the other teacher
  for (const f of people) {
    const who = pName(f.email), toks = Object.values(f.push || {}).filter((x) => x && x.t && Date.now() - (x.u || 0) < 60 * 864e5).map((x) => x.t).slice(0, 8);
    if (!toks.length) { pushLastSet({ ok: 0, why: 'notok', who }); continue; }
    if (muteOf(f.email)) { pushLastSet({ ok: 1, why: 'mute', who }); continue; } // no bell while they muted chat; the message itself still arrives
    try {
      const tk = await AUTH.token(false);
      const r = await fetch(c.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk }, body: JSON.stringify({ to: toks, title: myName(), body: f.pushHide ? 'Có tin nhắn mới' : (fresh.length > 1 ? '(' + fresh.length + ' tin) ' : '') + prev, link: PLAT === 'web' ? location.origin + location.pathname + '?go=chat' : '' }) });
      const txt = await r.text().catch(() => ''); let j = null; try { j = JSON.parse(txt); } catch { /* plain text */ }
      if (r.ok && j && j.sent > 0) pushLastSet({ ok: 1, who, sent: j.sent, n: toks.length });
      else pushLastSet({ ok: 0, who, n: toks.length, code: r.status, why: r.ok ? 'fcm' : r.status === 403 || r.status === 401 ? 'deny' : 'worker', err: String((j && (j.err || j.error)) || txt || '').slice(0, 80) });
    } catch (e) { pushLastSet({ ok: 0, who, n: toks.length, why: e instanceof NeedSignin ? 'signin' : 'net', err: String(e && e.message || e).slice(0, 80) }); /* the app's own polling still brings the message */ }
  }
}
/* đợt 14: Cài đặt → Chat status. Line 1: can this device receive push, and is it registered (and why not).
   Line 2: the last push this device sent, ok or the error, in plain words. */
function iosVer() { const m = /(?:iPhone|iPad|iPod).*? OS (\d+)(?:_(\d+))?/.exec(navigator.userAgent || ''); return m ? [+m[1], +(m[2] || 0)] : null; }
function pushStatus() {
  const c = PCFG(), id = localStorage.getItem('dd.pushid.' + ME), me = id && CH.mine && CH.mine.push && CH.mine.push[id], reg = me && me.t && !me.del;
  let l1;
  if (!c || !c.url) l1 = 'Bản này chưa bật thông báo đẩy.';
  else if (PLAT === 'pc') l1 = 'PC không cần thông báo đẩy: app dưới khay tự báo tin mới.';
  else if (PLAT === 'web' && !('PushManager' in window && 'serviceWorker' in navigator)) { const v = iosVer(); l1 = v && (v[0] < 16 || (v[0] === 16 && v[1] < 4)) ? 'Máy này không nhận được thông báo đẩy: iPhone đang chạy iOS ' + v[0] + '.' + v[1] + ', cần iOS 16.4 trở lên. Tin bạn gửi vẫn báo sang máy kia.' : v && !navigator.standalone ? 'Muốn nhận thông báo đẩy trên iPhone: mở app từ biểu tượng ở màn hình chính (Chia sẻ → Thêm vào MH chính), không mở trong Safari.' : 'Trình duyệt này không nhận được thông báo đẩy. Tin bạn gửi vẫn báo sang máy kia.'; }
  else if (PLAT === 'android' && !(window.DDCap && DDCap.Push)) l1 = 'Bản Android này chưa có thông báo đẩy. Cập nhật app rồi tick lại.';
  else if (!pushOn()) l1 = 'Chưa nhận thông báo đẩy trên máy này: tick ô ở trên.';
  else if (!reg) l1 = 'Đã tick nhưng máy này chưa đăng ký xong. Bỏ tick rồi tick lại' + (PLAT === 'android' ? ' (cần làm lại sau khi cập nhật lên bản 23 trở lên).' : '.');
  else l1 = 'Máy này đã đăng ký nhận thông báo đẩy (' + dm(ymd(new Date(me.u))) + ' ' + hm(me.u) + ').';
  const L = pushLast(); let l2 = 'Chưa gửi thông báo nào từ máy này.';
  if (L) {
    const at = dm(ymd(new Date(L.ts))) + ' ' + hm(L.ts) + ': ', who = esc(L.who || 'người kia');
    l2 = 'Lần gửi gần nhất ' + at + (L.why === 'mute' ? who + ' đang tắt thông báo tin nhắn nên máy không reo; tin vẫn tới trong app.' : L.ok ? 'đã báo tới ' + L.sent + ' máy của ' + who + '.' :
      L.why === 'none' ? 'chưa có ai khác trong chat.' :
      L.why === 'notok' ? who + ' chưa bật thông báo đẩy trên máy nào, nên không gửi được.' :
      L.why === 'deny' ? 'bị máy chủ thông báo từ chối (lỗi ' + L.code + '). Cần dán lại mã worker.js mới lên Cloudflare, và kiểm tra Gmail của bạn có trong PUSH_EMAILS.' :
      L.why === 'fcm' ? 'máy chủ nhận nhưng Firebase không giao được tới máy nào của ' + who + ' (có thể máy đó cần tick lại).' :
      L.why === 'signin' ? 'chưa gửi được vì cần đăng nhập Google lại.' :
      L.why === 'net' ? 'không kết nối được máy chủ thông báo' + (L.err ? ' (' + esc(L.err) + ')' : '') + '.' :
      'máy chủ thông báo báo lỗi ' + (L.code || '') + (L.err ? ' (' + esc(L.err) + ')' : '') + '.');
  }
  return '<div class="pstat"><div><b>Máy này:</b> ' + l1 + '</div><div' + (L && !L.ok && L.why !== 'none' ? ' class="bad"' : '') + '><b>Gửi đi:</b> ' + l2 + '</div></div>';
}

/* ---------- chat view (Messenger style) ---------- */
function mdLite(t) { return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|\n)[*-] /g, '$1• ').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/@Gemini/gi, '<span class="at">@Gemini</span>').replace(/\n/g, '<br>'); }
function fileChip(f, m) {
  if (f.del) return '<div class="cfile gone"><span class="fi">' + I.file + '</span><span><b>Tệp đã xoá</b><small>' + esc(f.name) + '</small></span></div>'; // đợt 14
  const img = /^image\//.test(f.mime || '') && f.size < 8e6, own = m && m.mine && !m.ai; // đợt 14: only my own files can be deleted (⋯, long-press, right-click)
  const a = '<a class="cfile" draggable="false" href="' + esc(f.link) + '" target="_blank" rel="noopener"' + (own ? ' data-own="1"' : '') + (m ? ' data-m="' + esc(m.id) + '" data-f="' + esc(f.id) + '"' : '') + '>' + (img ? '<img draggable="false" data-img="' + esc(f.id) + '" alt="">' : '<span class="fi">' + I.file + '</span>') + '<span><b>' + esc(f.name) + '</b><small>' + kb(f.size || 0) + '</small></span></a>';
  return own ? '<div class="cfw">' + a + '<button class="ic sm cfx" data-act="chFileMenu" data-m="' + esc(m.id) + '" data-f="' + esc(f.id) + '" title="Xoá tệp" aria-label="Tuỳ chọn tệp">' + I.more + '</button></div>' : a;
}
/* đợt 14: delete one of my chat files. The Drive file goes to the trash (Drive empties it after 30 days); the message
   keeps a grey "Tệp đã xoá" line. The edit carries e (time), so my other device's older copy does not bring it back. */
async function chDelFile(mid, fid) {
  const m = CH.mine.msgs.find((x) => x.id === mid), f = m && (m.files || []).find((x) => x.id === fid);
  if (!f || f.del || !(await chTrash(fid))) return;
  const now = Date.now();
  m.files = m.files.map((x) => (x.id === fid ? Object.assign({}, x, { del: now }) : x)); m.e = now;
  chMark(ymTs(m.ts)); chSave(); chUpload().catch(() => {}); toast('Đã xoá tệp'); chRender();
}
const PCOL = ['#2f6fe0', '#c2410c', '#0f766e', '#9333ea', '#be123c', '#4d7c0f'];
const pcol = (s) => { let h = 0; for (const c of String(s || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PCOL[h % PCOL.length]; };
const hm = (ts) => new Date(ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
CH.exp = CH.exp || {};
function viewChat() {
  const ms = allMsgs();
  const oth = Object.values(CH.others || {}).map((f) => ({ em: f.email, ts: Math.max(0, ...(f.msgs || []).map((m) => m.ts)) })).sort((a, b) => b.ts - a.ts)[0], mu = muteOf(ME);
  const hdr = { title: 'Chat', tcls: 'cht', lead: oth ? ava(oth.em, pName(oth.em), ' hdp', true) : '', right: '<button class="ic' + (mu ? ' muted' : '') + '" data-act="chatMenu" title="' + (mu ? 'Đang tắt thông báo ' + muteTx(mu) : 'Tuỳ chọn chat') + '">' + (mu ? I.belloff : I.more) + '</button>' };
  const tabs = '<div class="seg sm chseg">' + [['msg', 'Tin nhắn'], ['files', 'Tệp'], ['gem', 'Gemini']].map(([k, l]) => '<button class="' + (CH.view === k ? 'on' : '') + '" data-act="chView" data-v="' + k + '">' + l + '</button>').join('') + '</div>';
  if (CH.view === 'gem') return Object.assign(hdr, { mid: tabs, cls: 'chatsc' }, gmView()); // đợt 14
  if (CH.view === 'files') {
    const fs = []; ms.forEach((m) => (m.files || []).forEach((f) => { if (!f.del) fs.push({ f, m }); }));
    return Object.assign(hdr, { mid: tabs, body: (fs.reverse().map(({ f, m }) => '<div class="frow" data-mid="' + esc(m.id) + '">' + fileChip(f, m) + '<div class="sub">' + esc(m.name) + ' · ' + new Date(m.ts).toLocaleString('vi-VN') + '</div></div>').join('') || '<div class="none">Chưa có tệp nào.</div>') + chOldBtn() });
  }
  // Messenger style: my bubbles right, theirs left with a small avatar, Gemini its own card; "Đã xem" under my last message
  const av = (m, cls) => ava(m.from, m.name, cls, !cls);
  const all = ms, k0 = chFrom(ms); CH.hid = k0; const vis = ms.slice(k0);
  const rcTx = (m) => (m.mine ? 'Bạn' : esc(m.by)) + ' đã thu hồi một tin nhắn';
  const smile = (m) => '<button class="ic sm msm" data-act="msgMenu" data-m="' + esc(m.id) + '" title="Cảm xúc, tuỳ chọn">' + I.smile + '</button>';
  const others = Object.values(CH.others || {});
  const myLast = vis.filter((m) => m.mine).slice(-1)[0];
  let b = '', prev = null;
  vis.forEach((m, i) => {
    const dt = new Date(m.ts), pdt = prev ? new Date(prev.ts) : null;
    if (!prev || dt.toDateString() !== pdt.toDateString()) b += '<div class="ctime">' + (dt.toDateString() === new Date().toDateString() ? 'Hôm nay' : WD[dt.getDay()] + ', ' + dm(ymd(dt))) + ' · ' + hm(m.ts) + '</div>';
    else if (m.ts - prev.ts > 20 * 60e3) b += '<div class="ctime">' + hm(m.ts) + '</div>';
    const gap = !prev || m.ts - prev.ts > 20 * 60e3 || dt.toDateString() !== pdt.toDateString();
    if (m.ai) {
      const txt = unmask(m.text || ''), long = txt.length > 420 || (txt.match(/\n/g) || []).length > 7, open = CH.exp[m.id];
      b += '<div class="dm ai" data-mid="' + esc(m.id) + '"><div class="aih">' + I.spark + '<b>Gemini</b><small>' + (m.sh ? esc(m.by) + ' gửi · ' : '') + hm(m.ts) + '</small></div>' + (m.q ? '<div class="gmq">' + esc(m.by) + ' hỏi: ' + esc(unmask(m.q)) + '</div>' : '') + '<div class="tx' + (long && !open ? ' fold' : '') + '">' + mdLite(txt) + '</div>' + (long ? '<button class="more" data-act="chExp" data-id="' + esc(m.id) + '">' + (open ? 'Thu gọn' : 'Xem thêm') + '</button>' : '') + rxChip(m.id) + smile(m) + '</div>';
      prev = m; return;
    }
    const nx = vis[i + 1];
    const first = gap || !prev || prev.ai || prev.from !== m.from || m.ts - prev.ts > 5 * 60e3;
    const last = !nx || nx.ai || nx.from !== m.from || nx.ts - m.ts > 5 * 60e3 || new Date(nx.ts).toDateString() !== dt.toDateString() || nx.ts - m.ts > 20 * 60e3;
    const body = m.rc ? '<div class="bb rc">' + rcTx(m) + '</div>' : (m.text ? '<div class="bb" title="' + hm(m.ts) + '">' + mdLite(m.text) + '</div>' : '') + (m.files || []).map((f) => fileChip(f, m)).join('') + rxChip(m.id);
    const mid = m.rc ? '' : ' data-mid="' + esc(m.id) + '"', sm = m.rc ? '' : smile(m);
    if (m.mine) b += '<div class="bm me' + (first ? ' first' : '') + (last ? ' last' : '') + '">' + sm + '<div class="bc"' + mid + '>' + body + '</div></div>';
    else b += '<div class="bm them' + (first ? ' first' : '') + (last ? ' last' : '') + '">' + (last ? av(m) : '<span class="av sp"></span>') + '<div class="bc"' + mid + '>' + (first ? '<button class="nmx" data-act="prof" data-e="' + esc(m.from) + '">' + esc(m.name) + '</button>' : '') + body + '</div>' + sm + '</div>';
    if (myLast && m.id === myLast.id) {
      const seenBy = others.filter((f) => (f.readTs || 0) >= m.ts);
      b += '<div class="seen">' + (!DEMO && m.ts > (CH.upTs || 0) ? '<span>Đang gửi…</span>' : seenBy.length ? seenBy.map((f) => av({ from: f.email, name: pName(f.email) }, ' xs')).join('') + '<span>Đã xem</span>' : '<span>Đã gửi</span>') + '</div>';
    }
    prev = m;
  });
  if (CH.aiBusy) b += '<div class="dm ai"><div class="aih">' + I.spark + '<b>Gemini</b></div><div class="tx sub">Đang nghĩ…</div></div>';
  // đợt 16: after "Làm sạch trang chat" the older messages wait behind this line (pull down, or press it)
  const oldB = k0 ? '<div class="clnl"><span>' + esc(pName(bossEm())) + ' đã làm sạch trang chat</span><button class="btn ghost" data-act="chOlderMore">Kéo xuống để xem tin cũ</button></div>' : chOldBtn();
  b = '<div id="pullBar"></div>' + oldB + b; // đợt 11: older months on demand
  if (all.length && !vis.length) b += '<div class="none">Trang mới. Nhắn tin tiếp ở dưới.</div>';
  if (!all.length) b = chOldBtn() + '<div class="none">Nhắn cho nhau ở đây. Muốn hỏi AI thì mở mục <b>Gemini</b> ở trên: đó là cuộc trò chuyện riêng của bạn.</div>';
  const comp = (mu ? '<div class="mutebar">' + I.belloff + '<span class="grow">Đã tắt thông báo ' + muteTx(mu) + '</span><button class="btn sm" data-act="muteOff">Bật lại</button></div>' : '') + '<div class="comp"><button class="ic" data-act="chFile" title="Gửi tệp">' + I.clip + '</button><textarea id="chIn" rows="1" placeholder="Nhắn tin…"></textarea><button class="ic send" data-act="chSend" title="Gửi">' + I.send + '</button><input type="file" id="chPick" multiple hidden></div>';
  return Object.assign(hdr, { mid: tabs, cls: 'chatsc', body: '<div class="msgs" id="msgs">' + b + '</div>', after: comp });
}
function chRender(bottom) {
  if (UI.page !== 'chat' || !$('#app')) return navBadge();
  if (sheetOpen()) return;
  const keep = $('#chIn') ? $('#chIn').value : '', keepG = $('#gmIn') ? $('#gmIn').value : null;
  const el = $('#scroll'); const atEnd = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  rerender(); if ($('#chIn')) $('#chIn').value = keep; if ($('#gmIn') && keepG !== null) $('#gmIn').value = keepG;
  if (bottom || atEnd) { const s = $('#scroll'); if (s) s.scrollTop = s.scrollHeight; }
}
function chAfterRender() {
  if (UI.page !== 'chat') return;
  CH.read = Math.max(CH.read || 0, CH.seen || 0, ...allMsgs().map((m) => m.ts)); chSave(); navBadge();
  if (!document.hidden && CH.view === 'msg') { const r = Math.max(0, ...allMsgs().filter((m) => !m.mine && !m.ai && m.from !== ME).map((m) => m.ts)); if (r > (CH.mine.readTs || 0)) { CH.mine.readTs = r; chMark(); chSave(); clearTimeout(chAfterRender.t); chAfterRender.t = setTimeout(() => chUpload().catch(() => {}), 1500); } }
  document.querySelectorAll('img[data-img]').forEach((im) => { const f = allMsgs().flatMap((m) => m.files || []).find((x) => x.id === im.dataset.img); if (f && !DEMO) imgUrl(f).then((u) => (im.src = u)).catch(() => im.replaceWith('🖼')); else im.replaceWith('🖼'); });
  const pick = $('#chPick'); if (pick) pick.onchange = () => { if (pick.files.length) chAttach([...pick.files]); pick.value = ''; };
  const ta = $('#chIn'); if (ta) { ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && PLAT !== 'android') { e.preventDefault(); ACT.chSend(); } }; ta.oninput = () => { ta.style.height = 'auto'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; }; }
  const tg = $('#gmIn'); if (tg) { if (CH.gmDraft) { tg.value = CH.gmDraft; CH.gmDraft = ''; tg.focus(); } tg.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && PLAT !== 'android') { e.preventDefault(); ACT.gmSend(); } }; tg.oninput = () => { tg.style.height = 'auto'; tg.style.height = Math.min(140, tg.scrollHeight) + 'px'; }; }
  chFileHold(); chPull();
}
/* đợt 14: long-press (phone) or right-click (PC) on one of my files opens the same menu as ⋯ */
function chFileHold() {
  const box = $('#scroll'); if (!box || box.dataset.hold) return; box.dataset.hold = '1';
  let tm = 0, x0 = 0, y0 = 0, fired = false;
  // đợt 16: any message, not only my files; draggable=false on files, because a tablet turns a long-press on a link into dragging it
  const at = (e) => { if (e.target.closest('button,input,textarea')) return null; const a = e.target.closest('a.cfile[data-m]'); if (a) return { m: a.dataset.m, f: a.dataset.f }; const b = e.target.closest('[data-mid]'); return b ? { m: b.dataset.mid } : null; };
  const open = (a) => msgMenu(a.m, a.f);
  box.addEventListener('pointerdown', (e) => { const a = at(e); fired = false; clearTimeout(tm); if (!a || e.button > 0 || (e.pointerType === 'mouse' && !a.f)) return; /* with a mouse, holding on text selects it */ x0 = e.clientX; y0 = e.clientY; tm = setTimeout(() => { fired = true; topTap.lp = 1; open(a); }, 550); });
  box.addEventListener('pointermove', (e) => { if (Math.abs(e.clientX - x0) + Math.abs(e.clientY - y0) > 10) clearTimeout(tm); });
  ['pointerup', 'pointercancel', 'scroll'].forEach((ev) => box.addEventListener(ev, () => clearTimeout(tm), true));
  box.addEventListener('click', (e) => { if (fired) { e.preventDefault(); e.stopPropagation(); fired = false; topTap.at = 0; } }, true);
  box.addEventListener('pointercancel', () => { topTap.lp = 0; });
  box.addEventListener('contextmenu', (e) => { const a = at(e); if (!a) return; e.preventDefault(); clearTimeout(tm); if (!fired) { fired = true; open(a); } });
}
function navBadge() {
  const one = (t, n) => document.querySelectorAll('.nav [data-t="' + t + '"] .badge').forEach((b) => { b.textContent = n > 9 ? '9+' : n; b.classList.toggle('hide', !n); });
  const n = unread(); one('chat', n);
  if (D) { try { one('stu', mkWaiting().length); one('tien', owedCount()); } catch { /* */ } }
  try { if (navigator.setAppBadge) n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } catch { /* */ } }
Object.assign(ACT, {
  chOld: () => chLoadOld(),
  chView: (d) => { CH.view = d.v; render(); if (d.v !== 'files') { const s = $('#scroll'); if (s) s.scrollTop = s.scrollHeight; } },
  chExp: (d) => { CH.exp[d.id] = !CH.exp[d.id]; rerender(); },
  chSend: () => {
    const i = $('#chIn'); if (!i) return; const v = i.value;
    // đợt 14: Gemini is no longer in the shared chat; a message with @Gemini goes to the private Gemini section instead
    if (/@gemini\b/i.test(v)) { CH.view = 'gem'; CH.gmDraft = v.replace(/@gemini\b[:,]?\s*/gi, '').trim(); render(); toast('Hỏi Gemini ở đây. Chỉ bạn thấy, bấm Gửi vào chat nếu muốn chia sẻ.'); return; }
    i.value = ''; i.style.height = 'auto'; chSend(v);
  },
  gmSend: () => { const i = $('#gmIn'); if (!i || !i.value.trim()) return; const v = i.value; if (!gKey()) return toast('Chưa có key Gemini. Dán key trong Cài đặt → Gemini.'); if (CH.aiBusy) return toast('Gemini đang trả lời câu trước…'); i.value = ''; i.style.height = 'auto'; gmAsk(v); },
  gmRetry: (d) => gmAsk('', d.id),
  gmShare: (d) => gmShare(d.id),
  gmClear: () => askYes('<h3>Xoá cuộc trò chuyện với Gemini?</h3><p class="sub">Xoá trên mọi máy của bạn. Những câu đã gửi vào chat chung vẫn giữ.</p>', 'Xoá', () => { gmList().forEach((x) => del('gem', x.id)); chRender(); }, 1),
  chFileMenu: (d) => msgMenu(d.m, d.f),
  chDelAsk: (d) => { const m = CH.mine.msgs.find((x) => x.id === d.m), f = m && (m.files || []).find((x) => x.id === d.f); if (!f) return; askYes('<h3>Xoá tệp "' + esc(f.name) + '"?</h3><p class="sub">Tệp bị xoá khỏi Drive (vào thùng rác Drive), cả hai người không mở được nữa. Tin nhắn vẫn còn, ghi "Tệp đã xoá".</p>', 'Xoá tệp', () => chDelFile(d.m, d.f), 1, 2); },
  chFile: () => $('#chPick') && $('#chPick').click(),
  gKeySave: async () => { const v = $('#gKey').value.trim(); if (!v) return toast('Dán key trước.'); try { const ms = await gemModels(v); if (!ms.length) throw new Error('Key này không dùng được model Gemini nào.'); localStorage.setItem('dd.gkey.' + EMAIL, v); localStorage.setItem('dd.gmodel', ms[0]); toast('Đã lưu key · ' + ms[0]); rerender(); } catch (e) { toast(e.message); } },
  gKeyDel: () => askYes('<h3>Xoá key Gemini khỏi máy này?</h3>', 'Xoá', () => { localStorage.removeItem('dd.gkey.' + EMAIL); localStorage.removeItem('dd.gmodel'); }, 1),
  gModel: async () => { try { const ms = await gemModels(gKey()); openSheet(hd('Chọn model Gemini') + '<div class="menu">' + ms.map((m) => '<button class="btn" data-act="gPick" data-m="' + esc(m) + '">' + esc(m) + (m === localStorage.getItem('dd.gmodel') ? ' ✓' : '') + '</button>').join('') + '</div>'); } catch (e) { toast(e.message); } },
  pushTg: () => { if (pushOn()) { pushOff(); toast('Đã tắt thông báo đẩy'); } else { localStorage.setItem('dd.push.' + ME, '1'); pushRegister().then((ok) => { if (ok) toast('Đã bật thông báo đẩy'); else localStorage.removeItem('dd.push.' + ME); rerender(); }); } rerender(); },
  gPick: (d) => { localStorage.setItem('dd.gmodel', d.m); closeSheet(false); toast('Dùng ' + d.m); },
});
function chatSettings() {
  const s = S();
  return '<div class="card"><b>Chat</b><div class="sub">Tên và hình của bạn: Hồ sơ của tôi, ở trên.</div><label>Tắt thông báo tin nhắn một lúc</label>' + muteBox() + '<label class="chk"><input type="checkbox" ' + (s.chatHide ? 'checked' : '') + ' data-set="chatHide"> Thông báo chỉ ghi "Có tin nhắn mới" (ẩn nội dung)</label><div class="sub">' +
    (pushOn() ? 'Thông báo đẩy đang bật: tin mới báo cả khi app đã tắt.' : PLAT === 'web' ? 'Trên iPhone, tin mới hiện khi mở app (chưa có thông báo đẩy).' : PLAT === 'pc' ? 'Trên PC, app báo tin mới khi đang mở hoặc nằm dưới khay.' : 'Trên Android, app báo tin mới khi đang mở hoặc vừa dùng gần đây.') + '</div>' +
    (pushReady() ? '<label class="chk"><input type="checkbox" id="pushTg" ' + (pushOn() ? 'checked' : '') + ' data-act="pushTg"> Thông báo đẩy khi app đã tắt (Firebase)</label>' : '') + pushStatus() + '</div>' +
    '<div class="card"><b>Gemini</b><div class="sub">' + (gKey() ? 'Đã có key trên máy này ●●●●' + esc(gKey().slice(-4)) + (localStorage.getItem('dd.gmodel') ? ' · ' + esc(localStorage.getItem('dd.gmodel')) : '') : 'Chưa có key. Lấy key miễn phí ở aistudio.google.com (Get API key) rồi dán vào đây.') + '</div>' +
    '<label>Key Gemini (chỉ lưu trên máy này)</label><div class="row"><input class="grow" id="gKey" type="password" placeholder="●●●●●●●●" autocomplete="off"><button class="btn sm" data-act="gKeySave">Lưu</button></div>' +
    (gKey() ? '<div class="foot fl"><button class="btn sm" data-act="gModel">Chọn model</button><button class="btn sm" data-act="gKeyDel">Xoá key</button></div>' : '') +
    '<label class="chk"><input type="checkbox" ' + (s.gemMoney !== false ? 'checked' : '') + ' data-set="gemMoney"> Cho Gemini đọc tổng tiền của tôi (chỉ con số tổng)</label>' +
    '<div class="sub">Hỏi Gemini ở Chat → Gemini: cuộc trò chuyện riêng của bạn, người kia không thấy trong app. Gemini chỉ thấy mã học viên (HV…), số buổi đã học / còn lại, ngày đóng tiền và số tệp' + (s.gemMoney !== false ? ', cùng tổng tiền tháng này và tháng trước (học phí đã thu, lương trung tâm, tổng chưa thu, không có tên và không biết ai nợ)' : '') + '. Không thấy tên thật, địa chỉ, liên hệ, nhận xét, ghi chú, Note riêng hay nội dung tệp.</div></div>';
}

/* ---------- đợt 16: profiles, roles, mute, clean page ----------
   One small file per teacher in the shared folder, hoso-<email>.json, written only by that teacher's own app:
     prof  { name, bio, img (256 px JPEG data URL), u }     what the person writes about themselves
     mute  { until, u }                                      no chat notices until that moment (ms; MUTE_ON = until turned on again)
     roles { "<email>": { t, u } }, clean { ts, u }          read ONLY from the boss's file (see bossEm)
   The boss is the Google account that owns the shared Drive folder, so the other teacher's app cannot take the role:
   whatever it writes goes into its own file, where roles and clean are ignored.
   Merging between one person's devices: per section (per person for roles) the newest u wins; a device that finds its own
   newer section missing on Drive writes it again. App versions before 16 never touch these files. Gemini gets nothing of this. */
const HS = { mine: null, of: {}, others: {}, owner: null, pend: 0, at: 0, q: null };
const MUTE_ON = 9e15;
const hsKey = () => key('hoso');
const hsFile = () => 'hoso-' + ME + '.json';
const lc = (s) => String(s || '').toLowerCase();
const newer = (a, b) => ((+(b && b.u) || 0) > (+(a && a.u) || 0) ? b : a || b || {});
function hsMerge(a, b) { a = a || {}; b = b || {}; return Object.assign({}, a, b, { v: 1, prof: newer(a.prof, b.prof), mute: newer(a.mute, b.mute), clean: newer(a.clean, b.clean), roles: pushMerge(a.roles, b.roles) }); }
/* does a hold something newer than b? (then Drive still needs it) */
function hsAhead(a, b) { const n = (x, y) => (+(x && x.u) || 0) > (+(y && y.u) || 0); b = b || {}; return n(a.prof, b.prof) || n(a.mute, b.mute) || n(a.clean, b.clean) || Object.keys(a.roles || {}).some((e) => n(a.roles[e], (b.roles || {})[e])); }
function hsLoad() {
  let c = {}; try { c = JSON.parse(localStorage.getItem(hsKey()) || 'null') || {}; } catch { c = {}; }
  HS.mine = hsMerge(c.mine, null); HS.mine.email = ME; HS.of = c.of || {}; HS.owner = c.owner || null; HS.pend = c.pend || 0; HS.at = 0; HS.own1 = '';
  hsRebuild(); muteTimer();
}
function hsSave() { try { localStorage.setItem(hsKey(), JSON.stringify({ mine: HS.mine, of: HS.of, owner: HS.owner, pend: HS.pend })); } catch { toast('Máy đầy bộ nhớ, chưa lưu được hồ sơ.'); } }
function hsRebuild() { const by = {}; for (const f of Object.values(HS.of)) if (f && f.j && f.em !== ME) by[f.em] = hsMerge(by[f.em], f.j); HS.others = by; }
const hsOf = (em) => (lc(em) === lc(ME) ? HS.mine : HS.others[em] || HS.others[Object.keys(HS.others).find((e) => lc(e) === lc(em))]) || {};
const bossEm = () => (DEMO ? ME : (HS.owner && HS.owner.f === sst().folderId && HS.owner.em) || '');
const amBoss = () => !!bossEm() && lc(bossEm()) === lc(ME);
const roleOf = (em) => { const b = bossEm(); if (!b) return ''; const r = (hsOf(b).roles || {})[lc(em)]; return r && r.u ? String(r.t || '').slice(0, 24) : lc(em) === lc(b) ? 'Boss' : 'Slave'; };
const cleanTs = () => { const b = bossEm(); return b ? +((hsOf(b).clean || {}).ts) || 0 : 0; };
const pName = (em) => (lc(em) === lc(ME) ? myName() : (hsOf(em).prof || {}).name || ((CH.others || {})[em] || {}).name || em);
/* change one of my sections: k = prof | mute | clean, or a role (k = roles, em) */
function hsSet(k, v, em) {
  const old = (em ? (HS.mine.roles || {})[em] : HS.mine[k]) || {}, r = Object.assign({}, v, { u: Math.max(Date.now(), (+old.u || 0) + 1) });
  if (em) HS.mine.roles = Object.assign({}, HS.mine.roles, { [em]: r }); else HS.mine[k] = r;
  HS.pend = 1; hsSave(); return hsSync(true).catch(() => {});
}
/* runs one at a time; without force at most every 40 s (chat polls every 12 s) */
function hsSync(force) { HS.q = (HS.q || Promise.resolve()).catch(() => {}).then(() => hsSync1(force)); return HS.q; }
async function hsSync1(force) {
  const st = sst(), me = ME; if (DEMO || !EMAIL || !st.folderId) return;
  if (!force && !HS.pend && Date.now() - HS.at < 40000) return;
  if (HS.own1 !== st.folderId) { // who owns the shared folder (asked once per start)
    try { const o = await api('files/' + st.folderId + '?fields=owners(emailAddress)&supportsAllDrives=true'), em = o.owners && o.owners[0] && o.owners[0].emailAddress; if (ME !== me) return; if (em) { HS.owner = { f: st.folderId, em }; HS.own1 = st.folderId; hsSave(); } } catch (e) { if (e instanceof NeedSignin) throw e; }
  }
  const r = await api('files?q=' + q("'" + st.folderId + "' in parents and name contains 'hoso-' and trashed=false") + '&fields=files(id,name,modifiedTime)&pageSize=100' + ALL);
  if (ME !== me) return;
  const ids = new Set(), mineIds = [], before = hsSig(); let seen = null;
  for (const f of r.files || []) {
    const m = /^hoso-(.+)\.json$/.exec(f.name || ''); if (!m) continue; ids.add(f.id);
    let c = HS.of[f.id];
    if (!c || c.mod !== f.modifiedTime) { const j = await chGet(f.id); if (ME !== me) return; if (!j) continue; c = HS.of[f.id] = { em: m[1], mod: f.modifiedTime, j }; }
    if (m[1] === ME) { mineIds.push(f.id); seen = hsMerge(seen, c.j); }
  }
  for (const id of Object.keys(HS.of)) if (!ids.has(id)) delete HS.of[id];
  if (seen) HS.mine = Object.assign(hsMerge(HS.mine, seen), { email: ME });
  if (HS.pend || hsAhead(HS.mine, seen)) {
    const body = JSON.stringify(HS.mine), id = mineIds.sort()[0]; // two devices may each have made a file: all are read, the first is written
    const f = id ? await updateFile(id, body) : await createFile(hsFile(), st.folderId, body); if (ME !== me) return;
    HS.of[f.id || id] = { em: ME, mod: f.modifiedTime, j: JSON.parse(body) };
    HS.pend = JSON.stringify(HS.mine) === body ? 0 : 1; if (HS.pend) setTimeout(() => hsSync(true).catch(() => {}), 1000);
  }
  HS.at = Date.now(); hsRebuild(); hsSave();
  if (hsSig() !== before) hsShow();
}
const hsSig = () => JSON.stringify([HS.mine, HS.others, HS.owner, HS.pend]);
/* something changed (another device, the other teacher, the mute ran out): redraw what shows it */
function hsShow() {
  muteTimer(); const c = cleanTs();
  if (c !== CH.cln) { CH.cln = c; if (UI.page === 'chat' && !document.hidden) { CH.rd0 = CH.read; CH.back = 0; } }
  const a = document.activeElement; if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && UI.page === 'set') return;
  if (UI.page === 'chat') chRender(); else if (UI.page === 'set' && !sheetOpen()) rerender();
}

/* mute, like Messenger: 15 minutes … 24 hours, or until turned on again. The SENDER's app looks at it right before it
   asks the push Worker (pushAfterUpload), so it holds while this phone's app is closed; PC and Android notices check it too. */
const MUTES = [[15, '15 phút'], [60, '1 giờ'], [480, '8 giờ'], [1440, '24 giờ'], [0, 'Tới khi mình bật lại']];
const muteOf = (em) => { const t = +((hsOf(em).mute || {}).until) || 0; return t > Date.now() ? t : 0; };
const muteTx = (t) => { if (t >= MUTE_ON) return 'tới khi bạn bật lại'; const d = ymd(new Date(t)); return 'tới ' + hm(t) + (d === today() ? '' : d === addDays(today(), 1) ? ' ngày mai' : ' ngày ' + dm(d)); };
function muteTimer() { clearTimeout(muteTimer.t); const t = muteOf(ME), ms = t - Date.now(); if (t && ms < 2e9) muteTimer.t = setTimeout(hsShow, ms + 300); }
function muteSet(min) {
  const until = min == null ? 0 : min ? Date.now() + min * 60e3 : MUTE_ON;
  hsSet('mute', { until }); muteTimer();
  toast(until ? 'Đã tắt thông báo tin nhắn ' + muteTx(until) : 'Đã bật lại thông báo tin nhắn');
}
const muteBox = () => { const t = muteOf(ME); return '<div class="mutb">' + (t ? '<div class="banner"><span class="grow">Đang tắt ' + muteTx(t) + '.' + (HS.pend && !DEMO ? ' Đang chờ gửi lên Drive…' : '') + '</span><button class="btn sm pri" data-act="muteOff">Bật lại</button></div>' : '') + '<div class="mutc">' + MUTES.map(([n, l]) => '<button class="fc" data-act="mute" data-n="' + n + '">' + l + '</button>').join('') + '</div><div class="sub">Tắt trên mọi máy của bạn, hết giờ thì tự bật lại. Chỉ tắt báo tin nhắn; báo lịch dạy, học bù và đóng tiền vẫn như cũ.</div></div>'; };
function chatMenu() {
  openSheet(hd('Tuỳ chọn chat') + '<h3>Tắt thông báo tin nhắn</h3>' + muteBox() +
    (amBoss() ? '<h3>Trang chat</h3><button class="btn wide" data-act="cleanAsk">Làm sạch trang chat</button><div class="sub">Cả hai máy bắt đầu lại từ trang trống. Không xoá tin nào: kéo xuống ở đầu trang là tin cũ hiện lại.</div>' : ''), null, 'small', chatMenu);
}

/* pictures: one object URL per picture, so a long chat does not repeat the picture's data */
const HSU = {};
function imgOf(em) {
  const s = String((hsOf(em).prof || {}).img || ''); if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s) || s.length > 4e5) return '';
  const c = HSU[em]; if (c && c.s === s) return c.url;
  let url = s; try { const b = atob(s.split(',')[1]), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); url = URL.createObjectURL(new Blob([a], { type: s.slice(5, s.indexOf(';')) })); if (c && c.url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(c.url), 5000); } catch { url = s; }
  HSU[em] = { s, url }; return url;
}
function ava(em, name, cls, tap) {
  const u = imgOf(em), t = tap ? 'button' : 'span';
  return '<' + t + ' class="av' + (cls || '') + (u ? ' pic' : '') + '" style="' + (u ? "background-image:url('" + u + "')" : '--m:' + pcol(em)) + '"' + (tap ? ' data-act="prof" data-e="' + esc(em) + '" title="Xem hồ sơ ' + esc(name || '') + '"' : ' title="' + esc(name || '') + '"') + '>' + (u ? '' : esc(((name || '?').trim()[0] || '?').toUpperCase())) + '</' + t + '>';
}
const roleTag = (em) => { const r = roleOf(em); return r ? '<span class="tg role' + (lc(em) === lc(bossEm()) ? ' boss' : '') + '">' + esc(r) + '</span>' : ''; };
function profSheet(em) {
  const me = lc(em) === lc(ME), p = hsOf(em).prof || {}, nm = pName(em);
  openSheet(hd('Hồ sơ') + '<div class="prof">' + ava(em, nm, ' big') + '<h2>' + esc(nm) + '</h2>' + roleTag(em) + '<p class="bio' + (p.bio ? '' : ' sub') + '">' + (p.bio ? esc(p.bio).replace(/\n/g, '<br>') : me ? 'Bạn chưa viết mô tả.' : 'Chưa có mô tả.') + '</p></div>' +
    (me ? '<div class="foot"><button class="btn pri" data-act="profEdit" data-sub="1">' + I.edit + ' Sửa hồ sơ</button></div>' : amBoss() ? '<div class="foot"><button class="btn" data-act="thOpen" data-sub="1" data-e="' + esc(em) + '">' + I.cal + ' Xem lịch sử dạy</button></div>' : ''), null, 'small', () => profSheet(em));
}
/* edit my profile; a new picture is cut to a square: drag to move, slider to zoom */
const PE = { im: null, z: 1, cx: 0, cy: 0, img: '' };
function profEdit() {
  const p = HS.mine.prof || {}; Object.assign(PE, { im: null, img: p.img || '', z: 1 });
  openSheet(hd('Sửa hồ sơ') + '<div class="prof"><div id="pePic"></div></div><input type="file" id="peFile" accept="image/*" class="hide"><label>Tên</label><input id="peName" maxlength="40" value="' + esc(myName()) + '"><label>Mô tả</label><textarea id="peBio" maxlength="300" placeholder="Tự giới thiệu vài dòng">' + esc(p.bio || '') + '</textarea><div class="sub">Người kia thấy hình, tên và mô tả này. Gemini không thấy.</div><div class="foot"><button class="btn" data-act="close">Hủy</button><button class="btn pri" data-act="profSave">Lưu</button></div>', null, 'small');
  pePaint();
}
function pePaint() {
  const b = $('#pePic'); if (!b) return;
  b.innerHTML = (PE.im ? '<canvas id="peCv" width="256" height="256"></canvas><input type="range" id="peZ" min="1" max="4" step="0.02" value="' + PE.z + '" aria-label="Phóng to"><div class="sub">Kéo hình để canh, kéo thanh để phóng to.</div>'
    : PE.img ? '<span class="av big pic" style="background-image:url(\'' + PE.img + '\')"></span>' : ava(ME, myName(), ' big')) +
    '<div class="foot"><button class="btn sm" data-act="pePick">Chọn hình</button>' + (PE.im || PE.img ? '<button class="btn sm" data-act="peDel">Bỏ hình</button>' : '') + '</div>';
  const cv = $('#peCv'); if (!cv) return; peDraw();
  let x = 0, y = 0, on = false;
  cv.onpointerdown = (e) => { on = true; x = e.clientX; y = e.clientY; try { cv.setPointerCapture(e.pointerId); } catch { /* */ } };
  cv.onpointermove = (e) => { if (!on) return; const k = peSide() / (cv.clientWidth || 256); PE.cx -= (e.clientX - x) * k; PE.cy -= (e.clientY - y) * k; x = e.clientX; y = e.clientY; peDraw(); };
  cv.onpointerup = cv.onpointercancel = () => { on = false; };
  $('#peZ').oninput = (e) => { PE.z = +e.target.value || 1; peDraw(); };
}
const peSide = () => Math.min(PE.im.width, PE.im.height) / PE.z;
function peDraw() {
  const cv = $('#peCv'); if (!cv || !PE.im) return; const s = peSide(), c = cv.getContext('2d');
  PE.cx = Math.max(s / 2, Math.min(PE.im.width - s / 2, PE.cx)); PE.cy = Math.max(s / 2, Math.min(PE.im.height - s / 2, PE.cy));
  c.fillStyle = '#fff'; c.fillRect(0, 0, 256, 256); c.drawImage(PE.im, PE.cx - s / 2, PE.cy - s / 2, s, s, 0, 0, 256, 256);
}
function peFile(file) {
  const u = URL.createObjectURL(file), im = new Image();
  im.onload = () => { // work on a smaller copy: phone photos are too big to redraw while dragging
    const w = im.naturalWidth, h = im.naturalHeight, k = Math.min(1, 1200 / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
    Object.assign(PE, { im: c, z: 1, cx: c.width / 2, cy: c.height > c.width ? c.height * 0.42 : c.height / 2 }); pePaint();
  };
  im.onerror = () => { URL.revokeObjectURL(u); toast('Không mở được hình này. Chọn hình JPG hoặc PNG.'); };
  im.src = u;
}
function profSave() {
  const name = $('#peName').value.trim().slice(0, 40), bio = $('#peBio').value.trim().slice(0, 300); if (!name) return toast('Nhập tên trước.');
  const img = PE.im ? $('#peCv').toDataURL('image/jpeg', 0.86) : PE.img;
  if (name !== myName()) setS({ myName: name });
  CH.mine.name = name; hsSet('prof', { name, bio, img }); PE.im = null; closeSheet(false); toast('Đã lưu hồ sơ');
}
function roleSet(em, t) { if (!amBoss()) return toast('Chỉ boss đổi được chức vụ.'); hsSet('roles', { t: String(t || '').trim().slice(0, 24) }, lc(em)); toast('Đã lưu'); }
function profCards() {
  const p = HS.mine.prof || {}, b = bossEm(), all = [];
  [b, ME].concat(Object.keys(CH.others || {}), Object.keys(HS.others)).forEach((e) => { if (e && !all.some((x) => lc(x) === lc(e))) all.push(e); });
  return '<div class="card"><b>Hồ sơ của tôi</b><div class="prow">' + ava(ME, myName(), ' mid', true) + '<div class="grow"><b>' + esc(myName()) + '</b> ' + roleTag(ME) + '<div class="sub">' + (p.bio ? esc(p.bio) : 'Chưa có mô tả.') + '</div></div><button class="btn sm" data-act="profEdit">Sửa</button></div></div>' +
    '<div class="card"><b>Chức vụ</b>' + (!b ? '<div class="sub">Hiện sau khi app đồng bộ với Drive.</div>' : amBoss() ? all.map((e) => '<div class="prow">' + ava(e, pName(e), ' mid', true) + '<div class="grow">' + esc(pName(e)) + '</div><input class="rolein" maxlength="24" data-role="' + esc(e) + '" value="' + esc(roleOf(e)) + '" aria-label="Chức vụ của ' + esc(pName(e)) + '"></div>').join('') + '<div class="sub">Chỉ tài khoản chủ thư mục Drive (bạn) đổi được.</div>' + all.filter((e) => lc(e) !== lc(ME)).map((e) => '<button class="btn sm thbtn" data-act="thOpen" data-e="' + esc(e) + '">' + I.cal + ' Lịch sử dạy của ' + esc(pName(e)) + '</button>').join('')
      : all.map((e) => '<div class="prow">' + ava(e, pName(e), ' mid', true) + '<div class="grow">' + esc(pName(e)) + '</div>' + roleTag(e) + '</div>').join('') + '<div class="sub">Chức vụ do ' + esc(pName(b)) + ' đặt, bạn không đổi được.</div><div class="sub thnote">Boss xem được lịch sử dạy của bạn (buổi dạy, điểm danh, tổng giờ). Không xem được tiền, Việc riêng, Note và Gemini của bạn trong app.</div>') + '</div>';
}

/* clean page (boss): the chat page starts after the last message the boss saw; nothing is deleted. Pulling down at the top
   (or the button, or the mouse wheel) brings the older messages back 30 at a time, on this screen only. */
function cleanGo() {
  if (!amBoss()) return; const ts = Math.max(0, ...allMsgs().map((m) => m.ts)); if (!ts) return;
  CH.cln = ts; CH.rd0 = ts; CH.back = 0; hsSet('clean', { ts }); toast('Đã làm sạch trang chat'); chRender(true);
}
/* index of the first message to show: after the clean mark, but never hiding one this person has not read yet */
function chFrom(ms) {
  const c = cleanTs(); if (!c) return 0;
  let k = ms.findIndex((m) => m.ts > c || (!m.mine && !m.rc && m.ts > (CH.rd0 || 0))); if (k < 0) k = ms.length;
  return Math.max(0, k - (CH.back || 0));
}
function chOlderMore() {
  if (!CH.hid) return chOlder() ? chLoadOld() : undefined;
  const sc = $('#scroll'), h0 = sc ? sc.scrollHeight - sc.scrollTop : 0;
  CH.back = (CH.back || 0) + 30; chRender(); const s2 = $('#scroll'); if (s2) s2.scrollTop = s2.scrollHeight - h0;
}
function chPull() {
  const box = $('#scroll'); if (!box || box.dataset.pull || CH.view !== 'msg') return; box.dataset.pull = '1';
  let y0 = null, go = false; const bar = $('#pullBar'), can = () => CH.hid || chOlder();
  const end = () => { y0 = null; go = false; if (bar) bar.style.height = '0px'; };
  box.addEventListener('touchstart', (e) => { go = false; y0 = box.scrollTop <= 0 && e.touches.length === 1 && can() ? e.touches[0].clientY : null; }, { passive: true });
  box.addEventListener('touchmove', (e) => { if (y0 === null) return; if (box.scrollTop > 0) return end(); const d = e.touches[0].clientY - y0; go = d > 90; if (bar) { bar.style.height = Math.max(0, Math.min(46, d / 2)) + 'px'; bar.textContent = go ? 'Thả ra để xem tin cũ' : 'Kéo xuống để xem tin cũ'; } }, { passive: true });
  box.addEventListener('touchend', () => { const g = go; end(); if (g) chOlderMore(); });
  box.addEventListener('touchcancel', end);
  box.addEventListener('wheel', (e) => { if (e.deltaY < -10 && box.scrollTop <= 0 && CH.hid && Date.now() - (CH.whAt || 0) > 700) { CH.whAt = Date.now(); chOlderMore(); } }, { passive: true });
}

/* reactions: mine live in my own month file (rx: message id → {e, u, ym}; e '' = taken off), so two people reacting at the
   same moment never overwrite each other. One per person per message, tap the same one again to take it off. */
const RX = [['l', '👍', 'Thích'], ['d', '👎', 'Không thích'], ['h', '❤️', 'Tim'], ['a', '😡', 'Giận dữ'], ['s', '😢', 'Buồn']];
const rxIc = (e) => (RX.find((x) => x[0] === e) || [])[1] || '';
function rxOf(id) { const out = [], add = (em, rx) => { const r = rx && rx[id]; if (r && rxIc(r.e)) out.push({ em, e: r.e, u: r.u }); }; add(ME, CH.mine.rx); for (const o of Object.values(CH.others || {})) add(o.email, o.rx); return out.sort((a, b) => a.u - b.u); }
function rxSet(id, e) {
  const m = allMsgs().find((x) => x.id === id); if (!m || m.rc || !rxIc(e)) return;
  const ym = ymTs(m.ts), c = (CH.mine.rx || {})[id];
  CH.mine.rx = Object.assign({}, CH.mine.rx, { [id]: { e: c && c.e === e ? '' : e, u: Math.max(Date.now(), ((c && c.u) || 0) + 1), ym } });
  chMark(ym); chSave(); chUpload().catch(() => {});
}
const rxChip = (id) => { const L = rxOf(id); return L.length ? '<button class="rxs" data-act="msgMenu" data-m="' + esc(id) + '" title="' + esc(L.map((x) => pName(x.em) + ' ' + rxIc(x.e)).join(', ')) + '">' + [...new Set(L.map((x) => rxIc(x.e)))].join('') + (L.length > 1 ? '<i>' + L.length + '</i>' : '') + '</button>' : ''; };
/* long-press (phone, tablet), right-click or ☺ (PC): reactions, copy, and for my own message recall / delete the file */
function msgMenu(mid, fid) {
  const m = allMsgs().find((x) => x.id === mid); if (!m || m.rc) return;
  const f = fid && (m.files || []).find((x) => x.id === fid && !x.del), own = CH.mine.msgs.some((x) => x.id === mid), mine = (CH.mine.rx || {})[mid] || {}, L = rxOf(mid), d = ' data-m="' + esc(mid) + '"';
  openSheet(hd(f ? esc(f.name) : 'Tin nhắn') + '<div class="rxr">' + RX.map(([e, ic, l]) => '<button data-act="rx"' + d + ' data-e="' + e + '" class="' + (mine.e === e ? 'on' : '') + '" title="' + l + '" aria-label="' + l + '">' + ic + '</button>').join('') + '</div>' +
    (L.length ? '<div class="sub rxw">' + L.map((x) => esc(pName(x.em)) + ' ' + rxIc(x.e)).join(' · ') + (mine.e ? '. Bấm lại hình đã chọn để bỏ.' : '') + '</div>' : '') +
    '<div class="menu">' + (m.text ? '<button class="btn" data-act="msgCopy"' + d + '>Sao chép chữ</button>' : '') +
    (f ? '<a class="btn" href="' + esc(f.link) + '" target="_blank" rel="noopener">' + I.file + ' Mở tệp</a>' + (own && !m.ai ? '<button class="btn bad" data-act="chDelAsk"' + d + ' data-f="' + esc(fid) + '">Xoá tệp</button>' : '<div class="sub">Tệp này do ' + esc(m.by) + ' gửi, nên chỉ ' + esc(m.by) + ' xoá được.</div>') : '') +
    (own ? '<button class="btn bad" data-act="rcAsk"' + d + '>Thu hồi tin nhắn</button>' : '') + '</div>', null, 'small');
}
/* recall my message: text, question and files leave the message (files go to Drive's trash); {id, ts, rc, e} stays, and the
   newer e wins on every device, so an older copy never brings the text back */
async function chRecall(mid) {
  const m = CH.mine.msgs.find((x) => x.id === mid); if (!m || m.rc) return;
  for (const f of m.files || []) if (!f.del && !(await chTrash(f.id))) return;
  const now = Math.max(Date.now(), (+m.e || 0) + 1), at = CH.mine.msgs.findIndex((x) => x.id === mid);
  CH.mine.msgs[at] = { id: m.id, ts: m.ts, rc: now, e: now };
  if (chOldIds().has(mid)) CH.mine.rcOld = (CH.mine.rcOld || []).concat(mid); // also in the single file from before round 11
  chMark(ymTs(m.ts)); chSave(); chUpload().catch(() => {}); toast('Đã thu hồi tin nhắn'); chRender();
}
async function chTrash(fid) {
  if (!DEMO) {
    try { await api('files/' + encodeURIComponent(fid) + '?supportsAllDrives=true&fields=id', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }); }
    catch (e) { if (!/ 404/.test(e.message)) { toast(e instanceof NeedSignin ? 'Cần đăng nhập lại' : 'Chưa xoá được tệp: ' + e.message); return false; } }
  }
  if (CH.blobs[fid]) { URL.revokeObjectURL(CH.blobs[fid]); delete CH.blobs[fid]; }
  return true;
}
async function chRecallOld() { // take the recalled text out of my old single file too
  const L = CH.mine.rcOld || []; if (!L.length) return;
  for (const [id, f] of Object.entries(CH.of)) if (f && f.em === ME && !f.ym && (f.ids || []).some((i) => L.includes(i))) {
    const j = await chGet(id); if (!j) continue;
    j.msgs = (j.msgs || []).map((x) => (L.includes(x.id) ? CH.mine.msgs.find((y) => y.id === x.id && y.rc) || x : x));
    const r = await updateFile(id, JSON.stringify(j)); f.mod = r.modifiedTime;
  }
  CH.mine.rcOld = (CH.mine.rcOld || []).filter((i) => !L.includes(i));
}
Object.assign(ACT, {
  prof: (d) => profSheet(d.e),
  profEdit: () => profEdit(),
  profSave: () => profSave(),
  pePick: () => $('#peFile') && $('#peFile').click(),
  peDel: () => { Object.assign(PE, { im: null, img: '' }); pePaint(); },
  chatMenu: () => chatMenu(),
  mute: (d) => { muteSet(+d.n); closeSheet(false); },
  muteOff: () => { muteSet(null); if (sheetOpen()) closeSheet(false); else rerender(); },
  cleanAsk: () => askYes('<h3>Làm sạch trang chat?</h3><p class="sub">Trang chat của cả hai người bắt đầu lại từ trống. Không xoá tin nào; kéo xuống ở đầu trang để xem lại.</p>', 'Làm sạch', cleanGo, 0, 2),
  chOlderMore: () => chOlderMore(),
  msgMenu: (d) => msgMenu(d.m, d.f),
  rx: (d) => { rxSet(d.m, d.e); closeSheet(false); },
  msgCopy: (d) => { const m = allMsgs().find((x) => x.id === d.m); if (!m) return; copyText(unmask(m.text || '')).then((ok) => toast(ok ? 'Đã chép' : 'Máy này không cho chép')); closeSheet(false); },
  rcAsk: (d) => askYes('<h3>Thu hồi tin nhắn này?</h3><p class="sub">Cả hai người không xem lại được nội dung nữa; chỗ đó ghi "đã thu hồi". Tệp kèm theo vào thùng rác Drive.</p>', 'Thu hồi', () => chRecall(d.m), 1, 2),
});
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch { /* older phones */ }
  const a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(a); a.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* */ } a.remove(); return ok;
}

/* đợt 16: "Lịch sử dạy" — the boss looks at the other teacher's lessons (Minh 23 Dec): day by day, student, attendance, hours
   per month. Read-only, no money. Read from that teacher's gv file each time it is opened and cut down at once to the fields
   below (thCut), so fees, packages, contacts, comments, Việc riêng, Note and Gemini never enter; kept in memory only. */
const TH = { em: '', ym: '', d: null, err: '', n: 0 };
const TH_KEEP = { students: ['id', 'name', 'mon', 'loc', 'start', 'off', 'trial', 'del'], att: ['id', 'sid', 'st', 'cancel', 'moveTo', 'dur', 'len', 'del'], extra: ['id', 'sid', 'd', 't', 'dur', 'trial', 'od', 'ot', 'del'], centers: ['id', 'name', 'del'] };
function thCut(j) {
  const o = blank(), pick = (r, ks) => { const x = {}; ks.forEach((k) => { if (r[k] !== undefined) x[k] = r[k]; }); return x; }, zs = (l) => (Array.isArray(l) ? l : []).map((z) => pick(z, ['wd', 't', 'dur', 'from', 'until']));
  for (const c of Object.keys(TH_KEEP)) for (const [id, r] of Object.entries((j && j[c]) || {})) if (r && typeof r === 'object') { o[c][id] = pick(r, TH_KEEP[c]); if (c === 'students') Object.assign(o[c][id], { slots: zs(r.slots), slotsOld: zs(r.slotsOld) }); }
  return o;
}
/* run a read-only calculation on that data with the app's own lesson functions */
function withD(d, fn) { const a = D, o = OCC; D = d; OCC = {}; try { return fn(); } finally { D = a; OCC = o; } }
async function thOpen(em) {
  if (!amBoss() || lc(em) === lc(ME)) return;
  const n = ++TH.n; Object.assign(TH, { em, ym: today().slice(0, 7), d: null, err: '' }); thSheet();
  try {
    let j = null;
    if (DEMO) j = JSON.parse(JSON.stringify(D));
    else {
      const r = await api('files?q=' + q("'" + sst().folderId + "' in parents and name='gv-" + em + ".json' and trashed=false") + '&fields=files(id)' + ALL);
      if (r.files && r.files[0]) j = JSON.parse(await api('files/' + r.files[0].id + '?alt=media&supportsAllDrives=true', { text: true }));
    }
    if (TH.n !== n) return; if (j) TH.d = thCut(j); else TH.err = 'Chưa có dữ liệu dạy trên Drive.';
  } catch (e) { if (TH.n !== n) return; TH.err = e instanceof NeedSignin ? 'Cần đăng nhập Google lại.' : 'Chưa tải được: ' + e.message; }
  if ($('#thBox')) thPaint();
}
function thSheet() { openSheet(hd('Lịch sử dạy · ' + esc(pName(TH.em))) + '<div id="thBox"></div>', () => { TH.n++; TH.d = null; }, 'th'); thPaint(); }
function thPaint() {
  const box = $('#thBox'); if (!box) return;
  if (!TH.d) { box.innerHTML = '<div class="none">' + esc(TH.err || 'Đang tải…') + '</div>'; return; }
  box.innerHTML = withD(TH.d, () => {
    const t = today(), now = nowHM(), os = monthOccs(TH.ym).filter((o) => o.d < t || (o.d === t && (o.t <= now || stOf(o)))), n = { ok: 0, min: 0, excused: 0, absent: 0, cancel: 0, no: 0 };
    os.forEach((o) => { const s = stOf(o); if (paidSt(s)) { n.ok++; n.min += +o.dur || 60; } else n[s || 'no']++; });
    let h = '<div class="thnav"><button class="ic" data-act="thMon" data-n="-1" title="Tháng trước">' + I.left + '</button><b>Tháng ' + (+TH.ym.slice(5)) + '/' + TH.ym.slice(0, 4) + '</b><button class="ic" data-act="thMon" data-n="1" title="Tháng sau"' + (TH.ym >= t.slice(0, 7) ? ' disabled' : '') + '>' + I.right + '</button></div>' +
      '<div class="thsum"><b>' + fmtH(n.min / 60) + '</b><span>' + n.ok + ' buổi đã dạy</span></div><div class="sub thx">' + [[n.excused, 'nghỉ có phép'], [n.absent, 'nghỉ không phép'], [n.cancel, 'đã hủy'], [n.no, 'chưa điểm danh']].filter((x) => x[0]).map((x) => x[0] + ' ' + x[1]).join(' · ') + '</div>';
    if (!os.length) return h + '<div class="none">Tháng này chưa có buổi nào.</div>';
    let day = '';
    os.sort((a, b) => b.d.localeCompare(a.d) || a.t.localeCompare(b.t)).forEach((o) => {
      const s = stu(o.sid) || {}, st = stOf(o), c = s.loc ? get('centers', s.loc) : null;
      if (o.d !== day) { day = o.d; h += '<div class="thd">' + fullDate(o.d) + '</div>'; }
      h += '<div class="thr"><span class="tm">' + esc(o.t) + '</span><span class="grow"><b>' + esc(s.name || '?') + '</b><small>' + lenTxt(+o.dur || 60) + (c ? ' · ' + esc(ctrShort(c)) : '') + (o.x && o.x.trial ? ' · học thử' : '') + '</small></span><span class="thst ' + (st || 'no') + '">' + (st === 'cancel' ? 'Đã hủy' : ST[st] || 'Chưa điểm danh') + '</span></div>';
    });
    return h;
  });
}
Object.assign(ACT, {
  thOpen: (d) => thOpen(d.e),
  thMon: (d) => { const ym = ymAdd(TH.ym, +d.n); if (ym > today().slice(0, 7)) return; TH.ym = ym; thPaint(); const i = $('#sheet .in'); if (i) i.scrollTop = 0; },
});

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
        const ds = addDays(t0, i), os = occsOn(ds).concat(privOn(ds)).sort((a, b) => a.t.localeCompare(b.t));
        if (os.length) days[ds] = os.map((o) => { if (o.pv) return { k: o.k, t: o.t, n: o.p.title || 'Việc riêng', a: '', c: '#8a8f98', s: '' }; const s = stu(o.sid); return { k: o.k, t: o.t, n: s.name, a: s.area || '', c: stHex(o), s: stOf(o) === 'noshow' ? 'absent' : stOf(o) }; });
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
  const day = (ds) => goPage('cal', { cd: ds || today() });
  if (m[1] === 'ses') { const k = decodeURIComponent(m[2]); if (k.startsWith('p:')) { const [pid, ds] = k.slice(2).split('|'); day(ds); if (get('priv', pid)) pvSheet(pid, ds); return; } const o = occByKey(k); day(o ? o.d : ''); if (o) sesSheet(k); }
  else if (m[1] === 'add') { day(m[3]); addDaySheet(m[3] || today(), ''); }
  else if (m[1] === 'day') { day(m[3]); daySheet(m[3] || today()); }
}

/* ---------- demo data (preview only: ?demo=1) ---------- */
function seedDemo() {
  EMAIL = 'demo@thu'; ME = EMAIL; loadLocal(); const T0 = Math.min(Date.now() - 3600e3, ...CH.mine.msgs.map((m) => m.ts));
  CH.others = { 'em@thu': { email: 'em@thu', name: 'Em', msgs: [{ id: 'd2', ts: T0 + 600e3, text: 'Được anh, 10h em qua Gò Vấp.' }, { id: 'd2b', ts: T0 + 650e3, text: 'Nhớ gửi em bài mới nha' }, { id: 'd3', ts: T0 + 900e3, text: 'Gửi anh bài mới', files: [{ id: 'f1', name: 'River Flows in You.pdf', size: 820000, mime: 'application/pdf', link: '#' }] }] } }; // every time: the other person is not saved in the demo
  if (live('students').length) return;
  const t = today(), wd = dOf(t).getDay();
  const mk = (name, mon, area, slots, n, extra = {}) => { const s = Object.assign({ id: uid(), c: Date.now() - Math.random() * 1e8, name, mon, area, slots, reg: addDays(t, -35), start: addDays(t, -30), level: 'Cấp 1', phone: '0901 234 567' }, extra); put('students', s); put('packs', { id: uid(), sid: s.id, n, fee: '1600000', paid: addDays(t, -28) }); return s; };
  const a = mk('Bé An', 'piano', 'Q12', [{ wd, t: '08:15', dur: 60 }, { wd: (wd + 3) % 7, t: '08:15', dur: 60 }], 8, { maps: 'https://maps.google.com', addr: '12 Lê Văn Khương', note: 'Mẹ đón lúc 9h15' });
  const b = mk('Chị Hoa', 'vocal', 'Gò Vấp', [{ wd, t: '10:00', dur: 60 }], 8, { job: 'Kế toán' });
  const c = mk('Minh Khang', 'guitar', 'Tân Bình', [{ wd, t: '17:00', dur: 45 }, { wd: (wd + 2) % 7, t: '18:00', dur: 45 }], 4);
  mk('Thảo Vy', 'violin', 'Q3', [{ wd: (wd + 1) % 7, t: '15:30', dur: 60 }], 12);
  const ng = mk('Bảo Ngọc', 'piano', 'Q12', [{ wd, t: '19:00', dur: 60 }], 8, { payMode: 'post', phone: '0912 345 678' });
  live('packs').filter((p) => p.sid === ng.id).forEach((p) => put('packs', Object.assign({}, p, { pay: 'no', paid: '' })));
  // đợt 5 samples: an unpaid package (Đóng trước), a center with two students, a trial lesson
  put('packs', { id: uid(), sid: a.id, c: Date.now(), n: 8, fee: '1600000', d: addDays(t, -2), pay: 'no', paid: '' });
  for (let i = 1; i <= 6; i++) put('att', { id: ng.id + '|' + addDays(t, -7 * i) + '|19:00', sid: ng.id, st: 'present' });
  const ctr = { id: uid(), name: 'Trung tâm Hoà Âm', rate: '150000', payday: Math.max(1, dOf(t).getDate() - 1) }; put('centers', ctr);
  const c1 = mk('Gia Hân', 'piano', '', [{ wd, t: '14:00', dur: 90 }, { wd: (wd + 4) % 7, t: '14:00', dur: 90 }], 0, { loc: ctr.id, start: addDays(t, -70) });
  const c2 = mk('Tuấn Kiệt', 'guitar', '', [{ wd: (wd + 2) % 7, t: '15:30', dur: 60 }], 0, { loc: ctr.id, start: addDays(t, -70) });
  live('packs').filter((p) => p.sid === c1.id || p.sid === c2.id).forEach((p) => del('packs', p.id));
  for (let i = 1; i <= 9; i++) { const ds = addDays(t, -7 * i); put('att', { id: c1.id + '|' + ds + '|14:00', sid: c1.id, st: 'present' }); put('att', { id: c2.id + '|' + addDays(ds, 2) + '|15:30', sid: c2.id, st: i === 4 ? 'excused' : 'present', mk: i === 4 ? { due: addDays(ds, 9) } : undefined }); }
  put('att', { id: b.id + '|' + addDays(t, -7) + '|10:00', sid: b.id, st: 'excused', mk: { due: addDays(t, 2) } });
  const tr = { id: uid(), c: Date.now(), name: 'Bé Mai', phone: '0987 654 321', mon: 'piano', trial: 1, trialD: addDays(t, 1), reg: t, slots: [] }; put('students', tr); put('extra', { id: uid(), sid: tr.id, d: addDays(t, 1), t: '16:00', dur: 45, trial: 1 });
  for (let i = 1; i <= 4; i++) { const ds = addDays(t, -7 * i); put('att', { id: a.id + '|' + ds + '|08:15', sid: a.id, st: i === 2 ? 'excused' : 'present', mk: i === 2 ? { due: addDays(ds, 7) } : undefined, learned: 'Bài Für Elise đoạn ' + i, hw: 'Tập tay trái' }); put('att', { id: c.id + '|' + ds + '|17:00', sid: c.id, st: i === 3 ? 'absent' : 'present' }); }
  put('songs', { id: uid(), sid: a.id, name: 'Für Elise', status: 'doing' }); put('songs', { id: uid(), sid: a.id, name: 'Twinkle Twinkle', status: 'done' }); put('songs', { id: uid(), sid: b.id, name: 'River Flows in You', status: 'new' });
  const tb = uid(); put('tabs', { id: tb, name: 'Ý tưởng', o: 0 }); put('tabs', { id: uid(), name: 'Mua sắm', o: 1 });
  ensureCodes(); const ca = get('students', c.id).code, aa = get('students', a.id).code;
  CH.mine = { v: 1, email: ME, name: 'Minh', msgs: [{ id: 'd1', ts: T0, text: 'Chiều nay em dạy thay anh buổi Chị Hoa được không?' }] };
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
  if (UI.page === 'cal') UI.cv = cvOf(startKey().startsWith('cal:') ? startKey().split(':')[1] : UI.cv);
  render();
  if (AUTH_ERR) { const w = $('#wErr'); if (w) w.textContent = AUTH_ERR; else toast(AUTH_ERR); }
  if (!EMAIL) return;
  if (!DEMO && sst().folderId) { sync(); chPoll(true); }
  chTick(); navBadge();
  notices(); lowCheck(); widgetPush();
  setTimeout(() => upCheck(true), 4000);
  setInterval(() => { if (!document.hidden || PLAT === 'pc') { queueSync(100); pcMorningTick(); pcMkTick(); } }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { queueSync(300); chPoll(); chTick(); widgetPush(); if (UI.page === 'cal' && !sheetOpen()) rerender(); } });
  pcMorningTick(); pcMkTick();
  if (PLAT === 'android') {
    try { DDCap.LocalNotifications.addListener('localNotificationActionPerformed', (a) => { if (a && a.notification && a.notification.extra && a.notification.extra.chat) ACT.tab({ t: 'chat' }); }); } catch { /* */ }
    try { DDCap.App.addListener('appUrlOpen', (e) => openUrl(e && e.url)); DDCap.App.getLaunchUrl().then((r) => r && r.url && openUrl(r.url)).catch(() => {}); } catch { /* */ }
  }
  if (PLAT === 'web' && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (sessionStorage.getItem('dd.calgo')) { sessionStorage.removeItem('dd.calgo'); ACT.goSettings(); ACT.impG(); }
  if (/[?&]go=chat/.test(location.search)) { history.replaceState(null, '', location.pathname); ACT.tab({ t: 'chat' }); }
  if (PLAT === 'android' && window.DDCap && DDCap.Push) try { DDCap.Push.addListener('pushNotificationActionPerformed', () => ACT.tab({ t: 'chat' })); DDCap.Push.addListener('pushNotificationReceived', () => chPoll(true)); } catch { /* */ }
  setTimeout(pushRegister, 3000);
}
window.DayDan = { sync, chPoll, hsSync, hsShow, thOpen, hs: HS, th: TH, pe: PE, openUrl, get ui() { return UI; }, get data() { return D; }, get chat() { return allMsgs(); } };
boot();
})();
