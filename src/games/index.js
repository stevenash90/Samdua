// Danh sách game của nền tảng. Thêm game mới:
//   1. Tạo thư mục src/games/<id>/ với index.js xuất { id, name, minPlayers, maxPlayers, Room, normalizeSettings }.
//      Room phải có cùng giao diện với Sâm: handle(pid, msg), view(i, role), eventsFor(i), commit(), publish(), tick(),
//      snapshot(), static restore(snap, deps), close(), addHuman/addSpectator/who/connect/disconnect/listing…
//      Game kế thừa BaseRoom (src/platform/room-base.js) thì có sẵn gần hết; lưu ván bằng cách đẩy vào this.pending
//      (gameStart có trường game, mỗi sự kiện có seq tăng dần, gameEnd) rồi commit().
//      Tùy chọn cho lịch sử / thống kê / xem lại (xem src/games/sam/history.js):
//        summarize(g, seat) → { title, win, delta, … }, stats(games, pid) → {…}, replay(g, seat) → { events, … }
//   2. Thêm vào GAMES bên dưới.
//   3. Giao diện: public/games/<id>/game.js (xem docs/KIEN_TRUC.md).
const PC = require('../platform/config');
const GAMES = {
  sam: require('./sam'),
  masoi: require('./masoi'),
  cotuong: require('./cotuong'),
  coup: require('./coup'),
};

function has(id) { return typeof id === 'string' && Object.prototype.hasOwnProperty.call(GAMES, id); }
// chỉ nhận đúng tên game đã đăng ký ("constructor", "__proto__"… rơi về game mặc định)
function get(id) { return has(id) ? GAMES[id] : has(PC.DEFAULT_GAME) ? GAMES[PC.DEFAULT_GAME] : GAMES.sam; }
function list() { return Object.values(GAMES).map(g => ({ id: g.id, name: g.name, minPlayers: g.minPlayers, maxPlayers: g.maxPlayers })); }

module.exports = { GAMES, get, has, list };
