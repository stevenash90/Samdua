// Test đầu-cuối: chạy server thật (tiến trình riêng), client WebSocket thật, lưu trữ thật.
// Postgres: đặt TEST_DATABASE_URL (database sẽ bị xoá sạch bảng). Không có thì dùng file JSON tạm.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const WebSocket = require('ws');

const ROOT = path.join(__dirname, '..', '..');
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://localhost:${PORT}`;
const PG = process.env.TEST_DATABASE_URL || '';
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'samdua-e2e-'));
const ENV = Object.assign({}, process.env, {
  BOT_NEWS: '0',
  PORT: String(PORT), DATABASE_URL: PG, DATA_DIR, BOT_MS: '60', TURN_MS: '15000', SAM_MS: '1500', REVEAL_MS: '400',
  HOST_GRACE_MS: '1500', AFK_MS: '60000', HEALTH_KEY: 'e2e-health-key', ROOM_ORPHAN_MS: '3000',
});
let srv = null;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function startServer() {
  srv = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stdout.on('data', d => process.env.E2E_VERBOSE && process.stdout.write(d));
  srv.stderr.on('data', d => process.stderr.write(d));
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(BASE + '/health?key=e2e-health-key'); if (r.ok) return r.json(); } catch (e) {}
    await sleep(100);
  }
  throw new Error('server không lên');
}
async function stopServer(sig = 'SIGTERM') {
  if (!srv) return;
  const p = new Promise(r => srv.once('exit', r));
  srv.kill(sig);
  await p;
  srv = null;
}
async function api(body) {
  const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify(body) });
  return r.json();
}

class Client {
  constructor(token, name) { this.token = token; this.name = name; this.S = null; this.events = []; this.pend = new Map(); this.n = 0; this.waiters = []; this.uid = Math.random().toString(36).slice(2, 8); }
  connect(room) {
    this.room = room;
    return new Promise((res, rej) => {
      const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
      this.ws = ws;
      ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', token: this.token, room })));
      ws.on('message', b => {
        const m = JSON.parse(b);
        if (m.t === 'state') { this.S = m.s; this.events.push(...(m.ev || [])); res(); this.waiters = this.waiters.filter(w => !w()); }
        if (m.t === 'ack') { const p = this.pend.get(m.cid); if (p) { this.pend.delete(m.cid); p(m); } }
        if (m.t === 'gone') { this.gone = true; res(); }
      });
      ws.on('error', rej);
    });
  }
  act(a, data = {}, cid) {
    cid = cid || this.name + '-' + this.uid + '-' + (++this.n);
    return new Promise(res => { this.pend.set(cid, res); this.ws.send(JSON.stringify(Object.assign({ t: 'act', a, cid }, data))); });
  }
  until(pred, ms = 8000) {
    if (this.S && pred(this.S)) return Promise.resolve(this.S);
    return new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error(this.name + ' timeout chờ trạng thái; phase=' + (this.S && this.S.phase))), ms);
      this.waiters.push(() => { if (this.S && pred(this.S)) { clearTimeout(to); res(this.S); return true; } return false; });
    });
  }
  close() { return new Promise(r => { if (!this.ws || this.ws.readyState > 1) return r(); this.ws.once('close', r); this.ws.close(); }); }
}

// Mỗi client tự chơi bằng gợi ý AI khi tới lượt
async function playUntilOver(clients, onStep) {
  for (let guard = 0; guard < 600; guard++) {
    const S = clients[0].S;
    if (S.phase === 'over') return S;
    for (const c of clients) {
      const s = c.S;
      if (s.phase === 'sam' && s.samPending) await c.act('sam', { yes: false });
      if (s.phase === 'play' && s.turn === s.you && !s.pause) {
        const r = await c.act('suggest');
        if (r.suggest && r.suggest.cards) await c.act('play', { cards: r.suggest.cards, v: s.turnId });
        else await c.act('pass', { v: s.turnId });
        if (onStep) await onStep();
      }
    }
    await sleep(40);
  }
  throw new Error('ván không kết thúc');
}

test.before(async () => {
  if (PG) {
    const { Client: PgClient } = require('pg');
    const c = new PgClient({ connectionString: PG });
    await c.connect();
    await c.query('DROP TABLE IF EXISTS game_events, games, rooms, room_events, sessions, users, schema_migrations CASCADE');
    await c.end();
  }
  const h = await startServer();
  assert.strictEqual(h.storage, PG ? 'postgres' : 'file');
});
test.after(async () => { await stopServer(); });

const A = 'e2e-token-AAAAAAAAAAAAAA', B = 'e2e-token-BBBBBBBBBBBBBB', X = 'e2e-token-XXXXXXXXXXXXXX';
let room, gameId1;

test('tạo phòng, vào phòng, token giả không vào được', async () => {
  const r = await api({ a: 'create', token: A, name: 'An', av: '🐸', settings: { replayPolicy: 'own', pauseLimitMs: 0 } });
  assert.ok(r.code);
  room = r.code;
  assert.ok((await api({ a: 'join', token: B, name: 'Bình', av: '🐼', room })).code);
  const x = new Client(X, 'x');
  await x.connect(room);
  assert.ok(x.gone, 'token không có trong phòng bị từ chối');
  await x.close();
});

