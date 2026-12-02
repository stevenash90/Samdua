// Mô tả game Cờ tướng cho nền tảng (xem src/games/index.js). Cờ úp dùng chung mã, biến thể 'up' (bản 3.13).
const C = require('./config');
const room = require('./room');
const history = require('./history');

module.exports = {
  id: 'cotuong',
  name: 'Cờ tướng',
  minPlayers: C.MIN_PLAYERS,
  maxPlayers: C.MAX_PLAYERS,
  bots: false,                // máy chơi có ở bản 3.12
  spectators: true,
  Room: room.makeRoom('cotuong', 'standard'),
  normalizeSettings: room.normalizeSettings,
  DEFAULT_SETTINGS: room.DEFAULT_SETTINGS,
  config: C,
  summarize: history.summarize,
  stats: history.stats,
  replay: history.replay,
};
