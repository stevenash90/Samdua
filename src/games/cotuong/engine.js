// Luật cờ tướng thuần, không phụ thuộc gì (dùng cho Cờ tướng và Cờ úp, chỉ chạy ở máy chủ).
//
// Bàn 9 cột × 10 hàng, ô sq = hàng × 9 + cột. Hàng 0 là hàng đáy của Đen (trên cùng), hàng 9 là hàng đáy của Đỏ.
// Đỏ đi trước và tiến theo chiều hàng giảm.
// Quân ghi theo chữ FEN: K Tướng, A Sĩ, B Tượng, N Mã, R Xe, C Pháo, P Tốt; chữ hoa là Đỏ, chữ thường là Đen.
//
// Thế cờ: { board, turn, down }
//   board  mảng 90 phần tử: chữ FEN hoặc null
//   turn   'r' | 'b' (bên tới lượt)
//   down   Set các ô đang có quân úp (Cờ úp). Ở Cờ tướng luôn rỗng. Với quân úp, board[sq] là loại quân
//          của ô xuất phát (để sinh nước), không phải quân thật: engine không bao giờ biết quân thật.
//   coup   true ở Cờ úp: Sĩ, Tượng đã lật đi chéo ở bất kỳ đâu (Tượng vẫn bị cản mắt). Quân úp ở ô Sĩ / Tượng
//          vẫn theo luật cũ (trong cung / không qua sông). Tướng luôn trong cung, Tốt luôn theo sông.
//
// Engine không giữ lịch sử: lặp thế, đếm lượt không ăn quân, đồng hồ do phòng lo.

const COLS = 9, ROWS = 10, N = COLS * ROWS;
const START_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w';

const rowOf = sq => (sq / COLS) | 0;
const colOf = sq => sq % COLS;
const at = (r, c) => r * COLS + c;
const onBoard = (r, c) => r >= 0 && r < ROWS && c >= 0 && c < COLS;
const sideOf = p => (p === p.toUpperCase() ? 'r' : 'b');
const typeOf = p => p.toUpperCase();
const other = s => (s === 'r' ? 'b' : 'r');
const inPalace = (s, r, c) => c >= 3 && c <= 5 && (s === 'r' ? r >= 7 && r <= 9 : r >= 0 && r <= 2);
const ownHalf = (s, r) => (s === 'r' ? r >= 5 : r <= 4);
const crossed = (s, r) => !ownHalf(s, r);
const fwd = s => (s === 'r' ? -1 : 1);

const ORTH = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
// Mã: [hàng, cột] đích và chân Mã (ô cạnh Mã theo hướng đi dài)
const KNIGHT = [[-2, -1, -1, 0], [-2, 1, -1, 0], [2, -1, 1, 0], [2, 1, 1, 0], [-1, -2, 0, -1], [1, -2, 0, -1], [-1, 2, 0, 1], [1, 2, 0, 1]];

/* ---------------- FEN ---------------- */
function fromFen(fen) {
  const [placement, side] = String(fen || START_FEN).trim().split(/\s+/);
  const rows = placement.split('/');
  if (rows.length !== ROWS) throw new Error('FEN sai số hàng');
  const board = new Array(N).fill(null);
  rows.forEach((row, r) => {
    let c = 0;
    for (const ch of row) {
      if (/[1-9]/.test(ch)) c += +ch;
      else {
        if (!/[KABNRCPkabnrcp]/.test(ch) || c >= COLS) throw new Error('FEN sai: ' + ch);
        board[at(r, c++)] = ch;
      }
    }
    if (c !== COLS) throw new Error('FEN sai số cột ở hàng ' + r);
  });
  return { board, turn: side === 'b' ? 'b' : 'r', down: new Set() };
}