test('chơi trọn ván qua WebSocket; lệnh lặp cid không xử lý 2 lần; người không phải chủ phòng không pause được', async () => {
  const a = new Client(A, 'a'), b = new Client(B, 'b');
  await a.connect(room); await b.connect(room);
  assert.strictEqual(a.S.you, 0); assert.strictEqual(b.S.you, 1);
  assert.strictEqual((await a.act('addBot')).err, undefined);
  assert.match((await b.act('start')).err, /Chỉ chủ phòng/);
  await a.act('start');
  await a.until(s => s.phase === 'sam' || s.phase === 'play' || s.phase === 'reveal' || s.phase === 'over');
  assert.ok(Array.isArray(a.S.hand));
  assert.ok(!b.events.some(e => e.type === 'deal' && e.hands), 'không gửi bài kín qua sự kiện');
  if (a.S.phase === 'sam') {
    assert.match((await b.act('pause')).err, /Chỉ chủ phòng/);
    await a.act('sam', { yes: false }, 'dup-1');
    const again = await a.act('sam', { yes: false }, 'dup-1');
    assert.ok(again.dup, 'cid lặp trả về kết quả cũ');
  }
  const S = await playUntilOver([a, b]);
  assert.strictEqual(S.phase, 'over');
  assert.ok(S.result && S.result.rows.length === 3);
  assert.strictEqual(S.result.rows.reduce((s, r) => s + r.delta, 0), 0);
  assert.ok(a.events.some(e => e.type === 'end'));
  const reveal = a.events.filter(e => e.type === 'result');
  assert.strictEqual(reveal.length, 1);
  gameId1 = S.gameId;
  await a.close(); await b.close();
});

test('xem lại: chỉ người trong ván; chính sách "bài mình" che bài người khác; lịch sử & thống kê', async () => {
  await sleep(200);
  const ra = await api({ a: 'replay', token: A, game: gameId1 });
  assert.ok(ra.replay, JSON.stringify(ra));
  const deal = ra.replay.events.find(e => e.type === 'deal');
  assert.ok(deal.hands[0].every(c => c >= 0), 'thấy bài mình');
  assert.ok(deal.hands[1].every(c => c === -1), 'không thấy bài người khác');
  assert.ok(ra.replay.events.some(e => e.type === 'end'));
  const seqs = ra.replay.events.map(e => e.seq);
  assert.deepStrictEqual(seqs, seqs.slice().sort((x, y) => x - y));
  assert.strictEqual(new Set(seqs).size, seqs.length);
  const rx = await api({ a: 'replay', token: X, game: gameId1 });
  assert.match(rx.err, /không có trong ván/);
  assert.strictEqual(ra.replay.game, 'sam');
  const h = await api({ a: 'history', token: A });
  assert.strictEqual(h.games.length, 1);
  assert.strictEqual(h.games[0].game, 'sam', 'mỗi dòng lịch sử ghi rõ game');
  assert.strictEqual(typeof h.games[0].delta, 'number');
  const st = await api({ a: 'stats', token: B });
  assert.strictEqual(st.stats.games, 1);
  assert.strictEqual(st.game, 'sam');
  const st2 = await api({ a: 'stats', token: B, game: 'sam' });
  assert.deepStrictEqual(st2.stats, st.stats);
  // game không có thống kê (Ma Sói chưa lưu ván): trả rỗng, không lỗi
  const st3 = await api({ a: 'stats', token: B, game: 'masoi' });
  assert.ok(!st3.err && st3.stats === null);
});

test('mất kết nối giữa lượt: không tự bỏ lượt; chủ phòng mất kết nối thì chuyển quyền', async () => {
  const a = new Client(A, 'a'), b = new Client(B, 'b');
  await a.connect(room); await b.connect(room);
  assert.strictEqual((await a.act('start')).err, undefined);
  await a.until(s => s.gameNo === 2);
  if (a.S.phase === 'sam') { await a.act('sam', { yes: false }); await b.act('sam', { yes: false }); }
  await a.until(s => s.phase !== 'sam');
  if (a.S.phase !== 'play') return; // ăn trắng: bỏ qua
  // chờ tới lượt của B
  for (let i = 0; i < 200 && !(b.S.phase === 'play' && b.S.turn === 1); i++) {
    if (a.S.turn === 0) { const r = await a.act('suggest'); if (r.suggest.cards) await a.act('play', { cards: r.suggest.cards, v: a.S.turnId }); else await a.act('pass', { v: a.S.turnId }); }
    await sleep(30);
  }
  if (b.S.phase !== 'play') return;
  const turnId = b.S.turnId;
  await b.close();
  await a.until(s => s.wait && s.wait.idx === 1);
  assert.ok(a.S.timer.frozen, 'đồng hồ đóng băng');
  await sleep(600);
  assert.strictEqual(a.S.turnId, turnId, 'không tự bỏ lượt');
  await b.connect(room);
  await b.until(s => !s.wait);
  assert.ok(b.S.timer.left >= 9000, 'còn ít nhất ~10 giây');
  // chủ phòng (A) rớt mạng quá thời gian chờ → B thành chủ phòng
  await a.close();
  await b.until(s => s.host === 1, 6000);
  assert.strictEqual(b.S.host, 1);
  assert.ok(b.S.hostLog.some(x => x.reason === 'host_offline'));
  await b.close();
});

