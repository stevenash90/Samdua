// Cờ úp: luật quân úp / quân đã lật, xáo quân, lật quân, ký hiệu, không lộ thông tin (view, eventsFor, dữ liệu cho máy),
// không có xin đi lại, lật quân đếm lại 120 lượt, hết ván mở toàn bộ, lưu / khôi phục.
process.env.CT_AI_SYNC = '1';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const E = require('../../../src/games/cotuong/engine');
const { notate } = require('../../../src/games/cotuong/notation');
const { fromEngine } = require('../../../src/games/cotuong/room');
const Games = require('../../../src/games');
const Brain = require('../../../src/games/cotuong/ai-worker');
const C = require('../../../src/games/cotuong/config');

const Room = Games.get('coup').Room;
const sq = (r, c) => E.at(r, c);
const flush = () => new Promise(r => setImmediate(r));
function mk(pieces, turn = 'r', down = []) {
  const board = new Array(90).fill(null);
  for (const [p, r, c] of pieces) board[sq(r, c)] = p;
  return { board, turn, down: new Set(down.map(([r, c]) => sq(r, c))), coup: true };
}
const targets = (pos, r, c) => E.legalMoves(pos).filter(m => m.from === sq(r, c)).map(m => m.to).sort((a, b) => a - b);
const list = (...rc) => rc.map(([r, c]) => sq(r, c)).sort((a, b) => a - b);

/* ---------------- engine ---------------- */
test('thế đầu Cờ úp: hai Tướng ngửa, 30 quân úp, nước đi giống Cờ tướng', () => {
  const p = E.startCoup();
  assert.strictEqual(p.down.size, 30);
  assert.ok(!p.down.has(sq(9, 4)) && !p.down.has(sq(0, 4)));
  assert.strictEqual(E.legalMoves(p).length, 44, 'quân úp đi theo loại quân của ô');
});

test('Sĩ úp chỉ đi trong cung; Sĩ đã lật đi chéo 1 ô ở bất kỳ đâu', () => {
  const K = [['K', 9, 4], ['k', 0, 3]];
  assert.deepStrictEqual(targets(mk([...K, ['A', 9, 3]], 'r', [[9, 3]]), 9, 3), list([8, 4]));
  assert.deepStrictEqual(targets(mk([...K, ['A', 5, 2]]), 5, 2), list([4, 1], [4, 3], [6, 1], [6, 3]));
});

test('Tượng úp không qua sông; Tượng đã lật qua sông được, vẫn bị cản mắt', () => {
  const K = [['K', 9, 4], ['k', 0, 3]];
  assert.deepStrictEqual(targets(mk([...K, ['B', 5, 2]], 'r', [[5, 2]]), 5, 2), list([7, 0], [7, 4]));
  assert.deepStrictEqual(targets(mk([...K, ['B', 5, 2]]), 5, 2), list([3, 0], [3, 4], [7, 0], [7, 4]));
  assert.deepStrictEqual(targets(mk([...K, ['B', 5, 2], ['p', 4, 3]]), 5, 2), list([3, 0], [7, 0], [7, 4]), 'cản mắt');
});

test('Tốt đã lật vẫn theo sông; Tướng vẫn trong cung', () => {
  const K = [['K', 9, 4], ['k', 0, 3]];
  assert.deepStrictEqual(targets(mk([...K, ['P', 6, 2]]), 6, 2), list([5, 2]));
  assert.deepStrictEqual(targets(mk([...K, ['P', 4, 2]]), 4, 2), list([3, 2], [4, 1], [4, 3]));
  assert.deepStrictEqual(targets(mk([['K', 7, 3], ['k', 0, 5]]), 7, 3), list([7, 4], [8, 3]));
});

