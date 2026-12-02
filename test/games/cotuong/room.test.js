// Phòng Cờ tướng: lượt, đồng hồ, hết giờ, xin hòa, đi lại, đầu hàng, rời phòng, xử thắng, lặp thế, 120 lượt,
// lưu / khôi phục, lưu ván xuống store.
const test = require('node:test');
const assert = require('node:assert');
const E = require('../../../src/games/cotuong/engine');
const { makeRoom, fromEngine } = require('../../../src/games/cotuong/room');
const history = require('../../../src/games/cotuong/history');
const C = require('../../../src/games/cotuong/config');

const Room = makeRoom('cotuong', 'standard');
const sq = (r, c) => E.at(r, c);
const T0 = 7_000_000;

function fakeStore() {
  const calls = [];
  return { calls, commit(code, snap, extra) { calls.push({ code, snap: JSON.parse(JSON.stringify(snap)), extra: JSON.parse(JSON.stringify(extra)) }); } };
}
// phòng 2 người đã kết nối, đã bắt đầu ván; trả kèm ghế Đỏ / Đen
function setup(t, settings = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  const store = fakeStore();
  const room = new Room('CT' + Math.random().toString(36).slice(2, 5), { send() {}, store });
  Object.assign(room.settings, settings);
  const a = room.addHuman('ct-token-A-' + Math.random(), 'An', '🐸');
  const b = room.addHuman('ct-token-B-' + Math.random(), 'Bình', '🐼');
  room.connect(a.pid); room.connect(b.pid);
  assert.deepStrictEqual(room.handle(a.pid, { a: 'start' }), {});
  const red = room.g.red;
  const pid = k => room.players[k].pid;
  const R = { pid: pid(red), seat: red }, B = { pid: pid(1 - red), seat: 1 - red };
  const mv = (who, r1, c1, r2, c2) => room.handle(who.pid, { a: 'move', from: sq(r1, c1), to: sq(r2, c2) });
  return { room, store, R, B, mv, a, b };
}
// đặt thế cờ tùy ý (Đỏ tới lượt), coi như đã qua 2 nước đầu để đồng hồ chạy
function inject(room, fen) {
  const p = E.fromFen(fen);
  room.g.start = fromEngine(p); room.g.pos = fromEngine(p);
  room.g.moves = [[0, 0, 'x'], [0, 0, 'y']];
  room.g.reps = [{ h: E.hash(p), side: null, check: false }];
  room.g.clock.turnAt = room.now();
  room.schedule();
}

test('đi sai lượt và nước không hợp lệ bị từ chối', t => {
  const { room, mv, R, B } = setup(t);
  assert.match(mv(B, 3, 0, 4, 0).err, /Chưa tới lượt/);
  assert.match(mv(R, 9, 0, 5, 0).err, /không hợp lệ/);   // Xe nhảy qua Tốt
  assert.match(room.handle(R.pid, { a: 'move', from: 'x', to: 3 }).err, /không hợp lệ/);
  assert.deepStrictEqual(mv(R, 7, 7, 7, 4), {});
  assert.strictEqual(room.g.moves[0][2], 'Pháo 2 bình 5');
  assert.strictEqual(room.g.pos.turn, 'b');
  const v = room.view(B.seat);
  assert.ok(v.g.legal.length > 0, 'người tới lượt nhận nước hợp lệ');
  assert.deepStrictEqual(room.view(R.seat).g.legal, [], 'người không tới lượt nhận mảng rỗng');
  assert.deepStrictEqual(room.view(-1, 'spec').g.legal, []);
  assert.strictEqual(v.g.board.length, 90);
  room.close();
});

test('đồng hồ: nước đầu không trừ giờ, sau đó trừ thời gian đã dùng và cộng giờ', t => {
  const { room, mv, R, B } = setup(t, { baseMs: 300000, incMs: 3000 });
  t.mock.timers.tick(20000); mv(R, 7, 7, 7, 4);
  t.mock.timers.tick(30000); mv(B, 0, 1, 2, 2);
  assert.deepStrictEqual(room.g.clock.ms, [300000, 300000], 'hai nước đầu không tính giờ');
  t.mock.timers.tick(10000); mv(R, 9, 7, 7, 6);
  assert.strictEqual(room.g.clock.ms[R.seat], 300000 - 10000 + 3000);
  t.mock.timers.tick(4000);
  const v = room.view(R.seat);
  assert.strictEqual(v.g.clock.running, B.seat);
  assert.strictEqual(v.g.clock.left[B.seat], 300000 - 4000);
  room.close();
});

