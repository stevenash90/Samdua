// Engine cờ tướng: perft, từng luật đi quân, chiếu, chiếu bí, hết nước, băm thế cờ, chơi ngẫu nhiên giữ bất biến.
const test = require('node:test');
const assert = require('node:assert');
const E = require('../../../src/games/cotuong/engine');

// dựng thế cờ từ danh sách [quân, hàng, cột]
function mk(pieces, turn = 'r') {
  const board = new Array(90).fill(null);
  for (const [p, r, c] of pieces) board[E.at(r, c)] = p;
  return { board, turn, down: new Set() };
}
const sq = (r, c) => E.at(r, c);
const targets = (pos, r, c) => E.legalMoves(pos).filter(m => m.from === sq(r, c)).map(m => m.to).sort((a, b) => a - b);
const list = (...rc) => rc.map(([r, c]) => sq(r, c)).sort((a, b) => a - b);
// hai Tướng không cùng cột để không vướng luật đối mặt
const KINGS = [['K', 9, 3], ['k', 0, 5]];

test('perft từ thế đầu: 44 / 1.920 / 79.666 / 3.290.240', () => {
  const p = E.start();
  assert.strictEqual(E.perft(p, 1), 44);
  assert.strictEqual(E.perft(p, 2), 1920);
  assert.strictEqual(E.perft(p, 3), 79666);
  assert.strictEqual(E.perft(p, 4), 3290240);
});

test('FEN: đọc rồi ghi lại ra đúng chuỗi', () => {
  assert.strictEqual(E.toFen(E.start()), E.START_FEN);
  const f = '4k4/9/9/9/9/9/9/9/4A4/3K5 b';
  assert.strictEqual(E.toFen(E.fromFen(f)), f);
  assert.throws(() => E.fromFen('9/9 w'));
});

test('Mã bị cản chân', () => {
  const free = mk([...KINGS, ['N', 5, 4]]);
  assert.strictEqual(targets(free, 5, 4).length, 8);
  const blocked = mk([...KINGS, ['N', 5, 4], ['P', 4, 4]]);   // chân phía trên
  assert.deepStrictEqual(targets(blocked, 5, 4), list([6, 2], [4, 2], [6, 6], [4, 6], [7, 3], [7, 5]));
});

test('Tượng bị cản mắt và không qua sông', () => {
  const eye = mk([...KINGS, ['B', 9, 2], ['P', 8, 3]]);
  assert.deepStrictEqual(targets(eye, 9, 2), list([7, 0]));
  const river = mk([...KINGS, ['B', 5, 2]]);
  assert.deepStrictEqual(targets(river, 5, 2), list([7, 0], [7, 4]));
  const black = mk([...KINGS, ['b', 4, 2]], 'b');
  assert.deepStrictEqual(targets(black, 4, 2), list([2, 0], [2, 4]));
});

test('Sĩ và Tướng không ra khỏi cung', () => {
  const a = mk([['K', 9, 4], ['k', 0, 5], ['A', 7, 3]]);
  assert.deepStrictEqual(targets(a, 7, 3), list([8, 4]));
  const k = mk([['K', 7, 3], ['k', 0, 5]]);
  assert.deepStrictEqual(targets(k, 7, 3), list([8, 3], [7, 4]));
  const bk = mk([['K', 9, 3], ['k', 2, 5]], 'b');
  assert.deepStrictEqual(targets(bk, 2, 5), list([1, 5], [2, 4]));
});

test('Pháo ăn phải nhảy qua đúng một ngòi', () => {
  const p = mk([...KINGS, ['C', 5, 0], ['p', 5, 3], ['r', 5, 6], ['n', 5, 8]]);
  const t = targets(p, 5, 0);
  assert.ok(t.includes(sq(5, 6)), 'ăn qua một ngòi');
  assert.ok(!t.includes(sq(5, 3)), 'không ăn quân sát bên không có ngòi');
  assert.ok(!t.includes(sq(5, 8)), 'không ăn qua hai ngòi');
  assert.ok(!t.includes(sq(5, 4)) && !t.includes(sq(5, 5)), 'sau ngòi không đi được ô trống');
  assert.ok(t.includes(sq(5, 1)) && t.includes(sq(5, 2)), 'trước ngòi đi như Xe');
});

test('Tốt chưa qua sông chỉ tiến, qua sông mới đi ngang, không bao giờ lùi', () => {
  const home = mk([...KINGS, ['P', 6, 4]]);
  assert.deepStrictEqual(targets(home, 6, 4), list([5, 4]));
  const across = mk([...KINGS, ['P', 4, 4]]);
  assert.deepStrictEqual(targets(across, 4, 4), list([3, 4], [4, 3], [4, 5]));
  const edge = mk([...KINGS, ['P', 0, 0]]);
  assert.deepStrictEqual(targets(edge, 0, 0), list([0, 1]));
  const black = mk([...KINGS, ['p', 5, 2]], 'b');
  assert.deepStrictEqual(targets(black, 5, 2), list([6, 2], [5, 1], [5, 3]));
});

test('hai Tướng không được đối mặt trên cùng cột trống', () => {
  // Xe đứng chắn giữa hai Tướng: chỉ được đi dọc cột
  const p = mk([['K', 9, 4], ['k', 0, 4], ['R', 5, 4]]);
  const t = targets(p, 5, 4);
  assert.ok(t.length > 0);
  assert.ok(t.every(x => E.colOf(x) === 4), 'không được rời cột');
  // Tướng không được bước sang cột đối mặt
  const k = mk([['K', 9, 3], ['k', 0, 4]]);
  assert.deepStrictEqual(targets(k, 9, 3), list([8, 3]));
  assert.ok(E.inCheck(mk([['K', 9, 4], ['k', 0, 4]]), 'r'), 'đối mặt tính như bị chiếu');
});

