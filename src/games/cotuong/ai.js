// Máy chơi cờ tướng: hàm thuần search(pos, opts) trả nước đi { from, to }.
// Alpha-beta (negamax), đào sâu dần, sắp nước ăn quân trước (MVV-LVA) và nước sát thủ, tìm tiếp nước ăn quân ở lá,
// bảng điểm theo vị trí. Dừng theo số nút (không theo thời gian) để kết quả giống nhau trên máy nhanh hay chậm;
// thêm trần thời gian để không bao giờ treo quá lâu.
//
// opts:
//   nodes    số nút tối đa (mức Dễ / Vừa / Khó đặt trong config.js)
//   random   xác suất chọn ngẫu nhiên trong nhóm nước tốt nhất (mức Dễ 0,3)
//   timeMs   trần thời gian (mặc định 5000)
//   seen     { mã băm: số lần đã xuất hiện } của ván, để máy tránh lặp thế (lần 3 là hết ván)
//   rng      hàm ngẫu nhiên (test truyền hàm có hạt giống)
//   downVal  Cờ úp: { r, b } giá trị một quân úp của mỗi bên (trung bình các quân chưa lộ, phòng tính theo
//            những gì ghế của máy được biết)
//
// Chỉ đọc pos.board, pos.turn, pos.down, pos.coup. Ở Cờ úp, board của quân úp là loại quân của ô, không phải
// quân thật, nên máy không thể nhìn trộm. Trong cây tìm, quân úp đi rồi vẫn coi là "chưa biết": giữ giá trị
// trung bình và đi theo loại quân của ô xuất phát.
const E = require('./engine');

const MATE = 100000;
const INF = 1e9;
const MAX_PLY = 64;

/* ---------------- đánh giá ---------------- */
const BASE = { K: 0, A: 200, B: 200, N: 400, R: 900, C: 450, P: 100 };
// điểm thêm theo vị trí, nhìn từ phía chủ quân: rr = 0 là hàng đáy đối phương, rr = 9 là hàng đáy của mình
function bonus(t, rr, c) {
  const center = 4 - Math.abs(c - 4);   // 0 ở mép, 4 ở cột giữa
  switch (t) {
    case 'P':
      if (rr >= 5) return 0;                                   // chưa qua sông
      if (rr === 0) return 40;                                 // xuống tới đáy: yếu đi
      return 90 + center * 10 + (rr <= 3 && rr >= 1 ? 20 : 0);
    case 'N': return center * 8 + (rr >= 2 && rr <= 5 ? 25 : 0) - (rr === 9 ? 20 : 0);
    case 'C': return (c === 4 ? 25 : 0) + (rr === 7 ? 10 : 0);
    case 'R': return center * 4 + (rr <= 4 ? 20 : 0) + (rr === 1 || rr === 2 ? 15 : 0);
    case 'K': return rr === 9 ? 10 : 0;
    default: return 0;
  }
}
// VAL[chữ quân][ô]: Đỏ mang dấu dương, Đen dấu âm
const VAL = {};
for (const p of 'KABNRCPkabnrcp') {
  const t = E.typeOf(p), red = E.sideOf(p) === 'r';
  VAL[p] = new Int32Array(E.N);
  for (let sq = 0; sq < E.N; sq++) {
    const r = E.rowOf(sq), c = E.colOf(sq);
    const v = BASE[t] + bonus(t, red ? r : 9 - r, c);
    VAL[p][sq] = red ? v : -v;
  }
}
const ORDER = { K: 0, A: 2, B: 2, N: 4, R: 9, C: 4.5, P: 1 };   // để sắp nước ăn quân

// dn: mảng đánh dấu ô có quân úp; dv: { r, b } giá trị quân úp
function material(board, dn, dv) {
  let s = 0;
  for (let sq = 0; sq < E.N; sq++) {
    const p = board[sq];
    if (!p) continue;
    s += dn && dn[sq] ? (E.sideOf(p) === 'r' ? dv.r : -dv.b) : VAL[p][sq];
  }
  return s;
}
function downArray(pos) {
  const dn = new Uint8Array(E.N);
  for (const sq of pos.down || []) dn[sq] = 1;
  return dn;
}
const DV = { r: 300, b: 300 };
// điểm thế cờ nhìn từ phía side (dương là side đang hơn)
function evaluate(pos, side, downVal) {
  const s = material(pos.board, downArray(pos), downVal || DV);
  return (side || pos.turn) === 'r' ? s : -s;
}