test('hết giờ thì thua; bên còn giờ hết quân tấn công thì hòa; nước đầu quá hạn thì ván không tính', t => {
  {
    const { room, mv, R, B, store } = setup(t, { baseMs: 300000, incMs: 0 });
    mv(R, 7, 7, 7, 4); mv(B, 0, 1, 2, 2);
    t.mock.timers.tick(300000);
    assert.strictEqual(room.phase, 'over');
    assert.strictEqual(room.g.result.winner, B.seat);
    assert.strictEqual(room.g.result.reason, 'time');
    assert.strictEqual(room.g.result.void, false);
    assert.ok(store.calls.some(c => c.extra.gameEnd), 'hẹn giờ tự commit');
    room.close();
  }
  t.mock.timers.reset();
  {
    const { room, R } = setup(t, { baseMs: 300000 });
    inject(room, '3k5/9/9/9/9/9/9/9/4A4/3K1R3 w');   // Đen chỉ còn Tướng
    t.mock.timers.tick(300000);
    assert.strictEqual(room.g.result.reason, 'time');
    assert.strictEqual(room.g.result.winner, -1, 'Đen không còn quân tấn công nên hòa');
    room.close();
    assert.ok(R);
  }
  t.mock.timers.reset();
  {
    const { room, R } = setup(t);
    t.mock.timers.tick(C.FIRST_MOVE_MS);
    assert.strictEqual(room.g.result.reason, 'time');
    assert.strictEqual(room.g.result.winner, 1 - R.seat);
    assert.strictEqual(room.g.result.void, true);
    room.close();
  }
});

test('xin hòa: đồng ý thì hòa, từ chối thì chơi tiếp, tối đa 3 lần, hết hiệu lực khi người xin đi tiếp', t => {
  const { room, mv, R, B } = setup(t);
  assert.deepStrictEqual(room.handle(R.pid, { a: 'draw', op: 'offer' }), {});
  assert.match(room.handle(R.pid, { a: 'draw', op: 'accept' }).err, /chính mình/);
  assert.deepStrictEqual(room.handle(B.pid, { a: 'draw', op: 'decline' }), {});
  assert.strictEqual(room.phase, 'play');
  room.handle(R.pid, { a: 'draw', op: 'offer' });
  mv(R, 7, 7, 7, 4);
  assert.strictEqual(room.g.offer, null, 'người xin đi nước tiếp thì hết hiệu lực');
  room.handle(R.pid, { a: 'draw', op: 'offer' });
  room.handle(B.pid, { a: 'draw', op: 'decline' });
  assert.match(room.handle(R.pid, { a: 'draw', op: 'offer' }).err, /Hết lượt/);
  assert.deepStrictEqual(room.handle(B.pid, { a: 'draw', op: 'offer' }), {});
  assert.deepStrictEqual(room.handle(R.pid, { a: 'draw', op: 'accept' }), {});
  assert.strictEqual(room.phase, 'over');
  assert.deepStrictEqual([room.g.result.winner, room.g.result.reason], [-1, 'agree']);
  room.close();
});

test('xin đi lại: rút đúng số nước, không trả lại giờ, tắt được trong cài đặt', t => {
  const { room, mv, R, B } = setup(t);
  mv(R, 7, 7, 7, 4); mv(B, 0, 1, 2, 2);
  const before = room.g.pos.board.slice();
  mv(R, 9, 7, 7, 6);
  // Đỏ vừa đi: rút 1 nước
  assert.deepStrictEqual(room.handle(R.pid, { a: 'undo', op: 'ask' }), {});
  assert.deepStrictEqual(room.handle(B.pid, { a: 'undo', op: 'accept' }), {});
  assert.strictEqual(room.g.moves.length, 2);
  assert.deepStrictEqual(room.g.pos.board, before);
  assert.strictEqual(room.g.pos.turn, 'r');
  // Đen xin khi đang tới lượt Đỏ (Đen đi nước cuối): rút 1 nước của Đen
  room.handle(B.pid, { a: 'undo', op: 'ask' });
  room.handle(R.pid, { a: 'undo', op: 'accept' });
  assert.strictEqual(room.g.moves.length, 1);
  assert.strictEqual(room.g.pos.turn, 'b');
  // Đỏ xin khi tới lượt Đen sau khi Đen... (Đỏ đi nước cuối) → rút 1; Đen tới lượt, Đỏ xin lại → Đen đáp rồi thì rút 2
  mv(B, 0, 1, 2, 2);
  room.handle(R.pid, { a: 'undo', op: 'ask' });
  room.handle(B.pid, { a: 'undo', op: 'decline' });
  assert.strictEqual(room.g.moves.length, 2);
  room.handle(R.pid, { a: 'undo', op: 'ask' });
  room.handle(B.pid, { a: 'undo', op: 'accept' });
  assert.strictEqual(room.g.moves.length, 0, 'Đen đã đáp lại: rút 2 nước');
  assert.strictEqual(room.g.undoLeft[R.seat], 0);
  room.close();
  t.mock.timers.reset();
  const x = setup(t, { allowUndo: false });
  x.mv(x.R, 7, 7, 7, 4);
  assert.match(x.room.handle(x.R.pid, { a: 'undo', op: 'ask' }).err, /không cho xin đi lại/);
  x.room.close();
});

