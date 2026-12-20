// Sâm Dứa 2.0 — server: HTTP tĩnh + API + WebSocket realtime.
// Chạy: node server.js   (cổng lấy từ PORT, mặc định 3000)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const C = require('./config');
const Games = require('../games');
const { pidOf, cleanName, cleanAv } = require('./players');
const { createStore } = require('./store');
const { createAccounts } = require('./accounts');
const VERSION = require('../../package.json').version;

const log = (...a) => console.log(new Date().toISOString(), ...a);
const store = createStore(C, log);
const accounts = createAccounts(store, { googleClientId: C.GOOGLE_CLIENT_ID });
const News = require('./news');
const ICE = require('./ice');
const NEWS_ON = process.env.BOT_NEWS !== '0';
if (NEWS_ON) News.start(log);   // tải tin lúc máy chủ thức dậy, rồi định kỳ
const rooms = new Map();
const { clientIp, ipSources } = require('./client-ip');
const { startKeepAwake } = require('./keep-awake');
const started = Date.now();
let ready = false;

/* ---------------- phòng ---------------- */
function deps() {
  return { store, send: broadcast, log, onClose: r => { rooms.delete(r.code); store.deleteRoom(r.code); closeSockets(r); } };
}
function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c;
  do { c = Array.from({ length: 4 }, () => A[crypto.randomInt(A.length)]).join(''); } while (rooms.has(c));
  return c;
}

/* ---------------- WebSocket ---------------- */
const sockets = new Map(); // room code -> Set(ws)
const ipConns = new Map(); // ip -> số kết nối WebSocket đang mở
const VOICE_ACTS = new Set(['vjoin', 'vmic', 'vleave']);

// Giới hạn tần suất mỗi kết nối (thùng token, F-04): đủ rộng cho thao tác bình thường, chặn gửi dồn.
// Vượt thì bỏ tin; bị bỏ quá nhiều trong 10 giây thì đóng kết nối.
// Tín hiệu voice (vsig) có hạn mức riêng rộng hơn: lúc bắt tay với cả phòng 12 người, mỗi máy gửi hàng chục gói ICE cùng lúc.
function allowMsg(ws, buf) {
  const now = Date.now();
  const sig = buf.length < 200000 && /^\s*\{\s*"t"\s*:\s*"vsig"/.test(buf.toString('utf8', 0, 24));
  const key = sig ? 'sigBucket' : 'bucket', rate = sig ? C.WS_RATE * 8 : C.WS_RATE, burst = sig ? C.WS_BURST * 8 : C.WS_BURST;
  const b = ws[key] || (ws[key] = { tokens: burst, at: now, drops: 0, dropAt: now });
  b.tokens = Math.min(burst, b.tokens + ((now - b.at) / 1000) * rate);
  b.at = now;
  if (b.tokens >= 1) { b.tokens -= 1; return true; }
  if (now - b.dropAt > 10000) { b.drops = 0; b.dropAt = now; }
  if (++b.drops > C.WS_MAX_DROPS) { log('ws gửi dồn, đóng kết nối', ws.ip); ws.close(1008, 'flood'); }
  return false;
}

function sendJson(ws, obj) { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); }

function broadcast(room) {
  const set = sockets.get(room.code);
  if (!set) return;
  for (const ws of set) {
    const i = room.idxOf(ws.pid);
    if (i >= 0) { sendJson(ws, { t: 'state', v: VERSION, s: room.view(i), ev: room.eventsFor(i) }); continue; }
    if (room.specIdx(ws.pid) >= 0) { sendJson(ws, { t: 'state', v: VERSION, s: room.view(-1, 'spec'), ev: room.eventsFor(-1) }); continue; }
    sendJson(ws, { t: 'gone' }); ws.close();
  }
}
function closeSockets(room) {
  const set = sockets.get(room.code);
  if (!set) return;
  for (const ws of set) { sendJson(ws, { t: 'gone' }); ws.close(); }
  sockets.delete(room.code);
}