test('khởi động lại server giữa ván: không mất dữ liệu, ván tự tạm dừng, tiếp tục đúng lượt, không tính tiền 2 lần', async () => {
  const a = new Client(A, 'a'), b = new Client(B, 'b');
  await a.connect(room); await b.connect(room);
  const host = b.S.host === 1 ? b : a;
  await b.until(s => s.phase !== 'reveal');
  await sleep(100);
  if (b.S.phase === 'over' || b.S.phase === 'lobby') {
    const r = await host.act('start');
    assert.ok(!r.err, 'start: ' + r.err + ' host=' + b.S.host + ' phase=' + b.S.phase);
  }
  await a.until(s => s.phase !== 'over' && s.phase !== 'lobby');
  if (a.S.phase === 'sam') { await a.act('sam', { yes: false }); await b.act('sam', { yes: false }); }
  await a.until(s => s.phase === 'play' || s.phase === 'over');
  if (a.S.phase !== 'play') return;
  if (a.S.pause) await host.act('resume');
  // đánh vài nước
  for (let k = 0; k < 4; k++) {
    for (const c of [a, b]) if (c.S.phase === 'play' && c.S.turn === c.S.you && !c.S.pause) {
      const r = await c.act('suggest'); if (r.suggest.cards) await c.act('play', { cards: r.suggest.cards, v: c.S.turnId }); else await c.act('pass', { v: c.S.turnId });
    }
    await sleep(150);
  }
  if (a.S.phase !== 'play') return;
  const before = { hand: a.S.hand.slice(), turn: a.S.turn, turnId: a.S.turnId, scores: a.S.players.map(p => p.score), piles: JSON.stringify(a.S.piles) };
  await a.close(); await b.close();
  await sleep(300);
  await stopServer('SIGKILL');   // mô phỏng sập máy chủ
  const h = await startServer();
  assert.strictEqual(h.rooms >= 1, true);
  const a2 = new Client(A, 'a2'), b2 = new Client(B, 'b2');
  await a2.connect(room); await b2.connect(room);
  assert.ok(!a2.gone, 'token cũ vẫn vào lại được sau restart');
  assert.deepStrictEqual(a2.S.hand, before.hand, 'giữ nguyên bài trên tay');
  assert.strictEqual(a2.S.turn, before.turn);
  assert.strictEqual(a2.S.turnId, before.turnId);
  assert.deepStrictEqual(a2.S.players.map(p => p.score), before.scores);
  assert.deepStrictEqual(a2.S.piles, JSON.parse(before.piles), 'bài đã đánh còn trên bàn');
  assert.ok(a2.S.pause && a2.S.pause.kind === 'system', 'ván tự tạm dừng sau restart');
  const host2 = a2.S.host === 0 ? a2 : b2;
  const other = host2 === a2 ? b2 : a2;
  assert.match((await other.act('resume')).err, /Chỉ chủ phòng/);
  assert.match((await other.act('play', { cards: other.S.hand.slice(0, 1), v: other.S.turnId })).err || 'x', /tạm dừng|Chưa đến lượt/);
  await host2.act('resume');
  await a2.until(s => !s.pause);
  const S = await playUntilOver([a2, b2]);
  const total = S.players.reduce((s, p) => s + p.score, 0);
  assert.strictEqual(total, 0, 'tổng điểm vẫn bằng 0');
  await sleep(200);
  // điểm trong phòng = tổng deltas của các ván đã lưu (không ván nào bị tính 2 lần)
  const hist = await api({ a: 'history', token: A });
  const sumA = hist.games.reduce((s, g) => s + g.delta, 0);
  assert.strictEqual(sumA, S.players[0].score);
  const ids = hist.games.map(g => g.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  await a2.close(); await b2.close();
});

test('khởi động lại server: phòng Ma Sói (lớp phòng nền) vẫn còn, kể cả đang giữa ván', async () => {
  const M = 'e2e-token-MMMMMMMMMMMMMM';
  const lobby = await api({ a: 'create', token: M, name: 'Mai', av: '🦊', game: 'masoi', settings: { private: true } });
  const busy = await api({ a: 'create', token: M, name: 'Mai', av: '🦊', game: 'masoi', settings: { private: true } });
  assert.ok(lobby.code && busy.code);
  const m1 = new Client(M, 'm1'), m2 = new Client(M, 'm2');
  await m1.connect(lobby.code); await m2.connect(busy.code);
  assert.strictEqual(m2.S.game, 'masoi');
  for (let k = 0; k < 4; k++) assert.ok(!(await m2.act('addBot')).err);
  assert.ok(!(await m2.act('start')).err);
  await m2.until(s => s.phase !== 'lobby');
  const phase = m2.S.phase, gameNo = m2.S.gameNo, names = m2.S.players.map(p => p.name);
  await m1.close(); await m2.close();
  await sleep(300);
  await stopServer('SIGKILL');
  await startServer();
  const a = new Client(M, 'm1b'), b = new Client(M, 'm2b');
  await a.connect(lobby.code); await b.connect(busy.code);
  assert.ok(!a.gone, 'phòng Ma Sói đang chờ còn sau khi khởi động lại');
  assert.ok(!b.gone, 'phòng Ma Sói đang chơi còn sau khi khởi động lại');
  assert.strictEqual(a.S.game, 'masoi');
  assert.strictEqual(a.S.phase, 'lobby');
  assert.strictEqual(b.S.gameNo, gameNo);
  assert.deepStrictEqual(b.S.players.map(p => p.name), names);
  assert.notStrictEqual(b.S.phase, 'lobby', 'ván đang chơi không bị mất (lúc lưu: ' + phase + ')');
  // người cuối rời thì phòng đóng ngay, máy chủ trả "gone" thay cho ack: không chờ ack
  a.act('leave'); b.act('leave');
  await sleep(200);
  await a.close(); await b.close();
});

test('Cờ tướng: hai người chơi, khởi động lại máy chủ giữa ván rồi chơi tiếp tới hết, ván vào lịch sử', async () => {
  const P = 'e2e-token-PPPPPPPPPPPPPP', Q = 'e2e-token-QQQQQQQQQQQQQQ';
  const { code } = await api({ a: 'create', token: P, name: 'Phong', av: '🐯', game: 'cotuong', settings: { baseMs: 300000, incMs: 3000, private: true } });
  assert.ok(code);
  assert.ok((await api({ a: 'join', token: Q, name: 'Quân', av: '🐼', room: code })).code);
  const third = await api({ a: 'join', token: X, name: 'Xuân', av: '🦊', room: code });
  assert.match(third.err, /đủ 2 người/);
  const p = new Client(P, 'p'), q = new Client(Q, 'q');
  await p.connect(code); await q.connect(code);
  assert.strictEqual(p.S.game, 'cotuong');
  assert.ok(!(await p.act('start')).err);
  await p.until(s => s.phase === 'play');
  const byRed = () => (p.S.g.red === p.S.you ? [p, q] : [q, p]);
  let [red, black] = byRed();
  const sq = (r, c) => r * 9 + c;
  const go = async (c, r1, c1, r2, c2) => {
    const res = await c.act('move', { from: sq(r1, c1), to: sq(r2, c2) });
    assert.ok(!res.err, res.err);
  };
  await go(red, 7, 7, 7, 4);
  await black.until(s => s.g.legal.length > 0);
  await go(black, 0, 1, 2, 2);
  await red.until(s => s.g.ply === 2 && s.g.legal.length > 0);
  await go(red, 9, 7, 7, 6);
  await black.until(s => s.g.ply === 3);
  assert.strictEqual(black.S.g.moves[0][2], 'Pháo 2 bình 5');
  const board = black.S.g.board, redSeat = black.S.g.red;
  await p.close(); await q.close();
  await sleep(300);
  await stopServer('SIGKILL');
  await startServer();
  const p2 = new Client(P, 'p2'), q2 = new Client(Q, 'q2');
  await p2.connect(code);
  assert.ok(!p2.gone);
  assert.strictEqual(p2.S.g.board, board, 'giữ nguyên thế cờ');
  assert.strictEqual(p2.S.g.ply, 3);
  assert.strictEqual(p2.S.g.red, redSeat);
  assert.ok(p2.S.g.clock.frozen, 'đồng hồ đứng chờ mọi người vào lại');
  await q2.connect(code);
  await p2.until(s => !s.g.clock.frozen, 6000);
  [red, black] = p2.S.g.red === p2.S.you ? [p2, q2] : [q2, p2];
  await black.until(s => s.g.legal.length > 0);
  assert.ok(!(await black.act('move', { from: sq(0, 7), to: sq(2, 6) })).err, 'chơi tiếp sau khởi động lại');
  await red.until(s => s.g.ply === 4);
  assert.ok(!(await red.act('resign')).err);
  await black.until(s => s.phase === 'over');
  assert.strictEqual(black.S.g.result.reason, 'resign');
  assert.strictEqual(black.S.g.result.winner, black.S.you);
  await sleep(300);
  const hist = await api({ a: 'history', token: Q });
  const row = hist.games.find(g => g.game === 'cotuong');
  assert.ok(row, 'ván cờ có trong lịch sử');
  assert.match(row.title, /đầu hàng/);
  const st = await api({ a: 'stats', token: Q, game: 'cotuong' });
  assert.strictEqual(st.stats.games, 1);
  const rp = await api({ a: 'replay', token: P, game: row.id });
  assert.strictEqual(rp.replay.game, 'cotuong');
  assert.deepStrictEqual(rp.replay.events.filter(e => e.type === 'move').map(e => e.text).slice(0, 2), ['Pháo 2 bình 5', 'Mã 2 tiến 3']);
  p2.act('leave'); q2.act('leave');
  await sleep(200);
  await p2.close(); await q2.close();
});

test('người xem: vào giữa ván, không nhận bài kín, chat được, không thao tác được', async () => {
  const S = 'e2e-token-SSSSSSSSSSSSSS';
  const a = new Client(A, 'a');
  await a.connect(room);
  const host = a.S.host === 0 ? a : null;
  if (host && (a.S.phase === 'over' || a.S.phase === 'lobby')) await a.act('start');
  if (a.S.phase !== 'lobby' && a.S.phase !== 'over') {
    const j = await api({ a: 'join', token: S, name: 'Hóng', room });
    assert.ok(j.canWatch, 'đang chơi thì được mời vào xem');
  }
  const w = await api({ a: 'watch', token: S, name: 'Hóng', av: '👀', room });
  assert.ok(w.code);
  const s = new Client(S, 's');
  await s.connect(room);
  assert.strictEqual(s.S.role, 'spec');
  assert.deepStrictEqual(s.S.hand, []);
  assert.strictEqual(s.S.you, -1);
  assert.ok(s.events.every(e => !e.hands));
  assert.match((await s.act('play', { cards: [0] })).err, /Người xem/);
  assert.strictEqual((await s.act('chat', { text: 'hóng ván' })).err, undefined);
  await a.until(st => st.chat.some(m => m.kind === 'spec' && m.text === 'hóng ván'));
  const r = await api({ a: 'replay', token: S, game: gameId1 });
  assert.match(r.err, /không có trong ván/);
  await s.act('leave');
  await a.until(st => !st.spectators.length);
  await s.close(); await a.close();
});

test('tài khoản: đăng ký, chơi ở máy 1, đăng nhập máy 2 thấy lịch sử và vào lại đúng ghế', async () => {
  const D1 = 'e2e-device-ONE-11111111', D2 = 'e2e-device-TWO-22222222';
  const reg = await api({ a: 'register', token: D1, username: 'e2e_user', password: 'matkhau123', name: 'Thành viên', gender: 'nu', claim: true });
  assert.ok(reg.session, JSON.stringify(reg));
  assert.strictEqual((await api({ a: 'register', token: D1, username: 'E2E_USER', password: 'xxxxxx' })).err.includes('đã có'), true);
  const me = await api({ a: 'me', token: D1, session: reg.session });
  assert.strictEqual(me.user.gender, 'nu');
  const c = await api({ a: 'create', token: D1, session: reg.session });
  const p1 = new Client(D1, 'm1');
  await p1.connect(c.code);
  assert.strictEqual(p1.S.players[0].name, 'Thành viên', 'tên lấy từ tài khoản');
  assert.strictEqual(p1.S.players[0].gender, 'nu');
  assert.strictEqual(p1.S.players[0].member, true);
  await p1.act('addBot');
  await p1.act('start');
  await p1.until(s => s.gameNo === 1);
  const S = await playUntilOver([p1]);
  assert.strictEqual(S.phase, 'over');
  await sleep(300);
  // máy 2: đăng nhập cùng tài khoản
  const lg = await api({ a: 'login', token: D2, username: 'e2e_user', password: 'matkhau123' });
  assert.ok(lg.session);
  const h = await api({ a: 'history', token: D2, session: lg.session });
  assert.strictEqual(h.games.length, 1, 'lịch sử theo tài khoản, không theo máy');
  const st = await api({ a: 'stats', token: D2, session: lg.session });
  assert.strictEqual(st.stats.games, 1);
  const rp = await api({ a: 'replay', token: D2, session: lg.session, game: h.games[0].id });
  assert.ok(rp.replay);
  // khách trên máy 2 (không đăng nhập) thì không thấy
  assert.strictEqual((await api({ a: 'history', token: D2 })).games.length, 0);
  // vào lại phòng từ máy 2: nhận lại đúng ghế cũ
  const j = await api({ a: 'join', token: D2, session: lg.session, room: c.code });
  assert.strictEqual(j.code, c.code);
  const p2 = new Client(D2, 'm2');
  await p2.connect(c.code);
  assert.strictEqual(p2.S.you, 0);
  assert.strictEqual(p2.S.players.length, 2, 'không tạo ghế mới');
  // cập nhật hồ sơ + cấu hình giọng
  const pr = await api({ a: 'profile', token: D2, session: lg.session, settings: { voice: true, mcVol: 40 }, gender: 'nam' });
  assert.deepStrictEqual(pr.user.settings, { voice: true, mcVol: 40 });
  assert.strictEqual(pr.user.gender, 'nam');
  await api({ a: 'logout', token: D2, session: lg.session });
  assert.strictEqual((await api({ a: 'me', token: D2, session: lg.session })).user, null);
  await p1.close(); await p2.close();
});

test('Cờ tướng chơi với máy: tạo phòng là vào ván, máy (qua worker) đi lại, đầu hàng thì ván tính riêng, /health có số liệu máy', async () => {
  const V = 'e2e-token-VVVVVVVVVVVVVV';
  const { code } = await api({ a: 'create', token: V, name: 'Vy', av: '🐰', game: 'cotuong', settings: { vsBot: true, botLevel: 'easy', baseMs: 300000 } });
  assert.ok(code);
  const v = new Client(V, 'v');
  await v.connect(code);
  assert.strictEqual(v.S.phase, 'play');
  assert.strictEqual(v.S.settings.private, true);
  assert.ok(v.S.players.some(x => x.bot), 'có máy');
  // đi 3 nước của mình, mỗi lần chờ máy đáp lại
  for (let k = 0; k < 3; k++) {
    await v.until(s => s.g.legal.length > 0, 10000);
    const [from, to] = v.S.g.legal[0];
    const ply = v.S.g.ply;
    assert.ok(!(await v.act('move', { from, to })).err);
    await v.until(s => s.g.ply >= ply + 2 || s.phase !== 'play', 10000);
  }
  assert.ok(v.S.g.moves.length >= 6);
  assert.ok(!(await v.act('resign')).err);
  await v.until(s => s.phase === 'over');
  assert.strictEqual(v.S.g.result.vsBot, true);
  assert.strictEqual(v.S.g.result.botLevel, 'easy');
  const h = await (await fetch(BASE + '/health?key=e2e-health-key')).json();
  assert.ok(h.games && h.games.cotuong, '/health có số liệu máy cờ tướng');
  assert.ok(h.games.cotuong.levels.easy.n >= 3);
  assert.strictEqual(h.games.cotuong.pending, 0);
  assert.strictEqual((await (await fetch(BASE + '/health')).json()).games, undefined, 'công khai không lộ số liệu');
  await sleep(300);
  const st = await api({ a: 'stats', token: V, game: 'cotuong' });
  assert.strictEqual(st.stats.games, 0, 'ván với máy không tính vào ván với người');
  assert.strictEqual(st.stats.bot.easy[1], 1);
  v.act('leave');
  await sleep(200);
  await v.close();
});

test('Cờ úp: hai người chơi và một người xem; tin nhắn WebSocket không lộ quân úp; hết ván mở toàn bộ; lịch sử riêng', async () => {
  const U1 = 'e2e-token-U1U1U1U1U1U1U1', U2 = 'e2e-token-U2U2U2U2U2U2U2', W = 'e2e-token-WWWWWWWWWWWWWW';
  const { code } = await api({ a: 'create', token: U1, name: 'Uyên', av: '🦄', game: 'coup', settings: { allowUndo: true, private: true } });
  assert.ok(code);
  assert.ok((await api({ a: 'join', token: U2, name: 'Út', av: '🐣', room: code })).code);
  assert.ok((await api({ a: 'watch', token: W, name: 'Hóng', av: '👀', room: code })).code);
  const u1 = new Client(U1, 'u1'), u2 = new Client(U2, 'u2'), w = new Client(W, 'w');
  // ghi lại mọi tin nhắn thô người xem nhận được
  const raw = [];
  await u1.connect(code); await u2.connect(code); await w.connect(code);
  w.ws.on('message', b => raw.push(String(b)));
  assert.strictEqual(u1.S.game, 'coup');
  assert.strictEqual(u1.S.settings.allowUndo, false, 'Cờ úp không có xin đi lại');
  assert.ok(!(await u1.act('start')).err);
  await u1.until(s => s.phase === 'play');
  assert.strictEqual((u1.S.g.board.match(/[Xx]/g) || []).length, 30, '30 quân úp');
  // chơi tới khi có một quân úp bị ăn (ưu tiên nước ăn quân úp), tối đa 80 lượt
  let capDownAt = -1;
  const whoMoves = () => [u1, u2].find(c => c.S.phase === 'play' && c.S.g && c.S.g.legal.length);
  // đi ít nhất 4 lượt để ván không bị coi là ván hủy
  for (let k = 0; k < 80 && (capDownAt < 0 || w.S.g.ply < 4); k++) {
    for (let t = 0; t < 100 && !whoMoves() && u1.S.phase === 'play'; t++) await sleep(20);
    const mover = whoMoves();
    if (!mover) break;
    const g = mover.S.g;
    const capDown = g.legal.filter(([, to]) => 'Xx'.includes(g.board[to]));
    const [from, to] = capDown.length && capDownAt < 0 ? capDown[0] : g.legal[k % g.legal.length];
    const ply = g.ply;
    assert.ok(!(await mover.act('move', { from, to })).err);
    if (capDown.length && capDownAt < 0) capDownAt = ply + 1;
    await w.until(s => s.g.ply === ply + 1 || s.phase !== 'play');
  }
  assert.ok(capDownAt > 0, 'có quân úp bị ăn');
  await sleep(200);
  // người xem: mọi sự kiện ăn quân úp đều chỉ thấy X / x; không có trường hidden; trong khay có ?
  const moves = raw.map(m => JSON.parse(m)).filter(m => m.t === 'state').flatMap(m => m.ev || []).filter(e => e.type === 'move');
  assert.ok(moves.length > 0);
  for (const e of moves) if (e.capDown) assert.ok('Xx'.includes(e.cap), 'người xem không thấy quân úp bị ăn');
  assert.ok(raw.every(m => !m.includes('hidden')));
  assert.ok(/[Xx]/.test(w.S.g.caps.r + w.S.g.caps.b));
  // bên ăn thấy quân thật, bên mất thấy ?
  const capEv = c => c.events.filter(e => e.type === 'move' && e.capDown);
  const eaterSees = [u1, u2].map(c => capEv(c).some(e => !'Xx'.includes(e.cap)));
  assert.strictEqual(eaterSees.filter(Boolean).length, 1, 'chỉ một bên (bên ăn) thấy quân thật');
  // lật quân: ký hiệu có quân lật ra
  assert.ok(w.S.g.moves.some(m => / → /.test(m[2])));
  // hết ván mở toàn bộ
  if (w.S.phase === 'play') assert.ok(!(await u1.act('resign')).err);
  await w.until(s => s.phase === 'over');
  assert.ok(!/[Xx]/.test(w.S.g.board + w.S.g.caps.r + w.S.g.caps.b), 'hết ván mở toàn bộ');
  await sleep(300);
  const hist = await api({ a: 'history', token: U2 });
  const row = hist.games.find(g => g.game === 'coup');
  assert.ok(row, 'ván Cờ úp có trong lịch sử');
  const stU = await api({ a: 'stats', token: U2, game: 'coup' });
  assert.strictEqual(stU.stats.games, 1, JSON.stringify({ stU, row }));
  assert.strictEqual((await api({ a: 'stats', token: U2, game: 'cotuong' })).stats.games, 0, 'thống kê tách riêng');
  const rp = await api({ a: 'replay', token: U1, game: row.id });
  assert.strictEqual(rp.replay.variant, 'up');
  assert.ok(rp.replay.events.some(e => e.type === 'move' && e.rev), 'xem lại có quân lật');
  u1.act('leave'); u2.act('leave'); w.act('leave');
  await sleep(200);
  await u1.close(); await u2.close(); await w.close();
});

test('health check: công khai chỉ có trạng thái, chi tiết cần khoá (F-11)', async () => {
  const h = await (await fetch(BASE + '/health')).json();
  assert.strictEqual(h.ok, true);
  assert.strictEqual(h.db, 'ok');
  for (const k of ['turnEnv', 'ipFrom', 'lastStoreError', 'rooms', 'sockets']) assert.ok(!(k in h), `không công khai ${k}`);
  const d = await (await fetch(BASE + '/health?key=e2e-health-key')).json();
  assert.ok('rooms' in d && 'turnEnv' in d, 'có khoá thì xem được chi tiết');
  const w = await (await fetch(BASE + '/health?key=sai')).json();
  assert.ok(!('rooms' in w), 'khoá sai không xem được');
});

// gửi đường dẫn thô (fetch tự chuẩn hoá nên không gửi được "/%" hay "//")
function rawGet(p) {
  return new Promise(res => {
    const req = require('http').request({ host: 'localhost', port: PORT, path: p, method: 'GET' }, r => { r.resume(); r.on('end', () => res({ status: r.statusCode, headers: r.headers })); });
    req.on('error', e => res({ error: e.code }));
    req.end();
  });
}

test('đường dẫn sai định dạng không làm sập máy chủ (F-01)', async () => {
  for (const p of ['/%', '//', '/%E0%A4%A', '/..%2f..%2fpackage.json', '/%00', '/a/%c0%ae%c0%ae/']) {
    const r = await rawGet(p);
    assert.ok(!r.error, `${p}: kết nối không được đứt (${r.error})`);
    assert.ok(r.status >= 400 && r.status < 500, `${p} → ${r.status}`);
  }
  const h = await fetch(BASE + '/health');
  assert.strictEqual(h.status, 200, 'máy chủ vẫn sống');
});

test('header bảo mật trên trang (F-12)', async () => {
  const r = await fetch(BASE + '/');
  const csp = r.headers.get('content-security-policy') || '';
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /script-src 'self' https:\/\/accounts\.google\.com\/gsi\/client/);
  assert.strictEqual(r.headers.get('x-frame-options'), 'DENY');
  assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
  assert.match(r.headers.get('permissions-policy') || '', /microphone=\(self\)/);
});