test('đầu hàng; rời phòng giữa ván là thua', t => {
  {
    const { room, R, B } = setup(t);
    room.handle(B.pid, { a: 'resign' });
    assert.deepStrictEqual([room.g.result.winner, room.g.result.reason], [R.seat, 'resign']);
    room.close();
  }
  t.mock.timers.reset();
  {
    const { room, store, R, B } = setup(t);
    const winnerName = room.players[B.seat].name;
    assert.deepStrictEqual(room.handle(R.pid, { a: 'leave' }), {});
    room.commit();
    const end = store.calls.map(c => c.extra.gameEnd).find(Boolean);
    assert.strictEqual(end.result.reason, 'leave');
    assert.strictEqual(end.result.winner, B.seat);
    assert.strictEqual(room.players.length, 1, 'người rời đã ra khỏi ghế, không có máy thay');
    assert.strictEqual(room.players[0].name, winnerName);
    assert.strictEqual(room.phase, 'lobby', 'người còn lại về phòng chờ');
    assert.ok(room.chat.some(m => /thắng \(rời phòng\)/.test(m.text)));
    room.close();
  }
});

test('xử thắng khi đối thủ vắng quá 60 giây', t => {
  const { room, mv, R, B } = setup(t);
  mv(R, 7, 7, 7, 4); mv(B, 0, 1, 2, 2); mv(R, 9, 7, 7, 6);
  room.disconnect(B.pid);
  t.mock.timers.tick(30000);
  assert.match(room.handle(R.pid, { a: 'claim' }).err, /chưa vắng đủ/);
  assert.strictEqual(room.view(R.seat).g.away[B.seat], 30);
  t.mock.timers.tick(30000);
  assert.deepStrictEqual(room.handle(R.pid, { a: 'claim' }), {});
  assert.deepStrictEqual([room.g.result.winner, room.g.result.reason], [R.seat, 'abandon']);
  room.close();
});

test('lặp thế lần 3: chiếu dai thì bên chiếu thua; còn lại hòa; lần 2 có cảnh báo', t => {
  {
    const { room, mv, R, B } = setup(t);
    const seq = [[R, 9, 0, 8, 0], [B, 0, 0, 1, 0], [R, 8, 0, 9, 0], [B, 1, 0, 0, 0]];
    for (const m of seq) mv(...m);
    assert.ok(room.outbox.some(e => e.type === 'warn'), 'lần 2 cảnh báo');
    for (const m of seq) mv(...m);
    assert.strictEqual(room.phase, 'over');
    assert.deepStrictEqual([room.g.result.winner, room.g.result.reason], [-1, 'repeat']);
    room.close();
  }
  t.mock.timers.reset();
  {
    const { room, mv, R, B } = setup(t);
    inject(room, '4k4/R8/9/9/9/9/9/2B6/9/3K5 w');
    const seq = [[R, 1, 0, 0, 0], [B, 0, 4, 1, 4], [R, 0, 0, 1, 0], [B, 1, 4, 0, 4]];
    for (let k = 0; k < 2; k++) for (const m of seq) assert.deepStrictEqual(mv(...m), {});
    assert.deepStrictEqual([room.g.result.winner, room.g.result.reason], [B.seat, 'perpetual']);
    room.close();
  }
});

test('120 lượt liên tiếp không ăn quân thì hòa', t => {
  const { room, mv, R } = setup(t);
  room.g.quiet = C.QUIET_PLIES - 1;
  mv(R, 9, 0, 8, 0);
  assert.deepStrictEqual([room.g.result.winner, room.g.result.reason], [-1, 'nocapture']);
  room.close();
});

