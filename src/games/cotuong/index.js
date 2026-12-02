// Mô tả game Cờ tướng cho nền tảng (xem src/games/index.js). Cờ úp dùng chung mã, biến thể 'up' (src/games/coup/).
const C = require('./config');
const room = require('./room');
const history = require('./history');
const Brain = require('./ai-worker');

module.exports = {
  id: 'cotuong',
  name: 'Cờ tướng',
  minPlayers: C.MIN_PLAYERS,
  maxPlayers: C.MAX_PLAYERS,
  bots: true,
  spectators: true,
  Room: room.makeRoom('cotuong', 'standard'),
  normalizeSettings: room.normalizeSettings,
  DEFAULT_SETTINGS: room.DEFAULT_SETTINGS,
  config: C,
  summarize: history.summarize,
  stats: history.stats,
  replay: history.replay,
  health: Brain.stats,        // /health?key=…: lượt tìm đang chờ, thời gian tìm trung bình từng mức
};