test('chiếu: Sĩ, Tượng đã lật chiếu được; quân úp chiếu theo loại quân của ô', () => {
  assert.ok(E.inCheck(mk([['K', 9, 3], ['k', 0, 4], ['A', 1, 3]]), 'b'), 'Sĩ chiếu');
  assert.ok(E.inCheck(mk([['K', 9, 3], ['k', 0, 4], ['B', 2, 2]]), 'b'), 'Tượng chiếu');
  assert.ok(!E.inCheck(mk([['K', 9, 3], ['k', 0, 4], ['B', 2, 2], ['n', 1, 3]]), 'b'), 'mắt Tượng bị cản');
  assert.ok(E.inCheck(mk([['K', 9, 3], ['k', 0, 4], ['R', 6, 4]], 'b', [[6, 4]]), 'b'), 'quân úp ở ô Xe chiếu như Xe');
  // không được đi Sĩ đã lật để Tướng mình bị chiếu: luật chung vẫn giữ
  assert.ok(!E.inCheck(mk([['K', 9, 3], ['k', 0, 4], ['A', 1, 2]]), 'b'));
});

test('đi quân úp: lật ra quân thật, xét chiếu theo quân vừa lộ', () => {
  // quân úp ở ô Xe (9,8) đi lên (1,8): lật ra Pháo, không chiếu; lật ra Xe ở (0,8) thì chiếu Tướng (0,4)? không (bị chặn)
  const pos = mk([['K', 9, 3], ['k', 0, 4], ['R', 9, 8]], 'r', [[9, 8]]);
  const r1 = E.makeMove(pos, { from: sq(9, 8), to: sq(0, 8) }, 'C');
  assert.strictEqual(r1.pos.board[sq(0, 8)], 'C');
  assert.ok(!r1.pos.down.has(sq(0, 8)));
  assert.strictEqual(r1.check, false, 'Pháo không ngòi thì không chiếu');
  const r2 = E.makeMove(pos, { from: sq(9, 8), to: sq(0, 8) }, 'R');
  assert.strictEqual(r2.check, true, 'Xe chiếu');
  assert.ok(r2.pos.coup, 'giữ cờ Cờ úp');
});

test('ký hiệu nước đi của quân úp: "Úp 2 tiến 3 → Mã"', () => {
  const p = E.startCoup();
  assert.strictEqual(notate(p, { from: sq(9, 7), to: sq(7, 6) }, 'N'), 'Úp 2 tiến 3 → Mã');
  assert.strictEqual(notate(p, { from: sq(6, 0), to: sq(5, 0) }, 'C'), 'Úp 9 tiến 1 → Pháo');
  assert.strictEqual(notate(p, { from: sq(7, 1), to: sq(7, 4) }, 'R'), 'Úp 8 bình 5 → Xe');
  assert.strictEqual(notate(p, { from: sq(0, 1), to: sq(2, 2) }, 'P'), 'Úp 2 tiến 3 → Tốt', 'Đen đếm cột từ phải sang theo hướng nhìn của Đen');
});

/* ---------------- phòng ---------------- */
function setup(t, settings = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 5_000_000 });
  const store = { calls: [], commit(code, snap, extra) { this.calls.push(JSON.parse(JSON.stringify({ snap, extra }))); } };
  const room = new Room('CU' + Math.random().toString(36).slice(2, 5), { send() {}, store });
  Object.assign(room.settings, settings);
  const a = room.addHuman('cu-token-A-' + Math.random(), 'An', '🐸');
  const b = room.addHuman('cu-token-B-' + Math.random(), 'Bình', '🐼');
  room.connect(a.pid); room.connect(b.pid);
  assert.deepStrictEqual(room.handle(a.pid, { a: 'start' }), {});
  const pid = k => room.players[k].pid;
  return { room, store, a, b, pid };
}
// đi ngẫu nhiên (có hạt giống) tới khi điều kiện đúng
function playUntil(room, pid, cond, seed = 1, max = 300) {
  let s = seed;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x80000000; };
  for (let k = 0; k < max && room.phase === 'play'; k++) {
    if (cond()) return true;
    const i = room.toMove(), legal = room.view(i).g.legal;
    // ưu tiên ăn quân úp để có tình huống "quân úp đã bị ăn"
    const capDown = legal.filter(([, to]) => room.g.pos.down.includes(to));
    const pool = capDown.length && rnd() < 0.7 ? capDown : legal;
    const [from, to] = pool[Math.floor(rnd() * pool.length)];
    room.outbox = [];
    assert.deepStrictEqual(room.handle(pid(i), { a: 'move', from, to }), {});
  }
  return cond();
}