test('chiếu bí kết thúc ván, ván lưu xuống store có game cotuong và đủ nước đi', t => {
  const x = setup(t);
  // Xe lên hàng 0 chiếu; Tướng đen không ra cột 4 (Tướng đỏ nhìn) và không xuống hàng 1 (Xe thứ hai)
  inject(x.room, '3k5/R8/8R/9/9/9/9/9/9/4K4 w');
  assert.deepStrictEqual(x.mv(x.R, 2, 8, 0, 8), {});
  assert.strictEqual(x.room.phase, 'over');
  assert.deepStrictEqual([x.room.g.result.winner, x.room.g.result.reason], [x.R.seat, 'mate']);
  x.room.commit();
  const all = x.store.calls.map(c => c.extra);
  const start = all.find(e => e.gameStart).gameStart;
  assert.strictEqual(start.game, 'cotuong');
  assert.strictEqual(start.players.length, 2);
  const evs = all.flatMap(e => e.events);
  assert.ok(evs.some(e => e.type === 'move' && e.text));
  assert.ok(evs.some(e => e.type === 'end'));
  const seqs = evs.map(e => e.seq);
  assert.deepStrictEqual(seqs, seqs.slice().sort((p, q) => p - q));
  const end = all.find(e => e.gameEnd).gameEnd;
  assert.strictEqual(end.result.reason, 'mate');
  assert.strictEqual(end.deltas, null);
  x.room.close();
});

test('snapshot rồi restore ra đúng thế cờ và đồng hồ; đồng hồ đứng tới khi mọi người vào lại', t => {
  const { room, mv, R, B } = setup(t, { baseMs: 300000, incMs: 0 });
  mv(R, 7, 7, 7, 4); mv(B, 0, 1, 2, 2);
  t.mock.timers.tick(12000);
  const snap = JSON.parse(JSON.stringify(room.snapshot()));
  assert.strictEqual(snap.v, 2);
  assert.strictEqual(snap.game, 'cotuong');
  room.close();
  const r2 = Room.restore(snap, { send() {} });
  assert.deepStrictEqual(r2.g.pos.board, room.g.pos.board);
  assert.strictEqual(r2.g.moves.length, 2);
  assert.strictEqual(r2.g.clock.ms[R.seat], 300000 - 12000);
  assert.ok(r2.g.clock.frozen);
  t.mock.timers.tick(20000);
  r2.tick();
  assert.strictEqual(r2.view(R.seat).g.clock.left[R.seat], 300000 - 12000, 'đồng hồ đứng khi chưa ai vào lại');
  r2.connect(R.pid); r2.tick();
  assert.ok(r2.g.clock.frozen, 'mới một người vào lại');
  r2.connect(B.pid);
  assert.strictEqual(r2.tick(), true);
  assert.ok(!r2.g.clock.frozen);
  t.mock.timers.tick(5000);
  assert.strictEqual(r2.view(R.seat).g.clock.left[R.seat], 300000 - 17000);
  assert.deepStrictEqual(r2.handle(R.pid, { a: 'move', from: sq(9, 7), to: sq(7, 6) }), {});
  r2.close();
});

test('khôi phục: không ai vào lại thì sau 60 giây đồng hồ tự chạy', t => {
  const { room, mv, R, B } = setup(t);
  mv(R, 7, 7, 7, 4); mv(B, 0, 1, 2, 2);
  const r2 = Room.restore(JSON.parse(JSON.stringify(room.snapshot())), { send() {} });
  room.close();
  t.mock.timers.tick(C.RESUME_MS);
  assert.strictEqual(r2.tick(), true);
  assert.ok(!r2.g.clock.frozen);
  r2.close();
});

test('ván sau đổi màu', t => {
  const { room, R } = setup(t);
  room.handle(R.pid, { a: 'resign' });
  const host = room.players.find(p => p.pid === room.hostPid);
  assert.deepStrictEqual(room.handle(host.pid, { a: 'start' }), {});
  assert.strictEqual(room.g.red, 1 - R.seat);
  room.close();
});

test('lịch sử và thống kê: thắng / hòa / thua, ván không tính và ván với máy đếm riêng', () => {
  const players = [{ pid: 'a' }, { pid: 'b' }];
  const g = (winner, extra = {}, at = 1) => ({ endedAt: at, players, result: Object.assign({ winner, reason: 'mate', red: 0, plies: 40 }, extra) });
  const games = [g(0, {}, 1), g(0, {}, 2), g(-1, { reason: 'agree' }, 3), g(1, {}, 4), g(0, { void: true }, 5), g(0, { vsBot: true, botLevel: 'hard' }, 6)];
  const s = history.stats(games, 'a');
  assert.deepStrictEqual([s.games, s.wins, s.draws, s.losses, s.bestStreak], [4, 2, 1, 1, 2]);
  assert.deepStrictEqual(s.bot.hard, [1, 1]);
  assert.strictEqual(s.botGames, 1);
  const row = history.summarize(g(1), 0);
  assert.strictEqual(row.outcome, 'loss');
  assert.match(row.title, /Thua · chiếu bí/);
});
