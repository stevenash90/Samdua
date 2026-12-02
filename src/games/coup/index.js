// Mô tả game Cờ úp cho nền tảng (xem src/games/index.js). Dùng chung mã với Cờ tướng (src/games/cotuong/),
// biến thể 'up': quân úp xáo ngẫu nhiên, lật khi đi, Sĩ / Tượng đã lật đi tự do, không có xin đi lại.
// Lịch sử và thống kê tách riêng theo id game 'coup'.
const C = require('../cotuong/config');
const room = require('../cotuong/room');
const history = require('../cotuong/history');

module.exports = {
  id: 'coup',
  name: 'Cờ úp',
  minPlayers: C.MIN_PLAYERS,
  maxPlayers: C.MAX_PLAYERS,
  bots: true,
  spectators: true,
  Room: room.makeRoom('coup', 'up'),
  normalizeSettings: (s, base) => room.normalizeSettings(s, base, 'up'),
  DEFAULT_SETTINGS: () => room.normalizeSettings({}, null, 'up'),
  config: C,
  summarize: history.summarize,
  stats: history.stats,
  replay: history.replay,
};