/* ---------------- tìm kiếm ---------------- */
function search(pos, opts = {}) {
  const board = pos.board.slice();
  let side = pos.turn;
  const limit = Math.max(50, opts.nodes || 20000);
  const deadline = Date.now() + (opts.timeMs || 5000);
  const rng = opts.rng || Math.random;
  const seen = opts.seen || {};
  const coup = !!pos.coup;
  const dn = downArray(pos), dv = opts.downVal || DV;
  const val = (p, sq) => (dn[sq] ? (E.sideOf(p) === 'r' ? dv.r : -dv.b) : VAL[p][sq]);
  let score = material(board, dn, dv);   // Đỏ trừ Đen, cập nhật khi đi / trả
  let nodes = 0, stop = false;
  const killers = [];
  for (let k = 0; k < MAX_PLY + 2; k++) killers.push([-1, -1]);

  const tick = () => {
    if (++nodes >= limit || ((nodes & 1023) === 0 && Date.now() > deadline)) stop = true;
  };
  const evalSide = () => (side === 'r' ? score : -score);
  const pseudo = s => {
    const out = [];
    for (let sq = 0; sq < E.N; sq++) { const p = board[sq]; if (p && E.sideOf(p) === s) E.pseudoFrom(board, sq, out, coup && !dn[sq]); }
    return out;
  };
  // đi / trả trên chính bàn
  // m.u: lúc trả cần khôi phục cờ úp của ô đi (bit 1) và ô bị ăn (bit 2)
  const make = m => {
    const p = board[m.from], cap = board[m.to];
    if (cap) score -= val(cap, m.to);
    score -= val(p, m.from);
    m.u = dn[m.from] | (dn[m.to] << 1);
    dn[m.to] = dn[m.from]; dn[m.from] = 0;
    score += val(p, m.to);
    board[m.to] = p; board[m.from] = null; side = side === 'r' ? 'b' : 'r';
    return cap;
  };
  const unmake = (m, cap) => {
    const p = board[m.to];
    score -= val(p, m.to);
    dn[m.from] = m.u & 1; dn[m.to] = (m.u >> 1) & 1;
    score += val(p, m.from);
    if (cap) score += val(cap, m.to);
    board[m.from] = p; board[m.to] = cap; side = side === 'r' ? 'b' : 'r';
  };
  const key = m => m.from * 90 + m.to;
  const capScore = m => (board[m.to] ? 100 * ORDER[E.typeOf(board[m.to])] - ORDER[E.typeOf(board[m.from])] : 0);
  const order = (moves, ply, first) => {
    const k = killers[ply];
    for (const m of moves) {
      const id = key(m);
      m.o = id === first ? 1e6 : board[m.to] ? 1000 + capScore(m) : id === k[0] ? 900 : id === k[1] ? 800 : 0;
    }
    moves.sort((a, b) => b.o - a.o);
    return moves;
  };

  function qsearch(alpha, beta, ply) {
    tick();
    if (stop) return 0;
    const stand = evalSide();
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    if (ply >= MAX_PLY) return stand;
    const me = side;
    const king = E.findKing(board, me);
    const moves = pseudo(me).filter(m => board[m.to]);
    for (const m of moves) m.o = capScore(m);
    moves.sort((a, b) => b.o - a.o);
    for (const m of moves) {
      if (E.typeOf(board[m.to]) === 'K') return MATE - ply;   // ăn được Tướng: nước trước của đối phương không hợp lệ
      const cap = make(m);
      if (E.attackedBy(board, m.from === king ? m.to : king, me)) { unmake(m, cap); continue; }
      const v = -qsearch(-beta, -alpha, ply + 1);
      unmake(m, cap);
      if (stop) return 0;
      if (v >= beta) return v;
      if (v > alpha) alpha = v;
    }
    return alpha;
  }

  function negamax(depth, alpha, beta, ply) {
    tick();
    if (stop) return 0;
    const me = side;
    const king = E.findKing(board, me);
    if (king < 0) return -MATE + ply;
    const inChk = E.attackedBy(board, king, me);
    if (depth <= 0) {
      if (!inChk || ply >= MAX_PLY) return qsearch(alpha, beta, ply);
      depth = 1;   // đang bị chiếu: tìm thêm một lớp để thấy chiếu bí
    }
    const moves = order(pseudo(me), ply, -1);
    let best = -INF, legal = 0;
    for (const m of moves) {
      const cap = make(m);
      if (E.attackedBy(board, m.from === king ? m.to : king, me)) { unmake(m, cap); continue; }
      legal++;
      const v = -negamax(depth - 1, -beta, -alpha, ply + 1);
      unmake(m, cap);
      if (stop) return 0;
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) {
        if (!cap) { const k = killers[ply], id = key(m); if (k[0] !== id) { k[1] = k[0]; k[0] = id; } }
        break;
      }
    }
    if (!legal) return -MATE + ply;   // cờ tướng: hết nước (bị chiếu hay không) đều thua
    return best;
  }

  // nước gốc: lọc nước hợp lệ một lần, xét lặp thế theo lịch sử ván
  const rootPos = { board: pos.board.slice(), turn: pos.turn, down: new Set(pos.down || []), coup };
  const root = E.legalMoves(rootPos).map(m => {
    const r = E.makeMove(rootPos, m);
    const n = seen[E.hash(r.pos)] || 0;
    // lần thứ 3: hết ván. Đang chiếu thì có thể bị xử thua chiếu dai, không chiếu thì hòa
    const fixed = n >= 2 ? (r.check ? -MATE / 2 : 0) : null;
    return { from: m.from, to: m.to, check: r.check, fixed, penalty: n === 1 && r.check ? 30 : 0, score: -INF };
  });
  if (!root.length) return null;
  if (root.length === 1) return { from: root[0].from, to: root[0].to, score: 0, nodes: 0, depth: 0 };

  let bestMoves = root.slice(), depthDone = 0;
  for (let depth = 1; depth <= MAX_PLY && !stop; depth++) {
    let alpha = -INF, done = 0;
    const scores = new Map();
    for (const m of bestMoves) {
      let v;
      if (m.fixed !== null) v = m.fixed;
      else {
        const cap = make(m);
        v = -negamax(depth - 1, -INF, -alpha, 1) - m.penalty;
        unmake(m, cap);
      }
      if (stop) break;
      scores.set(m, v);
      done++;
      if (v > alpha) alpha = v;
    }
    if (!done) break;
    // vòng dở dang vẫn dùng được: nước đầu (nước tốt nhất vòng trước) đã tìm xong nên điểm cao nhất không tệ hơn
    for (const m of bestMoves) if (scores.has(m)) m.score = scores.get(m);
    const searched = bestMoves.filter(m => scores.has(m)), rest = bestMoves.filter(m => !scores.has(m));
    searched.sort((a, b) => b.score - a.score);
    bestMoves = searched.concat(rest);
    if (done === bestMoves.length) depthDone = depth;
    if (Math.abs(bestMoves[0].score) > MATE - 1000) break;   // đã thấy chiếu bí: thôi
  }
  let pick = bestMoves[0];
  if (opts.random && rng() < opts.random) {
    // nhóm tốt nhất: tối đa 4 nước, kém nước đầu không quá 1,5 Tốt, không chọn nước dẫn tới bị chiếu bí
    const top = bestMoves.filter(m => m.score > -INF && m.score >= pick.score - 150 && m.score > -MATE + 1000).slice(0, 4);
    if (top.length) pick = top[Math.floor(rng() * top.length)];
  }
  return { from: pick.from, to: pick.to, score: pick.score, nodes, depth: depthDone };
}

module.exports = { search, evaluate, MATE };