function toFen(pos) {
  const rows = [];
  for (let r = 0; r < ROWS; r++) {
    let s = '', gap = 0;
    for (let c = 0; c < COLS; c++) {
      const p = pos.board[at(r, c)];
      if (!p) { gap++; continue; }
      if (gap) { s += gap; gap = 0; }
      s += p;
    }
    if (gap) s += gap;
    rows.push(s);
  }
  return rows.join('/') + ' ' + (pos.turn === 'b' ? 'b' : 'w');
}

function clone(pos) { const c = { board: pos.board.slice(), turn: pos.turn, down: new Set(pos.down) }; if (pos.coup) c.coup = true; return c; }

/* ---------------- sinh nước giả hợp lệ (chưa xét chiếu) ---------------- */
// free: Sĩ / Tượng đi tự do (Cờ úp, quân đã lật)
function pseudoFrom(board, sq, out, free) {
  const p = board[sq];
  const s = sideOf(p), t = typeOf(p), r = rowOf(sq), c = colOf(sq);
  const push = (r2, c2) => {
    const to = at(r2, c2), q = board[to];
    if (!q || sideOf(q) !== s) out.push({ from: sq, to });
  };
  switch (t) {
    case 'K':
      for (const [dr, dc] of ORTH) { const r2 = r + dr, c2 = c + dc; if (inPalace(s, r2, c2)) push(r2, c2); }
      break;
    case 'A':
      for (const [dr, dc] of DIAG) { const r2 = r + dr, c2 = c + dc; if (free ? onBoard(r2, c2) : inPalace(s, r2, c2)) push(r2, c2); }
      break;
    case 'B':
      for (const [dr, dc] of DIAG) {
        const r2 = r + 2 * dr, c2 = c + 2 * dc;
        if (!onBoard(r2, c2) || (!free && !ownHalf(s, r2))) continue;
        if (board[at(r + dr, c + dc)]) continue;   // cản mắt Tượng
        push(r2, c2);
      }
      break;
    case 'N':
      for (const [dr, dc, lr, lc] of KNIGHT) {
        const r2 = r + dr, c2 = c + dc;
        if (!onBoard(r2, c2)) continue;
        if (board[at(r + lr, c + lc)]) continue;   // cản chân Mã
        push(r2, c2);
      }
      break;
    case 'R':
      for (const [dr, dc] of ORTH) {
        for (let r2 = r + dr, c2 = c + dc; onBoard(r2, c2); r2 += dr, c2 += dc) {
          const q = board[at(r2, c2)];
          if (!q) { out.push({ from: sq, to: at(r2, c2) }); continue; }
          if (sideOf(q) !== s) out.push({ from: sq, to: at(r2, c2) });
          break;
        }
      }
      break;
    case 'C':
      for (const [dr, dc] of ORTH) {
        let screen = false;
        for (let r2 = r + dr, c2 = c + dc; onBoard(r2, c2); r2 += dr, c2 += dc) {
          const q = board[at(r2, c2)];
          if (!screen) {
            if (!q) out.push({ from: sq, to: at(r2, c2) });
            else screen = true;   // ngòi
          } else if (q) {
            if (sideOf(q) !== s) out.push({ from: sq, to: at(r2, c2) });
            break;
          }
        }
      }
      break;
    case 'P': {
      const r2 = r + fwd(s);
      if (onBoard(r2, c)) push(r2, c);
      if (crossed(s, r)) { if (c > 0) push(r, c - 1); if (c < COLS - 1) push(r, c + 1); }
      break;
    }
  }
}

/* ---------------- chiếu ---------------- */
function findKing(board, side) {
  const k = side === 'r' ? 'K' : 'k';
  for (let sq = 0; sq < N; sq++) if (board[sq] === k) return sq;
  return -1;
}

