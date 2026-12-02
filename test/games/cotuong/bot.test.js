// Máy trong phòng Cờ tướng: "Chơi với máy", lệnh addBot, máy đi nước hợp lệ, trả lời xin hòa / đi lại,
// câu thoại có giới hạn, đóng phòng thì không còn hẹn giờ treo, ván với máy lưu đúng.
process.env.CT_AI_SYNC = '1';   // tìm ngay trong tiến trình, không qua worker
const test = require('node:test');
const assert = require('node:assert');
const E = require('../../../src/games/cotuong/engine');
const { makeRoom, fromEngine } = require('../../../src/games/cotuong/room');
const C = require('../../../src/games/cotuong/config');
const Brain = require('../../../src/games/cotuong/ai-worker');

const Room = makeRoom('cotuong', 'standard');
const T0 = 9_000_000;
const flush = () => new Promise(r => setImmediate(r));

function fakeStore() {
  const calls = [];
  return { calls, commit(code, snap, extra) { calls.push({ extra: JSON.parse(JSON.stringify(extra)) }); } };
}
function mkRoom(t, settings = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  const store = fakeStore();
  const room = new Room('CB' + Math.random().toString(36).slice(2, 5), { send() {}, store });
  Object.assign(room.settings, settings);
  return { room, store };
}
// phòng "Chơi với máy": người vào là ván bắt đầu ngay
function vsBot(t, settings = {}) {
  const { room, store } = mkRoom(t, Object.assign({ vsBot: true, botLevel: 'easy' }, settings));
  const me = room.addHuman('cb-token-' + Math.random(), 'An', '🐸');
  room.connect(me.pid);
  const bot = room.players.findIndex(p => p.bot), human = 1 - bot;
  return { room, store, me, bot, human };
}
// cho máy đi (nếu tới lượt): commit → tìm (đồng bộ) → chờ BOT_MIN_MS
async function botTurn(t, room) {
  room.commit();
  await flush();
  t.mock.timers.tick(C.BOT_MIN_MS + 1);
  await flush();
}
// người đi một nước hợp lệ bất kỳ
function humanMove(room, me, k) {
  const legal = room.view(k).g.legal;
  assert.ok(legal.length, 'người tới lượt có nước đi');
  const [from, to] = legal[0];
  return room.handle(me.pid, { a: 'move', from, to });
}

test('"Chơi với máy": vào phòng là có máy, phòng riêng tư, ván bắt đầu ngay', t => {
  const { room, bot } = vsBot(t, { private: false });
  assert.strictEqual(room.players.length, 2);
  assert.ok(bot >= 0 && room.players[bot].bot);
  assert.strictEqual(room.settings.private, true);
  assert.strictEqual(room.phase, 'play');
  assert.strictEqual(room.listing(), null, 'phòng riêng tư không hiện ở trang chủ');
  room.close();
});

test('máy đi nước hợp lệ, hai bên đi qua lại 8 lượt', async t => {
  const { room, me, bot, human } = vsBot(t, { botLevel: 'medium' });
  for (let k = 0; k < 8; k++) {
    if (room.toMove() === bot) {
      const ply = room.g.moves.length;
      await botTurn(t, room);
      assert.strictEqual(room.g.moves.length, ply + 1, 'máy đã đi');
      const last = room.g.moves[ply];
      assert.match(last[2], /tiến|thoái|bình/);
    } else {
      assert.deepStrictEqual(humanMove(room, me, human), {});
    }
  }
  assert.strictEqual(room.phase, 'play');
  room.close();
});

test('máy không đi khi chưa tới lượt, không tìm hai lần một lượt', async t => {
  const { room, bot } = vsBot(t);
  if (room.toMove() !== bot) {
    const before = room.g.moves.length;
    await botTurn(t, room);
    assert.strictEqual(room.g.moves.length, before);
  } else {
    room.commit(); room.commit();   // hai lần commit liền: vẫn chỉ một lượt tìm
    await flush();
    t.mock.timers.tick(C.BOT_MIN_MS + 1);
    await flush();
    assert.strictEqual(room.g.moves.length, 1);
  }
  room.close();
});

test('lệnh addBot: chỉ chủ phòng, lúc chờ, phòng chưa đủ, mức hợp lệ', t => {
  const { room } = mkRoom(t);
  const a = room.addHuman('cb-a-' + Math.random(), 'An', '🐸');
  room.connect(a.pid);
  assert.match(room.handle(a.pid, { a: 'addBot', level: 'siêu' }).err, /không hợp lệ/);
  assert.deepStrictEqual(room.handle(a.pid, { a: 'addBot', level: 'hard' }), {});
  assert.strictEqual(room.settings.botLevel, 'hard');
  assert.ok(room.players[1].bot);
  assert.match(room.handle(a.pid, { a: 'addBot' }).err, /đủ 2/);
  // mời máy ra rồi thêm người
  assert.deepStrictEqual(room.handle(a.pid, { a: 'kick', idx: 1 }), {});
  assert.strictEqual(room.players.length, 1);
  const b = room.addHuman('cb-b-' + Math.random(), 'Bình', '🐼');
  assert.match(room.handle(b.pid, { a: 'addBot' }).err, /Không thêm máy/);
  room.close();
});

test('máy luôn đồng ý cho đi lại', async t => {
  const { room, me, bot, human } = vsBot(t);
  if (room.toMove() === bot) await botTurn(t, room);
  humanMove(room, me, human);
  await botTurn(t, room);
  assert.strictEqual(room.toMove(), human);
  const n = room.g.moves.length;
  assert.deepStrictEqual(room.handle(me.pid, { a: 'undo', op: 'ask' }), {});
  assert.strictEqual(room.g.moves.length, n - 2, 'rút nước của máy và nước của người');
  assert.strictEqual(room.g.offer, null);
  assert.strictEqual(room.toMove(), human);
  room.close();
});