test('xáo quân: mỗi bên đúng 15 quân (2 Sĩ, 2 Tượng, 2 Mã, 2 Xe, 2 Pháo, 5 Tốt), đặt ở ô xuất phát của bên đó', t => {
  const { room } = setup(t);
  const h = room.g.hidden;
  assert.strictEqual(Object.keys(h).length, 30);
  for (const side of ['r', 'b']) {
    const mine = Object.entries(h).filter(([s]) => E.sideOf(room.g.pos.board[s]) === side).map(([, p]) => p);
    assert.strictEqual(mine.length, 15);
    assert.ok(mine.every(p => E.sideOf(p) === side));
    assert.strictEqual(mine.map(p => p.toUpperCase()).sort().join(''), 'AABBCCNNPPPPPRR');
  }
  assert.strictEqual(room.settings.allowUndo, false);
  room.close();
});

test('đi quân úp: lật đúng quân đã xáo, sự kiện có quân lật, lật quân đếm lại 120 lượt', t => {
  const { room, pid } = setup(t);
  const i = room.toMove(), side = room.sideOfSeat(i);
  const from = side === 'r' ? sq(6, 0) : sq(3, 0), to = side === 'r' ? sq(5, 0) : sq(4, 0);   // Tốt úp tiến 1
  const real = room.g.hidden[from];
  room.g.quiet = 100;
  room.outbox = [];
  assert.deepStrictEqual(room.handle(pid(i), { a: 'move', from, to }), {});
  assert.strictEqual(room.g.pos.board[to], real);
  assert.ok(!room.g.pos.down.includes(to));
  assert.strictEqual(room.g.hidden[from], undefined);
  assert.strictEqual(room.g.quiet, 0, 'lật quân thì đếm lại');
  assert.match(room.g.moves[0][2], /^Úp 9 tiến 1 → /);
  const ev = room.eventsFor(1 - i).find(e => e.type === 'move');
  assert.strictEqual(ev.rev, real, 'quân lật ra ai cũng thấy');
  room.close();
});

test('không có xin đi lại ở Cờ úp, kể cả khi chủ phòng bật', t => {
  const { room, pid } = setup(t, { allowUndo: true });
  playUntil(room, pid, () => room.g.moves.length >= 2);
  const i = room.toMove();
  assert.match(room.handle(pid(i), { a: 'undo', op: 'ask' }).err, /không cho xin đi lại/);
  room.handle(pid(0), { a: 'resign' });
  room.handle(pid(0), { a: 'settings', settings: { allowUndo: true } });
  assert.strictEqual(room.settings.allowUndo, false);
  room.close();
});

// Ẩn đi một bí mật (quân thật của quân úp còn trên bàn, quân thật của quân úp đã bị ăn) rồi so dữ liệu gửi đi:
// với người không được biết, dữ liệu phải y hệt dù bí mật đổi khác.
// knower: ghế được biết quân úp mình đã ăn (không đổi những quân đó, vì ghế này biết thật).
function permuteSecrets(room, knower = -2) {
  const g = room.g;
  for (const side of ['r', 'b']) {
    const sqs = g.pos.down.filter(s => E.sideOf(g.pos.board[s]) === side);
    const vals = sqs.map(s => g.hidden[s]);
    vals.push(vals.shift());   // xoay vòng
    sqs.forEach((s, k) => { g.hidden[s] = vals[k]; });
    // quân úp đã bị ăn: đổi sang quân khác cùng bên
    if (room.seatOfSide(side === 'r' ? 'b' : 'r') === knower) continue;
    g.caps[side] = g.caps[side].map(q => (q[0] === '?' ? '?' + (q[1] === (side === 'r' ? 'P' : 'p') ? (side === 'r' ? 'N' : 'n') : (side === 'r' ? 'P' : 'p')) : q));
  }
  for (const e of room.outbox) {
    if (e.type === 'move' && e.capDown) e.cap = E.sideOf(e.cap) === 'r' ? (e.cap === 'P' ? 'N' : 'P') : (e.cap === 'p' ? 'n' : 'p');
  }
}