function onSocket(ws, req) {
  ws.ip = clientIp(req);
  const n = (ipConns.get(ws.ip) || 0) + 1;
  ipConns.set(ws.ip, n);
  ws.on('close', () => { const k = (ipConns.get(ws.ip) || 1) - 1; if (k > 0) ipConns.set(ws.ip, k); else ipConns.delete(ws.ip); });
  if (n > C.WS_PER_IP) { ws.close(1008, 'too many connections'); return; }
  ws.alive = true;
  ws.on('pong', () => (ws.alive = true));
  ws.on('message', buf => {
    if (!allowMsg(ws, buf)) return;
    let m;
    try { m = JSON.parse(buf); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello') return hello(ws, m);
    const room = ws.room && rooms.get(ws.room);
    if (!room || room.closed) return sendJson(ws, { t: 'gone' });
    if (m.t === 'vsig') {
      // chuyển tín hiệu voice (offer/answer/ICE) tới đúng một người trong phòng; không lưu, không phát cho người khác
      if (!room.voice.has(ws.pid) || typeof m.to !== 'string' || buf.length > 20000) return;
      const set = sockets.get(room.code) || [];
      const from = room.vidOf(ws.pid);
      for (const o of set) if (o !== ws && o.pid && room.voice.has(o.pid) && room.vidOf(o.pid) === m.to) sendJson(o, { t: 'vsig', from, data: m.data });
      return;
    }
    if (m.t === 'act') {
      let res;
      try { res = room.handle(ws.pid, m); } catch (e) { log('handle error', room.code, e); res = { err: 'Lỗi máy chủ' }; }
      sendJson(ws, Object.assign({ t: 'ack', cid: m.cid || null }, res));
      if (room.closed) return;
      if (m.a === 'leave') { leaveSocket(ws, room); ws.room = null; }
      if (res.quiet) { if (room.tick()) room.publish(); return; }
      // bật/tắt voice không cần lưu: chỉ gửi trạng thái, không ghi database (F-04)
      if (VOICE_ACTS.has(m.a)) { if (!res.err) room.publish(); return; }
      if (!res.err || res.dup) room.commit();
    }
  });
  ws.on('close', () => {
    const room = ws.room && rooms.get(ws.room);
    if (room) { leaveSocket(ws, room); room.disconnect(ws.pid); if (!room.closed) room.publish(); }
  });
}

function leaveSocket(ws, room) {
  const set = sockets.get(room.code);
  if (set) { set.delete(ws); if (!set.size) sockets.delete(room.code); }
}

function hello(ws, m) {
  if (!ready) return sendJson(ws, { t: 'retry' });
  const room = rooms.get(String(m.room || '').toUpperCase());
  if (!room || room.closed) return sendJson(ws, { t: 'gone' });
  const who = room.who(String(m.token || ''));
  if (!who) return sendJson(ws, { t: 'gone' });
  // một người tối đa vài kết nối vào cùng phòng (điện thoại + máy tính + tab dự phòng); quá thì đóng kết nối cũ nhất
  const same = [...(sockets.get(room.code) || [])].filter(o => o !== ws && o.pid === who.pid);
  if (same.length >= C.WS_PER_PID) { sendJson(same[0], { t: 'gone' }); same[0].close(); }
  if (ws.room) { const old = rooms.get(ws.room); if (old) { leaveSocket(ws, old); old.disconnect(ws.pid); } }
  ws.room = room.code;
  ws.pid = who.pid;
  if (!sockets.has(room.code)) sockets.set(room.code, new Set());
  sockets.get(room.code).add(ws);
  room.connect(ws.pid);
  room.everConnected = true;
  room.publish();
  sendJson(ws, { t: 'vme', vid: room.vidOf(ws.pid) });
}

/* ---------------- API ---------------- */
const hits = new Map();
function limited(ip, n = 40) {
  const now = Date.now(), w = 60000;
  const h = hits.get(ip) || { at: now, n: 0 };
  if (now - h.at > w) { h.at = now; h.n = 0; }
  h.n++;
  hits.set(ip, h);
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.at > w) hits.delete(k);
  return h.n > n;
}

// Nhập sai mã phòng liên tục = đang dò mã phòng riêng tư (F-05): khoá IP đó một phút
function notFound(ip) {
  limited('miss:' + ip, C.MISS_PER_MIN);
  return { err: 'Không tìm thấy phòng' };
}
function missBlocked(ip) {
  const h = hits.get('miss:' + ip);
  return !!(h && Date.now() - h.at <= 60000 && h.n >= C.MISS_PER_MIN);
}