// Ô sq của bên `side` có đang bị bên kia tấn công không (kể cả hai Tướng đối mặt khi sq là Tướng).
function attackedBy(board, sq, side) {
  const foe = other(side);
  const r = rowOf(sq), c = colOf(sq);
  const is = (q, t) => q && sideOf(q) === foe && typeOf(q) === t;
  // Xe, Pháo, Tướng đối mặt: quét bốn hướng
  for (const [dr, dc] of ORTH) {
    let seen = 0;
    for (let r2 = r + dr, c2 = c + dc; onBoard(r2, c2); r2 += dr, c2 += dc) {
      const q = board[at(r2, c2)];
      if (!q) continue;
      if (seen === 0) {
        if (is(q, 'R')) return true;
        if (dc === 0 && is(q, 'K')) return true;   // hai Tướng đối mặt trên cùng cột trống
        seen = 1;
      } else {
        if (is(q, 'C')) return true;
        break;
      }
    }
  }
  // Mã: Mã ở ô n đi tới sq, chân Mã là ô cạnh n theo hướng dài
  for (const [dr, dc, lr, lc] of KNIGHT) {
    const nr = r - dr, nc = c - dc;
    if (!onBoard(nr, nc) || !is(board[at(nr, nc)], 'N')) continue;
    if (!board[at(nr + lr, nc + lc)]) return true;
  }
  // Tốt: Tốt bên kia đứng ngay trước mặt (theo hướng nó tiến) hoặc ngang hàng khi đã qua sông
  const pr = r - fwd(foe);
  if (onBoard(pr, c) && is(board[at(pr, c)], 'P')) return true;
  for (const dc of [-1, 1]) {
    const c2 = c + dc;
    if (onBoard(r, c2) && is(board[at(r, c2)], 'P') && crossed(foe, r)) return true;
  }
  // Sĩ, Tượng: ở Cờ tướng không bao giờ tới gần Tướng đối phương; ở Cờ úp quân đã lật qua sông được nên phải xét
  for (const [dr, dc] of DIAG) {
    const r1 = r + dr, c1 = c + dc;
    if (!onBoard(r1, c1)) continue;
    if (is(board[at(r1, c1)], 'A')) return true;
    const r2 = r + 2 * dr, c2 = c + 2 * dc;
    if (onBoard(r2, c2) && is(board[at(r2, c2)], 'B') && !board[at(r1, c1)]) return true;   // mắt Tượng trống
  }
  // Tướng sát bên (chỉ xảy ra khi hai Tướng kề nhau trong cung — không có thật, giữ cho đủ)
  for (const [dr, dc] of ORTH) {
    const r2 = r + dr, c2 = c + dc;
    if (onBoard(r2, c2) && is(board[at(r2, c2)], 'K')) return true;
  }
  return false;
}

function inCheck(pos, side) {
  const k = findKing(pos.board, side || pos.turn);
  return k >= 0 && attackedBy(pos.board, k, side || pos.turn);
}

/* ---------------- nước hợp lệ ---------------- */
// Thử nước trên chính board (đi rồi trả lại) để kiểm tra Tướng mình có bị chiếu không.
function leavesKingSafe(board, side, m, king) {
  const cap = board[m.to], p = board[m.from];
  board[m.to] = p; board[m.from] = null;
  const k = m.from === king ? m.to : king;
  const bad = attackedBy(board, k, side);
  board[m.from] = p; board[m.to] = cap;
  return !bad;
}

function legalMoves(pos) {
  const board = pos.board, side = pos.turn;
  const king = findKing(board, side);
  if (king < 0) return [];
  const pseudo = [];
  for (let sq = 0; sq < N; sq++) {
    const p = board[sq];
    if (p && sideOf(p) === side) pseudoFrom(board, sq, pseudo, pos.coup && !pos.down.has(sq));
  }
  return pseudo.filter(m => leavesKingSafe(board, side, m, king));
}

function isLegal(pos, move) {
  if (!move) return false;
  return legalMoves(pos).some(m => m.from === move.from && m.to === move.to);
}