test('mật khẩu TURN (ice): chỉ cấp cho người đang kết nối vào một phòng (F-08)', async () => {
  const out = await api({ a: 'ice', token: 'ice-nguoi-ngoai-' + Date.now() });
  assert.ok(out.err, 'người ngoài không xin được');
  const tok = 'ice-nguoi-choi-' + Date.now();
  const c = await api({ a: 'create', token: tok, name: 'Ice', av: '🐸' });
  assert.ok(c.code);
  assert.ok((await api({ a: 'ice', token: tok })).err, 'mới gọi lệnh tạo phòng (chưa kết nối) thì chưa cấp');
  const cl = new Client(tok, 'ice');
  await cl.connect(c.code);
  const ok = await api({ a: 'ice', token: tok });
  assert.ok(Array.isArray(ok.iceServers) && ok.iceServers.length, 'đang kết nối trong phòng thì nhận được');
  await cl.close();
});

test('gửi dồn tin WebSocket bị chặn; bật/tắt voice không ghi database (F-04)', async () => {
  const tok = 'flood-token-' + Date.now();
  const c = await api({ a: 'create', token: tok, name: 'Flood' });
  const cl = new Client(tok, 'flood');
  await cl.connect(c.code);
  await cl.act('vjoin', { mic: false });
  if (!PG) {
    // bật/tắt mic 10 lần (tốc độ bình thường): file phòng không bị ghi lại
    await sleep(300);
    const f = path.join(DATA_DIR, 'rooms', c.code + '.json');
    const m0 = fs.statSync(f).mtimeMs;
    for (let k = 0; k < 10; k++) await cl.act('vmic', { on: k % 2 === 0 });
    await sleep(300);
    assert.strictEqual(fs.statSync(f).mtimeMs, m0, 'bật/tắt voice không ghi database');
  }
  let states = 0, closed = false;
  cl.ws.on('message', b => { if (JSON.parse(b).t === 'state') states++; });
  cl.ws.on('close', () => { closed = true; });
  for (let k = 0; k < 400 && cl.ws.readyState === 1; k++) cl.ws.send(JSON.stringify({ t: 'act', a: 'vmic', on: k % 2 === 0 }));
  await sleep(800);
  assert.ok(states <= 60, `chỉ một phần tin được xử lý (${states})`);
  assert.ok(closed, 'gửi dồn quá nhiều thì bị ngắt kết nối');
  // kết nối mới gửi bình thường vẫn chơi được
  const cl2 = new Client(tok, 'flood2');
  await cl2.connect(c.code);
  assert.strictEqual((await cl2.act('addBot')).err, undefined);
  await cl2.close();
});