test('không được đi nước tự để Tướng mình bị chiếu', () => {
  // Mã đỏ bị Xe đen ghim trên cột Tướng
  const p = mk([['K', 9, 4], ['k', 0, 3], ['N', 7, 4], ['r', 2, 4]]);
  assert.deepStrictEqual(targets(p, 7, 4), []);
  // đang bị chiếu: chỉ các nước gỡ chiếu
  const c = mk([['K', 9, 4], ['k', 0, 3], ['r', 5, 4], ['R', 6, 0]]);
  assert.ok(E.inCheck(c, 'r'));
  const moves = E.legalMoves(c);
  for (const m of moves) assert.ok(!E.inCheck(E.makeMove(c, m).pos, 'r'));
  assert.ok(moves.some(m => m.from === sq(6, 0) && m.to === sq(6, 4)), 'chặn bằng Xe');
});

test('chiếu bí: bị chiếu và hết nước', () => {
  const p = mk([['K', 9, 3], ['k', 0, 4], ['R', 0, 0], ['R', 1, 0]], 'b');
  assert.ok(E.inCheck(p, 'b'));
  assert.strictEqual(E.legalMoves(p).length, 0);
});

test('hết nước: không bị chiếu nhưng không còn nước đi', () => {
  const p = mk([['K', 9, 4], ['k', 0, 3], ['R', 1, 8]], 'b');
  assert.ok(!E.inCheck(p, 'b'));
  assert.strictEqual(E.legalMoves(p).length, 0);
});

test('makeMove trả quân bị ăn, báo chiếu, không sửa thế cũ', () => {
  const p = mk([['K', 9, 3], ['k', 0, 4], ['R', 5, 0], ['n', 5, 4]]);
  const before = E.toFen(p);
  const r = E.makeMove(p, { from: sq(5, 0), to: sq(5, 4) });
  assert.strictEqual(r.captured, 'n');
  assert.strictEqual(r.capturedDown, false);
  assert.strictEqual(r.check, true, 'Xe ăn Mã xong chiếu Tướng đen trên cột 4');
  assert.strictEqual(r.pos.turn, 'b');
  assert.strictEqual(E.toFen(p), before);
  assert.strictEqual(E.isLegal(p, { from: sq(5, 0), to: sq(4, 1) }), false);
});

test('băm thế cờ: cùng thế cùng mã dù khác thứ tự nước, khác bên tới lượt thì khác mã', () => {
  const s = E.start();
  const go = (pos, seq) => seq.reduce((p, [a, b]) => E.makeMove(p, { from: a, to: b }).pos, pos);
  const x = go(s, [[sq(9, 0), sq(8, 0)], [sq(0, 0), sq(1, 0)], [sq(9, 8), sq(8, 8)], [sq(0, 8), sq(1, 8)]]);
  const y = go(s, [[sq(9, 8), sq(8, 8)], [sq(0, 8), sq(1, 8)], [sq(9, 0), sq(8, 0)], [sq(0, 0), sq(1, 0)]]);
  assert.strictEqual(E.hash(x), E.hash(y));
  assert.notStrictEqual(E.hash(s), E.hash(Object.assign({}, s, { turn: 'b' })));
  assert.match(E.hash(s), /^[0-9a-f]{16}$/);
  assert.strictEqual(E.hash(s), E.hash(E.start()), 'ổn định qua mỗi lần tạo');
});

test('hasAttackers: còn Xe, Mã, Pháo, Tốt mới có quân tấn công', () => {
  assert.ok(E.hasAttackers(E.start(), 'r'));
  const p = mk([['K', 9, 4], ['k', 0, 3], ['A', 8, 4], ['B', 9, 2], ['p', 6, 0]]);
  assert.ok(!E.hasAttackers(p, 'r'));
  assert.ok(E.hasAttackers(p, 'b'));
});

// sinh số ngẫu nhiên có hạt giống để test lặp lại được
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function kingsFacing(pos) {
  const a = E.findKing(pos.board, 'r'), b = E.findKing(pos.board, 'b');
  if (E.colOf(a) !== E.colOf(b)) return false;
  for (let r = E.rowOf(b) + 1; r < E.rowOf(a); r++) if (pos.board[E.at(r, E.colOf(a))]) return false;
  return true;
}

test('200 ván ngẫu nhiên: không bao giờ hai Tướng đối mặt, bên vừa đi không bị chiếu', () => {
  const rand = rng(20261202);
  let plies = 0;
  for (let g = 0; g < 200; g++) {
    let pos = E.start();
    for (let k = 0; k < 160; k++) {
      const moves = E.legalMoves(pos);
      if (!moves.length) break;
      const m = moves[Math.floor(rand() * moves.length)];
      const mover = pos.turn;
      const r = E.makeMove(pos, m);
      pos = r.pos;
      plies++;
      assert.ok(!kingsFacing(pos), 'hai Tướng đối mặt ở ván ' + g);
      assert.ok(!E.inCheck(pos, mover), 'bên vừa đi bị chiếu ở ván ' + g);
      assert.strictEqual(r.check, E.inCheck(pos, pos.turn));
      assert.ok(E.findKing(pos.board, 'r') >= 0 && E.findKing(pos.board, 'b') >= 0, 'Tướng không bao giờ bị ăn');
    }
  }
  assert.ok(plies > 10000);
});
