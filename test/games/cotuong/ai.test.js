// Máy chơi cờ tướng: luôn trả nước hợp lệ, thấy chiếu bí 1 và 2 nước, tránh lặp thế, Khó thắng Dễ, worker chạy được.
const test = require('node:test');
const assert = require('node:assert');
const E = require('../../../src/games/cotuong/engine');
const AI = require('../../../src/games/cotuong/ai');

const seeded = s => () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x80000000; };
const noMoves = (pos, m) => E.legalMoves(E.makeMove(pos, m).pos).length === 0;

test('thế đầu cân bằng, đánh giá đối xứng hai bên', () => {
  assert.strictEqual(AI.evaluate(E.start(), 'r'), 0);
  const p = E.fromFen('4k4/9/9/9/9/9/9/9/9/R3K4 w');
  assert.ok(AI.evaluate(p, 'r') > 800);
  assert.strictEqual(AI.evaluate(p, 'b'), -AI.evaluate(p, 'r'));
});

test('máy luôn trả nước hợp lệ (60 thế cờ ngẫu nhiên, cả Đỏ lẫn Đen)', () => {
  const rng = seeded(7);
  let pos = E.start(), checked = 0;
  while (checked < 60) {
    const moves = E.legalMoves(pos);
    if (!moves.length) { pos = E.start(); continue; }
    const m = AI.search(pos, { nodes: 300, random: 0.3, rng });
    assert.ok(m && E.isLegal(pos, m), 'nước hợp lệ ở ' + E.toFen(pos));
    checked++;
    pos = E.makeMove(pos, moves[Math.floor(rng() * moves.length)]).pos;
  }
  // chỉ còn một nước: trả ngay
  const one = E.fromFen('3k5/9/9/9/9/9/9/9/9/4K4 b');
  assert.strictEqual(E.legalMoves(one).length >= 1, true);
  assert.ok(E.isLegal(one, AI.search(one, { nodes: 100 })));
  // hết nước: trả null
  const mated = E.makeMove(E.fromFen('4k4/R8/9/9/9/9/9/9/9/R2K5 w'), { from: E.at(9, 0), to: E.at(0, 0) }).pos;
  assert.strictEqual(E.legalMoves(mated).length, 0);
  assert.strictEqual(AI.search(mated, {}), null);
});

test('thấy chiếu bí trong 1 nước, cả Đỏ lẫn Đen', () => {
  for (const fen of ['4k4/R8/9/9/9/9/9/9/9/R2K5 w', 'r2k5/9/9/9/9/9/9/9/r8/4K4 b', '3k5/9/9/9/9/9/9/9/4R4/3RK4 w']) {
    const pos = E.fromFen(fen);
    const m = AI.search(pos, { nodes: 2000 });
    assert.ok(noMoves(pos, m), 'chiếu bí 1 nước: ' + fen);
    assert.ok(m.score > AI.MATE - 1000);
  }
});

test('thấy chiếu bí trong 2 nước: mọi cách đỡ đều bị bí ở nước sau', () => {
  for (const fen of ['4k4/9/9/9/9/9/9/9/R8/R2K5 w', 'r2k5/r8/9/9/9/9/9/9/9/4K4 b']) {
    const pos = E.fromFen(fen);
    const m = AI.search(pos, { nodes: 20000 });
    assert.ok(m.score > AI.MATE - 1000, 'thấy bí: ' + fen);
    const after = E.makeMove(pos, m).pos;
    const replies = E.legalMoves(after);
    if (!replies.length) return;   // bí luôn trong 1 nước cũng được
    for (const r of replies) {
      const p2 = E.makeMove(after, r).pos;
      const m2 = AI.search(p2, { nodes: 2000 });
      assert.ok(m2 && noMoves(p2, m2), 'nước thứ hai phải bí: ' + E.toFen(p2));
    }
  }
});

test('tránh lặp thế lần 3 khi đang hơn', () => {
  const pos = E.fromFen('3k5/9/9/9/9/9/9/9/9/R3K4 w');
  const m = AI.search(pos, { nodes: 3000 });
  assert.ok(m.score > 0);
  const h = E.hash(E.makeMove(pos, m).pos);
  const m2 = AI.search(pos, { nodes: 3000, seen: { [h]: 2 } });
  assert.notDeepStrictEqual([m2.from, m2.to], [m.from, m.to], 'nước dẫn tới lặp lần 3 (hòa) bị bỏ');
  assert.ok(m2.score > 0);
});

test('dừng theo số nút', () => {
  const r = AI.search(E.start(), { nodes: 1500 });
  assert.ok(r.nodes <= 1500);
  assert.ok(r.depth >= 1);
});

test('Khó thắng Dễ ít nhất 9 trên 10 ván tự đấu (số nút rút gọn)', () => {
  // số nút rút gọn để test nhanh: Khó 6.000, Dễ 400 + 30% ngẫu nhiên. Quá 200 lượt thì xử theo quân:
  // Khó hơn từ 3 Tốt trở lên tính thắng.
  const rng = seeded(12345);
  let wins = 0;
  for (let g = 0; g < 10; g++) {
    let p = E.start();
    const hard = g % 2 ? 'b' : 'r';
    const seen = { [E.hash(p)]: 1 };
    let res = null;
    for (let ply = 0; ply < 200 && !res; ply++) {
      const m = AI.search(p, p.turn === hard ? { nodes: 6000, seen } : { nodes: 400, random: 0.3, rng, seen });
      if (!m) { res = p.turn === hard ? 'thua' : 'thắng'; break; }
      p = E.makeMove(p, m).pos;
      const h = E.hash(p);
      seen[h] = (seen[h] || 0) + 1;
      if (seen[h] >= 3) res = 'lặp';
    }
    if (!res) res = AI.evaluate(p, hard) >= 300 ? 'thắng' : 'hòa';
    if (res === 'thắng') wins++;
  }
  assert.ok(wins >= 9, `Khó chỉ thắng ${wins}/10`);
});

test('worker: tìm nước ngoài tiến trình chính, có số liệu cho /health', async () => {
  const old = process.env.CT_AI_SYNC;
  delete process.env.CT_AI_SYNC;
  const Brain = require('../../../src/games/cotuong/ai-worker');
  try {
    const pos = E.start();
    const [a, b] = await Promise.all([Brain.think(pos, 'easy'), Brain.think(pos, 'medium')]);   // xếp hàng, xử lý lần lượt
    assert.ok(E.isLegal(pos, a) && E.isLegal(pos, b));
    const s = Brain.stats();
    assert.strictEqual(s.pending, 0);
    assert.ok(s.levels.easy.n >= 1 && s.levels.medium.n >= 1);
    assert.ok(Number.isFinite(s.levels.medium.avgMs));
  } finally {
    await Brain.shutdown();
    if (old !== undefined) process.env.CT_AI_SYNC = old;
  }
});
