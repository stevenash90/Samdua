// Ký hiệu nước đi kiểu Việt (chỉ chạy ở máy chủ; trình duyệt nhận sẵn chữ).
//
// Tên quân, cột xuất phát đếm 1 đến 9 từ phải sang trái theo hướng nhìn của bên đi, rồi tiến / thoái / bình.
// Xe, Pháo, Tốt, Tướng tiến hoặc thoái thì số sau là số ô; Mã, Sĩ, Tượng và mọi nước bình thì số sau là cột đến.
// Ví dụ "Pháo 2 bình 5", "Mã 8 tiến 7", "Xe 1 tiến 1".
// Hai quân cùng loại cùng cột thì thay số cột bằng trước / sau (ba quân: trước / giữa / sau; nhiều hơn: giữa 2, giữa 3…).
// Cờ úp: quân úp ghi "Úp", tính hướng / số theo loại quân của ô, rồi thêm quân lật ra: "Úp 2 tiến 1 → Mã".
// Quân úp chỉ so với quân úp cùng loại ô (đi giống nhau) cùng cột; quân ngửa chỉ so với quân ngửa.
const E = require('./engine');

const NAMES = { K: 'Tướng', A: 'Sĩ', B: 'Tượng', N: 'Mã', R: 'Xe', C: 'Pháo', P: 'Tốt' };
const STRAIGHT = new Set(['K', 'R', 'C', 'P']);   // đi thẳng: số sau là số ô

// cột theo hướng nhìn của bên đi: Đỏ nhìn từ dưới lên (cột 8 của bàn là cột 1 của Đỏ), Đen nhìn từ trên xuống
const fileOf = (side, col) => (side === 'r' ? 9 - col : col + 1);

function rankLabels(n) {
  if (n === 2) return ['trước', 'sau'];
  if (n === 3) return ['trước', 'giữa', 'sau'];
  const out = ['trước'];
  for (let k = 2; k < n; k++) out.push('giữa ' + k);
  out.push('sau');
  return out;
}

// pos: thế cờ trước khi đi; move: {from, to}; reveal: quân thật lật ra (Cờ úp). Trả chữ, ví dụ "Mã 8 tiến 7".
function notate(pos, move, reveal) {
  const p = pos.board[move.from];
  if (!p) return '';
  const down = !!(pos.down && pos.down.has(move.from));
  const side = E.sideOf(p), t = E.typeOf(p);
  const r1 = E.rowOf(move.from), c1 = E.colOf(move.from), r2 = E.rowOf(move.to), c2 = E.colOf(move.to);
  const ahead = (r2 - r1) * (side === 'r' ? -1 : 1);   // > 0: tiến về phía đối thủ
  const dir = ahead > 0 ? 'tiến' : ahead < 0 ? 'thoái' : 'bình';
  const num = dir !== 'bình' && STRAIGHT.has(t) ? Math.abs(r2 - r1) : fileOf(side, c2);
  // quân cùng loại cùng cột: xếp từ quân đứng trước (gần đối thủ nhất) tới quân đứng sau
  const same = [];
  for (let r = 0; r < E.ROWS; r++) {
    const sq = E.at(r, c1), q = pos.board[sq];
    if (!q) continue;
    const qDown = !!(pos.down && pos.down.has(sq));
    if (qDown === down && q === p) same.push(r);
  }
  let where = String(fileOf(side, c1));
  if (same.length > 1) {
    same.sort((a, b) => (side === 'r' ? a - b : b - a));
    where = rankLabels(same.length)[same.indexOf(r1)];
  }
  if (down) return `Úp ${where} ${dir} ${num}` + (reveal ? ` → ${NAMES[E.typeOf(reveal)]}` : '');
  return `${NAMES[t]} ${where} ${dir} ${num}`;
}

module.exports = { notate, NAMES, fileOf };