test('máy chỉ nhận hòa khi kém hơn 2 Tốt và đã qua 40 lượt', t => {
  const { room, me, bot, human } = vsBot(t);
  // đầu ván: từ chối
  assert.deepStrictEqual(room.handle(me.pid, { a: 'draw', op: 'offer' }), {});
  assert.strictEqual(room.phase, 'play');
  assert.strictEqual(room.g.offer, null);
  // máy mất cả hai Xe, ván đã 42 lượt: đồng ý
  const botRed = room.sideOfSeat(bot) === 'r';
  const fen = botRed ? 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/1NBAKABN1' : '1nbakabn1/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR';
  const p = E.fromFen(fen);
  // bên người tới lượt
  p.turn = room.sideOfSeat(human);
  room.g.pos = fromEngine(p);
  room.g.moves = Array.from({ length: 42 }, () => [0, 0, 'x']);
  assert.ok(require('../../../src/games/cotuong/ai').evaluate(p, room.sideOfSeat(bot)) < C.BOT_DRAW_EVAL);
  assert.deepStrictEqual(room.handle(me.pid, { a: 'draw', op: 'offer' }), {});
  assert.strictEqual(room.phase, 'over');
  assert.strictEqual(room.g.result.reason, 'agree');
  assert.strictEqual(room.g.result.vsBot, true);
  room.close();
});

test('máy nói tối đa một câu mỗi 20 giây, tắt được bằng botChat', async t => {
  const { room } = vsBot(t);
  t.mock.timers.tick(1000);
  const said = () => room.chat.filter(m => m.bot).length;
  assert.strictEqual(said(), 1, 'chào khi bắt đầu');
  room.botSay('check');
  t.mock.timers.tick(2000);
  assert.strictEqual(said(), 1, 'chưa đủ 20 giây');
  t.mock.timers.tick(C.BOT_CHAT_GAP_MS);
  room.botSay('check');
  t.mock.timers.tick(2000);
  assert.strictEqual(said(), 2);
  room.settings.botChat = false;
  t.mock.timers.tick(C.BOT_CHAT_GAP_MS);
  room.botSay('check');
  t.mock.timers.tick(2000);
  assert.strictEqual(said(), 2, 'tắt botChat thì im');
  room.close();
});

test('đóng phòng khi máy đang tìm: không còn hẹn giờ treo, máy không đi', async t => {
  const { room, me, bot, human } = vsBot(t);
  if (room.toMove() === human) humanMove(room, me, human);
  const n = room.g.moves.length;
  room.commit();   // máy bắt đầu tìm
  room.close();
  await flush();
  assert.strictEqual(room.timers.size, 0);
  t.mock.timers.tick(C.BOT_MIN_MS + 1);
  assert.strictEqual(room.g.moves.length, n);
  void bot;
});

test('người rời phòng giữa ván với máy: thua, phòng đóng, không còn hẹn giờ', async t => {
  const { room, store, me } = vsBot(t);
  room.handle(me.pid, { a: 'leave' });
  assert.strictEqual(room.closed, true);
  assert.strictEqual(room.timers.size, 0);
  void store;
});

test('đồng hồ máy còn dưới 10 giây thì dùng mức Dễ', async t => {
  const { room, me, bot, human } = vsBot(t, { botLevel: 'hard' });
  // qua 2 nước đầu để đồng hồ chạy
  if (room.toMove() === bot) await botTurn(t, room);
  humanMove(room, me, human);
  await botTurn(t, room);
  humanMove(room, me, human);
  assert.strictEqual(room.toMove(), bot);
  room.g.clock.ms[bot] = 5000;
  const before = (Brain.stats().levels.easy || { n: 0 }).n;
  await botTurn(t, room);
  assert.strictEqual((Brain.stats().levels.easy || { n: 0 }).n, before + 1);
  assert.strictEqual(room.toMove(), human);
  room.close();
});

test('ván với máy lưu xuống store có vsBot và mức máy; khôi phục rồi máy đi tiếp', async t => {
  const { room, store, me, bot, human } = vsBot(t, { botLevel: 'medium' });
  if (room.toMove() === bot) await botTurn(t, room);
  humanMove(room, me, human);
  room.commit();
  const start = store.calls.find(c => c.extra.gameStart).extra.gameStart;
  assert.ok(start.players.some(p => p.bot));
  // khôi phục: đồng hồ đứng tới khi người vào lại, rồi máy đi
  const snap = JSON.parse(JSON.stringify(room.snapshot()));
  room.close();
  const r2 = Room.restore(snap, { send() {}, store: fakeStore() });
  assert.strictEqual(r2.g.clock.frozen, true);
  r2.commit();
  await flush();
  t.mock.timers.tick(C.BOT_MIN_MS + 1);
  assert.strictEqual(r2.toMove(), bot, 'đồng hồ đứng: máy chưa đi');
  r2.connect(me.pid);
  assert.ok(r2.tick());
  await botTurn(t, r2);
  assert.strictEqual(r2.toMove(), human, 'người vào lại: máy đi tiếp');
  r2.handle(me.pid, { a: 'resign' });
  assert.strictEqual(r2.g.result.vsBot, true);
  assert.strictEqual(r2.g.result.botLevel, 'medium');
  r2.close();
});