async function api(b, ip) {
  const a = b.a, token = String(b.token || '');
  if (token.length < 16 || token.length > 100) return { err: 'Thiếu mã người chơi' };
  if (!ready) return { err: 'Máy chủ đang khởi động, thử lại sau vài giây' };
  if ((a === 'create' || a === 'join' || a === 'watch') && limited(ip)) return { err: 'Thao tác quá nhanh, đợi một chút' };
  if ((a === 'join' || a === 'watch') && missBlocked(ip)) return { err: 'Nhập sai mã phòng nhiều lần, đợi một phút' };
  if (a === 'create' && limited('create:' + ip, C.CREATE_PER_MIN)) return { err: 'Tạo phòng nhanh quá, đợi một chút' };
  if (NEWS_ON && (a === 'create' || a === 'join' || a === 'watch')) News.freshen(log);   // mở app: tin cũ quá 20 phút thì tải lại
  if (['register', 'login', 'google', 'googlelink', 'password', 'logoutOthers'].includes(a) && limited('acc:' + ip, 20)) return { err: 'Thử quá nhiều lần, đợi một phút' };
  if (a === 'config') return { googleClientId: C.GOOGLE_CLIENT_ID || null, games: Games.list() };
  if (a === 'rooms') {
    // phòng công khai đang có người: phòng còn ghế lên trước, rồi phòng đông người
    const list = [...rooms.values()].map(r => r.listing()).filter(Boolean)
      .sort((x, y) => (y.canJoin - x.canJoin) || (y.humans + y.spectators - x.humans - x.spectators))
      .slice(0, 30);
    return { rooms: list };
  }

  /* ---- tài khoản ---- */
  if (a === 'register' || a === 'login' || a === 'google') {
    const r = a === 'register' ? await accounts.register(b) : a === 'login' ? await accounts.login(b) : await accounts.google(b);
    if (r.err) return r;
    if (b.claim) r.claimed = await store.claimGames(pidOf(token), r.user.pid);   // gộp các ván đã chơi trên máy này
    return r;
  }
  const user = b.session ? await accounts.resolve(String(b.session)) : null;
  if (a === 'me') return user ? { user } : { user: null };
  if (a === 'logout') { await accounts.logout(String(b.session || '')); return {}; }
  if (a === 'profile') {
    if (!user) return { err: 'Bạn chưa đăng nhập' };
    return { user: await accounts.update(user.id, b) };
  }
  if (a === 'googlelink') {
    if (!user) return { err: 'Bạn chưa đăng nhập' };
    return accounts.linkGoogle(user.id, b.credential);
  }
  if (a === 'password') {
    if (!user) return { err: 'Bạn chưa đăng nhập' };
    return accounts.changePassword(user.id, b.old, b.new, String(b.session));
  }
  if (a === 'logoutOthers') {
    if (!user) return { err: 'Bạn chưa đăng nhập' };
    return accounts.logoutOthers(user.id, String(b.session));
  }

  const pid = user ? user.pid : pidOf(token);
  if (a === 'ice') {
    // mật khẩu TURN (tính tiền theo dung lượng): chỉ cấp cho người đang ở trong một phòng, tối đa 10 lần/phút mỗi IP
    if (limited('ice:' + ip, 10)) return { err: 'Thao tác quá nhanh, đợi một chút' };
    // phải đang thật sự kết nối (WebSocket mở) vào một phòng, không chỉ vừa gọi lệnh tạo phòng (F-08)
    const pids = new Set([pid, pidOf(token)]);
    const inRoom = [...sockets.values()].some(set => [...set].some(ws => pids.has(ws.pid)));
    if (!inRoom) return { err: 'Bạn chưa ở trong phòng nào' };
    return { iceServers: await ICE.iceServers(process.env, log) };
  }
  const ident = { pid: user ? user.pid : undefined, gender: b.gender || (user && user.gender) };
  const nameOf = () => b.name || (user && user.name);
  const avOf = () => b.av || (user && user.av);
  if (a === 'create') {
    if (rooms.size >= C.MAX_ROOMS) return { err: 'Máy chủ đang quá đông phòng, thử lại sau ít phút' };
    const code = newCode();
    const game = Games.get(b.game);   // mặc định: Sâm
    const room = new game.Room(code, deps());
    room.settings = game.normalizeSettings(b.settings, room.settings);
    room.addHuman(token, nameOf(), avOf(), ident);
    rooms.set(code, room);
    room.commit();
    return { code };
  }
  if (a === 'join') {
    const room = rooms.get(String(b.room || '').toUpperCase());
    if (!room || room.closed) return notFound(ip);
    // tài khoản đang ngồi trong phòng từ thiết bị khác: chuyển ghế sang thiết bị này
    if (user && room.auth(token) < 0 && room.players.some(p => p.pid === user.pid && !p.bot)) { room.rebind(user.pid, token); room.commit(); }
    const i = room.auth(token);
    if (i >= 0) {
      // vào lại: cập nhật tên/avatar nếu đang không chơi
      if (b.name && (room.phase === 'lobby' || room.phase === 'over')) {
        room.players[i].name = cleanName(b.name); room.players[i].av = cleanAv(b.av); room.commit();
      }
      return { code: room.code };
    }
    if (room.phase !== 'lobby' && room.phase !== 'over') return { err: 'Phòng đang chơi dở, đợi hết ván rồi vào', canWatch: true };
    const maxP = Games.get(room.game).maxPlayers;
    if (room.players.length >= maxP) return { err: `Phòng đã đủ ${maxP} người`, canWatch: true };
    room.removeSpectator(pid, true);   // đang xem thì chuyển sang ngồi chơi
    room.removeSpectator(pidOf(token), true);
    room.addHuman(token, nameOf(), avOf(), ident);
    room.log = `${room.players[room.players.length - 1].name} vào phòng`;
    room.commit();
    return { code: room.code };
  }
  if (a === 'watch') {
    const room = rooms.get(String(b.room || '').toUpperCase());
    if (!room || room.closed) return notFound(ip);
    if (user) room.rebind(user.pid, token);
    if (room.auth(token) >= 0) return { code: room.code };   // đã là người chơi
    if (!room.addSpectator(token, nameOf(), avOf(), ident)) return { err: 'Phòng đã đủ người xem' };
    room.commit();
    return { code: room.code, spectator: true };
  }
  if (a === 'history') {
    const games = await store.gamesFor(pid, 50);
    return { games: games.map(g => summarize(g, pid)) };
  }
  if (a === 'stats') {
    const id = Games.has(b.game) ? b.game : 'sam';
    const game = Games.get(id);
    if (typeof game.stats !== 'function') return { game: id, stats: null };
    const games = await store.gamesFor(pid, 1000, id);
    return { game: id, stats: game.stats(games, pid) };
  }
  if (a === 'replay') {
    const g = await store.getGame(String(b.game || ''));
    if (!g || !g.endedAt) return { err: 'Không tìm thấy ván hoặc ván chưa kết thúc' };
    let seat = g.players.findIndex(p => p.pid === pid);
    if (seat < 0) seat = g.players.findIndex(p => p.pid === pidOf(token));
    if (seat < 0) return { err: 'Bạn không có trong ván này nên không xem lại được' };
    const game = Games.has(g.game) ? Games.GAMES[g.game] : null;
    if (!game || typeof game.replay !== 'function') return { err: 'Game này chưa hỗ trợ xem lại' };
    return {
      replay: Object.assign({
        id: g.id, game: g.game, room: g.room, no: g.no, startedAt: g.startedAt, endedAt: g.endedAt, seat,
        players: g.players.map(p => ({ name: p.name, av: p.av, bot: p.bot, gender: p.gender || 'nam' })), result: g.result,
      }, game.replay(g, seat)),
    };
  }
  return { err: 'Lệnh không hợp lệ' };
}

