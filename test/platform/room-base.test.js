// Lớp phòng nền: định dạng snapshot và hàng chờ lưu ván.
const test = require('node:test');
const assert = require('node:assert');
const { BaseRoom } = require('../../src/platform/room-base');

function fakeStore() {
  const calls = [];
  return { calls, commit(code, snap, extra) { calls.push({ code, snap, extra }); } };
}

test('snapshot của phòng nền ghi v: 2 (máy chủ chỉ khôi phục v: 2)', () => {
  const r = new BaseRoom('ABCD', {}, 'masoi');
  const s = r.snapshot();
  assert.strictEqual(s.v, 2);
  assert.strictEqual(s.game, 'masoi');
});

test('commit() đẩy hàng chờ ván xuống store rồi xoá hàng chờ', () => {
  const store = fakeStore();
  const r = new BaseRoom('ABCD', { store, send() {} }, 'thu');
  r.pending.gameStart = { game: 'thu', id: 'g1', room: 'ABCD', no: 1, startedAt: 1, players: [], settings: {} };
  r.pending.events.push({ seq: 1, type: 'move' }, { seq: 2, type: 'move' });
  r.commit();
  assert.strictEqual(store.calls.length, 1);
  const x = store.calls[0].extra;
  assert.strictEqual(x.gameStart.id, 'g1');
  assert.deepStrictEqual(x.events.map(e => e.seq), [1, 2]);
  assert.strictEqual(x.gameEnd, null);
  // lần commit sau không gửi lại những gì đã gửi
  r.pending.gameEnd = { id: 'g1', endedAt: 2, result: { winner: 0 }, deltas: null };
  r.commit();
  const y = store.calls[1].extra;
  assert.strictEqual(y.gameStart, null);
  assert.deepStrictEqual(y.events, []);
  assert.strictEqual(y.gameEnd.id, 'g1');
  r.commit();
  assert.deepStrictEqual(store.calls[2].extra, { events: [], gameStart: null, gameEnd: null });
});

test('phòng đã đóng thì không ghi store', () => {
  const store = fakeStore();
  const r = new BaseRoom('ABCD', { store, send() {} }, 'thu');
  r.close();
  r.commit();
  assert.strictEqual(store.calls.length, 0);
});