test('LỘ THÔNG TIN: view và eventsFor của hai người chơi và người xem không chứa quân thật của quân úp (trừ bên ăn)', t => {
  const { room, pid } = setup(t);
  // ván đang chơi, có quân úp trên bàn và vừa có một quân úp bị ăn (sự kiện còn trong outbox)
  const ok = playUntil(room, pid, () => {
    const last = room.outbox.find(e => e.type === 'move');
    return room.phase === 'play' && last && last.capDown && room.g.pos.down.length > 4;
  }, 7);
  assert.ok(ok, 'dựng được tình huống có quân úp bị ăn');
  const ev = room.outbox.find(e => e.type === 'move');
  const capSide = E.sideOf(ev.cap), eater = room.seatOfSide(capSide === 'r' ? 'b' : 'r');
  const viewers = [[0, 'player'], [1, 'player'], [-1, 'spec']];
  const dump = () => viewers.map(([i, role]) => JSON.stringify(room.view(i, role)) + '|' + JSON.stringify(room.eventsFor(i, role)) + '|' + JSON.stringify(room.eventsFor(i)));
  const before = dump();
  for (const s of before) assert.ok(!s.includes('hidden'), 'không có trường hidden');
  // quân úp trên bàn luôn là X / x với mọi người
  viewers.forEach(([i, role]) => {
    const v = room.view(i, role);
    for (const s of room.g.pos.down) assert.ok('Xx'.includes(v.g.board[s]));
  });
  // bên ăn thấy quân thật trong sự kiện và khay; bên mất và người xem thấy ?
  const evFor = (i, role) => room.eventsFor(i, role).find(e => e.type === 'move');
  assert.strictEqual(evFor(eater, 'player').cap, ev.cap);
  assert.ok('Xx'.includes(evFor(1 - eater, 'player').cap));
  assert.ok('Xx'.includes(evFor(-1, 'spec').cap));
  assert.ok('Xx'.includes(room.eventsFor(-1).find(e => e.type === 'move').cap), 'broadcast gọi eventsFor(-1) không có role');
  // đổi bí mật: dữ liệu của người không được biết không đổi; của bên ăn thì đổi (thấy quân thật)
  permuteSecrets(room);
  const after = dump();
  viewers.forEach(([i], k) => {
    if (i === eater) assert.notStrictEqual(after[k], before[k], 'bên ăn thấy quân thật');
    else assert.strictEqual(after[k], before[k], 'người ' + i + ' không biết gì thêm');
  });
  room.close();
});

test('LỘ THÔNG TIN: dữ liệu đưa cho máy không chứa quân thật của quân úp', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 6_000_000 });
  const room = new Room('CUB', { send() {} });
  room.settings.vsBot = true; room.settings.botLevel = 'easy';
  const me = room.addHuman('cu-bot-' + Math.random(), 'An', '🐸');
  room.connect(me.pid);
  const bot = room.players.findIndex(p => p.bot), human = 1 - bot;
  const calls = [];
  const orig = Brain.think;
  Brain.think = (pos, level, extra) => { calls.push(JSON.stringify({ pos: { board: pos.board, turn: pos.turn, down: [...pos.down], coup: pos.coup }, extra })); return orig(pos, level, extra); };
  try {
    for (let k = 0; k < 8 && room.phase === 'play'; k++) {
      if (room.toMove() === bot) {
        // cùng thế cờ, đổi bí mật: máy phải nhận đúng một dữ liệu
        room.commit(); await flush();
        const a1 = calls[calls.length - 1];
        room.botKey = null; permuteSecrets(room, bot);
        room.commit(); await flush();
        assert.strictEqual(calls[calls.length - 1], a1, 'dữ liệu cho máy không phụ thuộc quân thật');
        assert.ok(!a1.includes('hidden'));
        t.mock.timers.tick(C.BOT_MIN_MS + 1); await flush();
      } else {
        const legal = room.view(human).g.legal;
        room.handle(me.pid, { a: 'move', from: legal[0][0], to: legal[0][1] });
      }
    }
    assert.ok(calls.length >= 2);
  } finally { Brain.think = orig; room.close(); }
});

