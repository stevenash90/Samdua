// Lịch sử, thống kê, xem lại cho Cờ tướng / Cờ úp (nền tảng gọi qua index.js).
// Chỉ thắng / hòa / thua, không điểm. Thống kê chỉ đếm ván giữa hai người; ván với máy đếm riêng theo mức.
const { REASON_TEXT } = require('./room');

const outcome = (r, seat) => (r.winner === -1 ? 'draw' : r.winner === seat ? 'win' : 'loss');
const WORD = { win: 'Thắng', draw: 'Hòa', loss: 'Thua' };

function summarize(g, seat) {
  const r = g.result || {};
  const out = outcome(r, seat);
  const color = r.red === seat ? 'Đỏ' : 'Đen';
  return {
    title: `${WORD[out]} · ${REASON_TEXT[r.reason] || r.reason || ''}`,
    outcome: out, reason: r.reason, color, plies: r.plies || 0, vsBot: !!r.vsBot, void: !!r.void,
    win: out === 'win', delta: 0,
  };
}

function stats(games, pid) {
  const s = { games: 0, wins: 0, draws: 0, losses: 0, streak: 0, bestStreak: 0, asRed: 0, redWins: 0, bot: { easy: [0, 0], medium: [0, 0], hard: [0, 0] } };
  const chrono = games.slice().sort((a, b) => a.endedAt - b.endedAt);
  for (const g of chrono) {
    const r = g.result || {};
    if (r.void) continue;
    const seat = g.players.findIndex(p => p.pid === pid);
    if (seat < 0) continue;
    const out = outcome(r, seat);
    if (r.vsBot) {   // ván với máy: [thắng, số ván] theo mức
      const b = s.bot[r.botLevel] || (s.bot[r.botLevel] = [0, 0]);
      b[1]++; if (out === 'win') b[0]++;
      continue;
    }
    s.games++;
    if (out === 'win') { s.wins++; s.streak++; s.bestStreak = Math.max(s.bestStreak, s.streak); } else s.streak = 0;
    if (out === 'draw') s.draws++;
    if (out === 'loss') s.losses++;
    if (r.red === seat) { s.asRed++; if (out === 'win') s.redWins++; }
  }
  s.botGames = Object.values(s.bot).reduce((n, b) => n + b[1], 0);
  return s;
}

// ván đã kết thúc: xem đủ mọi nước, kể cả quân thật của quân úp
function replay(g) {
  const events = g.events.filter(e => e.type === 'move' || e.type === 'undo' || e.type === 'start' || e.type === 'end');
  return { events, variant: (g.result && g.result.variant) || 'standard', red: g.result ? g.result.red : 0 };
}

module.exports = { summarize, stats, replay };