// Một dòng lịch sử: phần chung do nền tảng điền, phần riêng (tiêu đề, thắng thua, điểm) do game điền.
function summarize(g, pid) {
  const seat = g.players.findIndex(p => p.pid === pid);
  const game = Games.has(g.game) ? Games.GAMES[g.game] : null;
  const r = g.result || {};
  const own = game && typeof game.summarize === 'function'
    ? game.summarize(g, seat)
    : { title: r.title, win: r.winner === seat, delta: g.deltas ? g.deltas[seat] : 0 };
  return Object.assign({
    id: g.id, game: g.game || 'sam', room: g.room, no: g.no, endedAt: g.endedAt,
    players: g.players.map(p => ({ name: p.name, av: p.av })), seat,
  }, own);
}

/* ---------------- HTTP ---------------- */
const PUB = path.join(__dirname, '..', '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon',
};

// Header bảo mật cho trang và file tĩnh (F-12). Google Sign-In cần accounts.google.com; font lấy từ Google Fonts.
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' https://accounts.google.com/gsi/client",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob: https://*.googleusercontent.com",
    "media-src 'self' blob:",
    "connect-src 'self' ws: wss: https://accounts.google.com/gsi/",
    "frame-src https://accounts.google.com/gsi/",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; '),
};
function sendPlain(res, code, text) {
  res.writeHead(code, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, SEC_HEADERS));
  res.end(text || '');
}