test('một người tối đa 3 kết nối vào cùng phòng (F-04)', async () => {
  const tok = 'many-sock-token-' + Date.now();
  const c = await api({ a: 'create', token: tok, name: 'Nhiều' });
  const cs = [];
  for (let k = 0; k < 4; k++) { const x = new Client(tok, 'm' + k); await x.connect(c.code); cs.push(x); await sleep(50); }
  await sleep(200);
  assert.ok(cs[0].gone, 'kết nối cũ nhất bị đóng');
  assert.ok(!cs[3].gone, 'kết nối mới vẫn dùng được');
  for (const x of cs) await x.close();
});

test('phòng tạo ra mà không ai kết nối thì bị dọn (F-06)', async () => {
  const tok = 'orphan-token-' + Date.now();
  const c = await api({ a: 'create', token: tok, name: 'Bỏ' });
  assert.ok(c.code);
  await sleep(5600);   // phòng bị dọn sau 3s, vòng dọn chạy mỗi 2s → chậm nhất ~5s
  const r = await api({ a: 'join', token: 'orphan-other-' + Date.now(), name: 'Khác', room: c.code });
  assert.match(r.err || '', /Không tìm thấy/);
});

test('tín hiệu voice có hạn mức riêng: bắt tay cả phòng không bị chặn (F-04)', async () => {
  const tA = 'sig-a-' + Date.now() + '-xxxxxx', tB = 'sig-b-' + Date.now() + '-xxxxxx';
  const c = await api({ a: 'create', token: tA, name: 'SigA' });
  assert.ok(c.code, JSON.stringify(c));
  await api({ a: 'join', token: tB, name: 'SigB', room: c.code });
  const a = new Client(tA, 'sa'), b = new Client(tB, 'sb');
  await a.connect(c.code); await b.connect(c.code);
  await a.act('vjoin', { mic: false }); await b.act('vjoin', { mic: false });
  await sleep(200);
  const bVid = b.S.voice.find(v => v.seat === 1).vid;
  let got = 0;
  b.ws.on('message', m => { if (JSON.parse(m).t === 'vsig') got++; });
  for (let k = 0; k < 150; k++) a.ws.send(JSON.stringify({ t: 'vsig', to: bVid, data: { candidate: 'c' + k } }));
  await sleep(500);
  assert.ok(got >= 150, `150 gói ICE gửi dồn đều tới nơi (${got})`);
  assert.strictEqual(a.ws.readyState, 1, 'không bị ngắt kết nối');
  await a.close(); await b.close();
});

test('dò mã phòng bị chặn (F-05) — chạy cuối vì khoá IP một phút', async () => {
  const tok = 'enum-token-' + Date.now();
  const res = [];
  for (let k = 0; k < 20; k++) res.push((await api({ a: 'watch', token: tok, room: 'Z' + String(k).padStart(3, '0') })).err);
  assert.ok(res.some(e => /sai mã phòng nhiều lần|quá nhanh/.test(e)), 'sau khoảng 15 lần sai thì bị chặn: ' + res.slice(-3).join(' | '));
});