test('hết ván mở toàn bộ: bàn và khay hiện quân thật cho mọi người, danh sách ô còn úp', t => {
  const { room, pid } = setup(t);
  playUntil(room, pid, () => room.g.caps.r.concat(room.g.caps.b).some(q => q[0] === '?') && room.g.pos.down.length > 4, 3);
  const downSq = room.g.pos.down.slice(), hidden = Object.assign({}, room.g.hidden);
  room.handle(pid(0), { a: 'resign' });
  assert.strictEqual(room.phase, 'over');
  const v = room.view(-1, 'spec');
  for (const s of downSq) assert.strictEqual(v.g.board[s], hidden[s]);
  assert.deepStrictEqual(v.g.down.sort(), downSq.sort());
  assert.ok(!/[Xx]/.test(v.g.caps.r + v.g.caps.b), 'khay mở toàn bộ');
  room.close();
});

test('lưu xuống store có game coup, quân thật; snapshot rồi restore giữ quân úp và chơi tiếp', t => {
  const { room, store, pid } = setup(t);
  room.commit();
  assert.strictEqual(store.calls[0].extra.gameStart.game, 'coup');
  assert.strictEqual(store.calls[0].extra.gameStart.settings.variant, 'up');
  playUntil(room, pid, () => room.g.moves.length >= 4, 11);
  room.commit();
  const moveEv = store.calls[store.calls.length - 1].extra.events.find(e => e.type === 'move');
  assert.ok(moveEv && 'rev' in moveEv, 'bản lưu có quân lật (để xem lại)');
  const snap = JSON.parse(JSON.stringify(room.snapshot()));
  room.close();
  const r2 = Room.restore(snap, { send() {} });
  assert.strictEqual(r2.variant, 'up');
  assert.deepStrictEqual(r2.g.hidden, snap.g.hidden);
  assert.ok(r2.pos().coup && r2.pos().down.size === snap.g.pos.down.length);
  r2.connect(pid(0)); r2.connect(pid(1)); r2.tick();
  const i = r2.toMove(), legal = r2.view(i).g.legal;
  assert.deepStrictEqual(r2.handle(pid(i), { a: 'move', from: legal[0][0], to: legal[0][1] }), {});
  r2.close();
});

test('máy chơi Cờ úp: luôn đi nước hợp lệ', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 7_000_000 });
  const room = new Room('CUM', { send() {} });
  room.settings.vsBot = true; room.settings.botLevel = 'medium';
  const me = room.addHuman('cu-m-' + Math.random(), 'An', '🐸');
  room.connect(me.pid);
  const bot = room.players.findIndex(p => p.bot), human = 1 - bot;
  for (let k = 0; k < 12 && room.phase === 'play'; k++) {
    if (room.toMove() === bot) {
      const n = room.g.moves.length;
      room.commit(); await flush(); t.mock.timers.tick(C.BOT_MIN_MS + 1); await flush();
      assert.strictEqual(room.g.moves.length, n + 1);
    } else {
      const legal = room.view(human).g.legal;
      room.handle(me.pid, { a: 'move', from: legal[legal.length - 1][0], to: legal[legal.length - 1][1] });
    }
  }
  room.close();
});

test('giá trị quân úp cho máy: trung bình các quân chưa lộ theo những gì ghế đó biết', t => {
  const { room } = setup(t);
  const v0 = room.downValues(0);
  // đầu ván: 15 quân mỗi bên, trung bình (2·200 + 2·200 + 2·400 + 2·900 + 2·450 + 5·100) / 15
  const avg = Math.round((400 + 400 + 800 + 1800 + 900 + 500) / 15);
  assert.deepStrictEqual(v0, { r: avg, b: avg });
  // giả lập: Đỏ mất một quân úp (thật là Xe) vào tay Đen. Ghế Đen biết, ghế Đỏ không
  room.g.caps.r.push('?R');
  const blackSeat = room.seatOfSide('b'), redSeat = room.seatOfSide('r');
  assert.ok(room.downValues(blackSeat).r < avg, 'Đen biết Đỏ đã mất một Xe úp');
  assert.strictEqual(room.downValues(redSeat).r, avg, 'Đỏ không biết');
  void crypto;
  room.close();
});