// Đi một nước (đã biết hợp lệ). reveal: quân thật do phòng đưa vào khi quân úp đi (Cờ úp).
// Trả { pos, captured, capturedDown, check }: captured là chữ trên ô bị ăn (với quân úp là loại quân của ô),
// capturedDown cho biết quân bị ăn đang úp.
function makeMove(pos, move, reveal) {
  const next = clone(pos);
  const { from, to } = move;
  const captured = next.board[to] || null;
  const capturedDown = next.down.has(to);
  let piece = next.board[from];
  if (next.down.has(from)) {
    next.down.delete(from);
    if (reveal) piece = reveal;
  }
  next.down.delete(to);
  next.board[to] = piece;
  next.board[from] = null;
  next.turn = other(pos.turn);
  return { pos: next, captured, capturedDown, check: inCheck(next, next.turn) };
}

/* ---------------- băm thế cờ (Zobrist) ---------------- */
// Số ngẫu nhiên sinh từ hạt giống cố định: mã băm giống nhau qua mỗi lần khởi động lại (phòng lưu mã băm trong snapshot).
const PIECES = 'KABNRCPkabnrcp';
const Z = (() => {
  let s = 0x9e3779b9 >>> 0;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
  const t = { piece: [], down: [], turn: [rnd(), rnd()] };
  for (let k = 0; k < PIECES.length; k++) { t.piece.push([]); t.down.push([]); for (let sq = 0; sq < N; sq++) { t.piece[k].push([rnd(), rnd()]); t.down[k].push([rnd(), rnd()]); } }
  return t;
})();
function hash(pos) {
  let a = 0, b = 0;
  for (let sq = 0; sq < N; sq++) {
    const p = pos.board[sq];
    if (!p) continue;
    const z = (pos.down.has(sq) ? Z.down : Z.piece)[PIECES.indexOf(p)][sq];
    a ^= z[0]; b ^= z[1];
  }
  if (pos.turn === 'b') { a ^= Z.turn[0]; b ^= Z.turn[1]; }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/* ---------------- tiện ích cho phòng ---------------- */
// Bên `side` còn quân tấn công (Xe, Mã, Pháo, Tốt, hoặc quân úp) không. Hết thì không chiếu bí được ai.
function hasAttackers(pos, side) {
  for (let sq = 0; sq < N; sq++) {
    const p = pos.board[sq];
    if (!p || sideOf(p) !== side) continue;
    if (pos.down.has(sq) || 'RNCP'.includes(typeOf(p))) return true;
  }
  return false;
}

// Đếm số thế cờ ở độ sâu depth (kiểm tra bộ sinh nước). Đi/trả trên chính bàn để nhanh.
function perft(pos, depth) {
  if (depth <= 0) return 1;
  const work = clone(pos);
  const run = d => {
    const moves = legalMoves(work);
    if (d === 1) return moves.length;
    let n = 0;
    const b = work.board, side = work.turn;
    for (const m of moves) {
      const cap = b[m.to], p = b[m.from];
      b[m.to] = p; b[m.from] = null; work.turn = other(side);
      n += run(d - 1);
      b[m.from] = p; b[m.to] = cap; work.turn = side;
    }
    return n;
  };
  return run(depth);
}

function start() { return fromFen(START_FEN); }
// Thế đầu Cờ úp: hai Tướng ngửa, 15 quân còn lại mỗi bên úp ở ô xuất phát (board giữ loại quân của ô).
function startCoup() {
  const p = start();
  p.coup = true;
  for (let sq = 0; sq < N; sq++) if (p.board[sq] && typeOf(p.board[sq]) !== 'K') p.down.add(sq);
  return p;
}

module.exports = {
  COLS, ROWS, N, START_FEN,
  rowOf, colOf, at, sideOf, typeOf, other,
  fromFen, toFen, clone, start, startCoup,
  legalMoves, isLegal, inCheck, makeMove, hash, hasAttackers, perft, findKing,
  // cho máy chơi (ai.js): sinh nước giả hợp lệ của một quân, xét ô có bị tấn công không, đi/trả trên chính bàn
  pseudoFrom, attackedBy,
};
