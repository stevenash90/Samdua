// Lịch sử, thống kê, xem lại cho Sâm Lốc (nền tảng gọi qua src/games/sam/index.js).
//   summarize(g, seat)    một dòng trong màn lịch sử
//   stats(games, pid)     số liệu cá nhân từ các ván đã kết thúc
//   replay(g, seat)       dữ liệu xem lại cho người ngồi ghế seat (che bài người khác theo cài đặt phòng)

function summarize(g, seat) {
  const r = g.result || {};
  return {
    title: r.title, type: r.type,
    win: r.winner === seat, delta: g.deltas ? g.deltas[seat] : 0,
  };
}

function stats(games, pid) {
  const s = { games: 0, wins: 0, total: 0, best: 0, worst: 0, samCalls: 0, samWins: 0, samCaught: 0, chops: 0, chopped: 0, cong: 0, trang: 0, streak: 0, bestStreak: 0 };
  const chrono = games.slice().sort((a, b) => a.endedAt - b.endedAt);
  for (const g of chrono) {
    if (g.result && g.result.drill) continue;   // ván dàn bài thử Sâm không tính vào thống kê cá nhân
    const seat = g.players.findIndex(p => p.pid === pid);
    const r = g.result || {}, d = g.deltas ? g.deltas[seat] : 0;
    s.games++;
    s.total += d;
    s.best = Math.max(s.best, d);
    s.worst = Math.min(s.worst, d);
    if (r.winner === seat) { s.wins++; s.streak++; s.bestStreak = Math.max(s.bestStreak, s.streak); } else s.streak = 0;
    if (r.samBy === seat) { s.samCalls++; if (r.type === 'sam') s.samWins++; }
    if (r.type === 'chan' && r.winner === seat) s.samCaught++;
    if (r.type === 'trang' && r.winner === seat) s.trang++;
    for (const e of r.entries || []) {
      if ((e.kind === 'chat2' || e.kind === 'chatde') && e.to === seat) s.chops++;
      if ((e.kind === 'chat2' || e.kind === 'chatde') && e.from === seat) s.chopped++;
      if (e.kind === 'cong' && e.from === seat) s.cong++;
    }
  }
  return s;
}

function replay(g, seat) {
  const policy = (g.settings && g.settings.replayPolicy) || 'all';
  const events = g.events.map(e => {
    if (e.type !== 'deal' || policy === 'all') return e;
    return Object.assign({}, e, { hands: e.hands.map((h, k) => (k === seat ? h : h.map(() => -1))) });
  });
  return { policy, events, points: g.settings && g.settings.points };
}

module.exports = { summarize, stats, replay };
