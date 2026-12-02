// Ký hiệu nước đi kiểu Việt cho cả Đỏ và Đen.
const test = require('node:test');
const assert = require('node:assert');
const E = require('../../../src/games/cotuong/engine');
const { notate } = require('../../../src/games/cotuong/notation');

const sq = (r, c) => E.at(r, c);
const mv = (r1, c1, r2, c2) => ({ from: sq(r1, c1), to: sq(r2, c2) });
function mk(pieces, turn = 'r') {
  const board = new Array(90).fill(null);
  for (const [p, r, c] of pieces) board[E.at(r, c)] = p;
  return { board, turn, down: new Set() };
}

test('nước mở đầu của Đỏ', () => {
  const s = E.start();
  assert.strictEqual(notate(s, mv(7, 7, 7, 4)), 'Pháo 2 bình 5');
  assert.strictEqual(notate(s, mv(7, 1, 7, 4)), 'Pháo 8 bình 5');
  assert.strictEqual(notate(s, mv(9, 1, 7, 2)), 'Mã 8 tiến 7');
  assert.strictEqual(notate(s, mv(9, 7, 7, 6)), 'Mã 2 tiến 3');
  assert.strictEqual(notate(s, mv(9, 8, 8, 8)), 'Xe 1 tiến 1');
  assert.strictEqual(notate(s, mv(9, 0, 7, 0)), 'Xe 9 tiến 2');
  assert.strictEqual(notate(s, mv(9, 3, 8, 4)), 'Sĩ 6 tiến 5');
  assert.strictEqual(notate(s, mv(9, 2, 7, 4)), 'Tượng 7 tiến 5');
  assert.strictEqual(notate(s, mv(9, 4, 8, 4)), 'Tướng 5 tiến 1');
  assert.strictEqual(notate(s, mv(6, 6, 5, 6)), 'Tốt 3 tiến 1');
});

test('nước của Đen đếm cột theo hướng nhìn của Đen', () => {
  const s = Object.assign(E.start(), { turn: 'b' });
  assert.strictEqual(notate(s, mv(2, 1, 2, 4)), 'Pháo 2 bình 5');
  assert.strictEqual(notate(s, mv(2, 7, 2, 4)), 'Pháo 8 bình 5');
  assert.strictEqual(notate(s, mv(0, 1, 2, 2)), 'Mã 2 tiến 3');
  assert.strictEqual(notate(s, mv(0, 8, 1, 8)), 'Xe 9 tiến 1');
  assert.strictEqual(notate(s, mv(0, 6, 2, 4)), 'Tượng 7 tiến 5');
  assert.strictEqual(notate(s, mv(3, 2, 4, 2)), 'Tốt 3 tiến 1');
});

test('thoái và bình', () => {
  const p = mk([['K', 9, 3], ['k', 0, 5], ['R', 5, 0], ['N', 5, 4], ['r', 3, 8], ['n', 4, 4], ['A', 8, 4]]);
  assert.strictEqual(notate(p, mv(5, 0, 9, 0)), 'Xe 9 thoái 4');
  assert.strictEqual(notate(p, mv(5, 0, 5, 3)), 'Xe 9 bình 6');
  assert.strictEqual(notate(p, mv(5, 4, 7, 5)), 'Mã 5 thoái 4');
  assert.strictEqual(notate(p, mv(8, 4, 9, 5)), 'Sĩ 5 thoái 4');
  assert.strictEqual(notate(p, mv(3, 8, 1, 8)), 'Xe 9 thoái 2');
  assert.strictEqual(notate(p, mv(3, 8, 3, 6)), 'Xe 9 bình 7');
  assert.strictEqual(notate(p, mv(4, 4, 2, 3)), 'Mã 5 thoái 4');
});

test('hai quân cùng loại cùng cột: trước / sau; ba Tốt: trước / giữa / sau', () => {
  const p = mk([['K', 9, 3], ['k', 0, 5], ['R', 5, 0], ['R', 7, 0], ['r', 2, 8], ['r', 4, 8], ['P', 2, 4], ['P', 3, 4], ['P', 4, 4]]);
  assert.strictEqual(notate(p, mv(5, 0, 5, 3)), 'Xe trước bình 6');
  assert.strictEqual(notate(p, mv(7, 0, 6, 0)), 'Xe sau tiến 1');
  // Đen: quân đứng trước là quân gần phía Đỏ hơn (hàng lớn hơn)
  assert.strictEqual(notate(p, mv(4, 8, 5, 8)), 'Xe trước tiến 1');
  assert.strictEqual(notate(p, mv(2, 8, 1, 8)), 'Xe sau thoái 1');
  assert.strictEqual(notate(p, mv(3, 4, 3, 3)), 'Tốt giữa bình 6');
  assert.strictEqual(notate(p, mv(2, 4, 1, 4)), 'Tốt trước tiến 1');
  assert.strictEqual(notate(p, mv(4, 4, 4, 5)), 'Tốt sau bình 4');
});