function serveStatic(req, res, pathname) {
  let rel;
  // đường dẫn sai định dạng (vd "/%") từng làm sập cả máy chủ (F-01): trả 400
  try { rel = decodeURIComponent(pathname); } catch (e) { return sendPlain(res, 400, 'Đường dẫn không hợp lệ'); }
  if (rel.includes('\0')) return sendPlain(res, 400, 'Đường dẫn không hợp lệ');
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(PUB, rel));
  if (!file.startsWith(PUB + path.sep)) return sendPlain(res, 403);
  fs.stat(file, (e, st) => {
    if (e || !st.isFile()) return sendPlain(res, 404, 'Không tìm thấy');
    const ext = path.extname(file);
    const audio = ext === '.ogg' || ext === '.mp3';
    res.writeHead(200, Object.assign({
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': audio ? 'public, max-age=604800' : 'no-cache',
    }, SEC_HEADERS));
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
}

function handleHttp(req, res) {
  let u;
  // "//" hoặc URL lạ làm new URL() ném lỗi và từng làm sập cả máy chủ (F-01): trả 400
  try { u = new URL(req.url, 'http://x'); } catch (e) { return sendPlain(res, 400, 'Đường dẫn không hợp lệ'); }
  // /healthz: nhẹ, không chạm DB, luôn 200. Dùng để giữ app thức trên Render (xem keep-awake.js).
  if (u.pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(req.method === 'HEAD' ? undefined : 'ok');
  }
  if (u.pathname === '/health') {
    // Công khai chỉ trả trạng thái (F-11). Chi tiết (biến TURN, nguồn IP, lỗi DB, số phòng) cần /health?key=<HEALTH_KEY>.
    const detail = !!C.HEALTH_KEY && u.searchParams.get('key') === C.HEALTH_KEY;
    const body = {
      ok: ready && !(store.lastError && (!store.lastOk || store.lastError.at > store.lastOk)),
      version: VERSION, storage: store.kind,
    };
    if (detail) {
      Object.assign(body, {
        uptimeSec: Math.round((Date.now() - started) / 1000),
        news: News.status(), turn: ICE.status(), turnEnv: ICE.envNames(), ipFrom: ipSources(), rooms: rooms.size,
        sockets: [...sockets.values()].reduce((s, x) => s + x.size, 0), wsIps: ipConns.size, lastStoreError: store.lastError,
      });
      // số liệu riêng của từng game (vd máy chơi cờ tướng: lượt tìm đang chờ, thời gian tìm trung bình)
      for (const g of Object.values(Games.GAMES)) if (typeof g.health === 'function') (body.games || (body.games = {}))[g.id] = g.health();
    }
    store.ping().then(() => (body.db = 'ok'), e => { body.db = detail ? 'error: ' + e.message : 'error'; body.ok = false; }).finally(() => {
      res.writeHead(body.ok ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    });
    return;
  }
  if (req.method === 'POST' && u.pathname === '/api') {
    let body = '', big = false;
    req.on('error', () => {});
    req.on('data', c => {
      if (big) return;
      body += c;
      if (body.length > 20000) { big = true; sendPlain(res, 413); req.destroy(); }
    });
    req.on('end', async () => {
      if (big) return;
      let out;
      try { out = await api(JSON.parse(body), clientIp(req)); }
      catch (e) { log('api error', e && e.message); out = { err: 'Yêu cầu lỗi' }; }
      if (res.headersSent) return;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(out));
    });
    return;
  }
  if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, u.pathname);
  sendPlain(res, 405);
}
const server = http.createServer((req, res) => {
  // một yêu cầu lỗi không bao giờ được kéo sập cả máy chủ
  try { handleHttp(req, res); } catch (e) {
    log('http error', req.method, String(req.url).slice(0, 200), e && e.message);
    try { if (!res.headersSent) sendPlain(res, 400); else res.destroy(); } catch (x) { /* bỏ qua */ }
  }
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
wss.on('connection', onSocket);
wss.on('error', e => log('wss error', e && e.message));

// heartbeat + chuyển chủ phòng + AFK + dọn phòng bỏ hoang
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 25000);
setInterval(() => {
  const now = Date.now();
  for (const r of rooms.values()) {
    if (r.closed) continue;
    if (r.tick()) r.commit();
    const live = sockets.get(r.code);
    if (live && live.size) continue;
    // phòng tạo ra mà chưa ai kết nối vào quá vài phút: dọn luôn (F-06)
    if (!r.everConnected && now - (r.created || r.touched) > C.ROOM_ORPHAN_MS) { r.close(); continue; }
    if (now - r.touched > C.ROOM_IDLE_MS) r.close();
  }
}, 2000);

/* ---------------- khởi động ---------------- */
async function boot() {
  await store.init();
  const snaps = await store.loadRooms();
  for (const s of snaps) {
    try {
      // v: 2 là định dạng hiện tại. Phòng kế thừa BaseRoom trước bản 3.9 lỡ ghi v: 1 (cùng định dạng) nên vẫn nhận;
      // v: 1 của Sâm là định dạng rất cũ thì bỏ.
      if (!s || !(s.v === 2 || (s.v === 1 && s.game && s.game !== 'sam' && Games.has(s.game)))) continue;
      const r = Games.get(s.game || 'sam').Room.restore(s, deps());
      if (!r.humans().length) { store.deleteRoom(r.code); continue; }
      r.everConnected = true;   // phòng khôi phục sau khởi động lại: giữ thời gian chờ mọi người vào lại như cũ
      rooms.set(r.code, r);
    } catch (e) { log('restore failed', s && s.code, e.message); }
  }
  ready = true;
  // dọn phiên đăng nhập đã hết hạn lúc khởi động và mỗi ngày (F-10)
  const purge = () => store.purgeSessions().then(n => n && log('đã dọn', n, 'phiên hết hạn'), e => log('dọn phiên lỗi', e.message));
  purge();
  setInterval(purge, 24 * 3600 * 1000).unref();
  log(`Sâm Dứa ${VERSION} | games=${Games.list().map(g => g.id).join(',')} | storage=${store.kind} | rooms restored=${rooms.size}`);
}

server.listen(C.PORT, () => {
  log(`Đang chạy: http://localhost:${C.PORT}`);
  // Tắt mặc định (20/12/2026): ít người chơi, để app ngủ cho đỡ tốn giờ Render free. Bật lại: KEEP_AWAKE=1
  if (process.env.KEEP_AWAKE === '1') startKeepAwake({ log });
});
boot().catch(e => { log('BOOT FAILED', e); process.exit(1); });

async function shutdown(sig) {
  log('shutdown', sig);
  for (const r of rooms.values()) if (!r.closed) { r.commit(); }
  try { await store.close(); } catch (e) {}
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
// lỗi không ai bắt: ghi log đầy đủ để còn biết (F-18); Promise lỗi thì chỉ ghi log, không làm sập máy chủ
process.on('unhandledRejection', e => log('unhandledRejection', e && (e.stack || e.message || e)));
process.on('SIGINT', () => shutdown('SIGINT'));

module.exports = { server, rooms, store };
