// Ván dàn bài thử Sâm (chế độ công khai, chủ phòng bật; cả bàn được báo trước, ván không tính điểm).
// Người báo Sâm nhận bài "đẹp": sảnh 7 lá + bộ ba K, hoặc sảnh 8 lá + đôi K.
// Người bắt Sâm nhận bài chặn được MỌI nước của người báo: sảnh cùng độ dài cao hơn 1 bậc + bộ ba A / đôi A.
//   - lá lẻ của người báo (cao nhất là K) → A chặn
//   - đôi K → đôi A, bộ ba K → bộ ba A
//   - sảnh bất kỳ cắt từ sảnh của người báo → sảnh cùng độ dài, cao hơn 1 bậc, cắt từ sảnh của người bắt
// Lá: id = hạng * 4 + chất (hạng 0 = '3' … 8 = 'J', 9 = 'Q', 10 = 'K', 11 = 'A', 12 = '2').
const crypto = require('crypto');
const R = require('./rules');

const K = 10, A = 11, Q = 9;
const HAND = 10;

/** rnd(n) → số nguyên ngẫu nhiên 0..n-1 (truyền vào để test cố định được). */
function drillHands(n, samSeat, catchSeat, rnd = x => crypto.randomInt(x)) {
  for (let tries = 0; tries < 200; tries++) {
    const len = rnd(2) ? 7 : 8;                      // 7 lá + ba K, hoặc 8 lá + đôi K
    const tail = HAND - len;                         // 3 (bộ ba) hoặc 2 (đôi)
    const maxStart = Q - len;                        // sảnh người bắt kết thúc tối đa ở Q (không đụng K, A)
    const s = rnd(maxStart + 1);                     // hạng bắt đầu của sảnh người báo
    const used = new Set();
    const take = rank => {                           // lấy một lá hạng rank, chất ngẫu nhiên còn trống
      const free = [0, 1, 2, 3].map(x => rank * 4 + x).filter(c => !used.has(c));
      const c = free[rnd(free.length)];
      used.add(c);
      return c;
    };
    const sam = [], cat = [];
    for (let r = s; r < s + len; r++) sam.push(take(r));
    for (let k = 0; k < tail; k++) sam.push(take(K));
    for (let r = s + 1; r <= s + len; r++) cat.push(take(r));
    for (let k = 0; k < tail; k++) cat.push(take(A));
    if (R.instantWin(sam) || R.instantWin(cat)) continue;   // tránh vô tình ăn trắng (đồng màu…)
    // bài còn lại chia ngẫu nhiên cho người khác
    const rest = Array.from({ length: 52 }, (_, i) => i).filter(c => !used.has(c));
    for (let i = rest.length - 1; i > 0; i--) { const j = rnd(i + 1); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    const hands = [];
    let off = 0;
    for (let i = 0; i < n; i++) {
      if (i === samSeat) hands.push(sam);
      else if (i === catchSeat) hands.push(cat);
      else { hands.push(rest.slice(off, off + HAND)); off += HAND; }
    }
    if (hands.some((h, i) => i !== samSeat && i !== catchSeat && R.instantWin(h))) continue;
    return hands.map(h => h.slice().sort((a, b) => a - b));
  }
  return null;
}

module.exports = { drillHands };
