// Cấu hình riêng của Cờ tướng / Cờ úp (kế thừa cấu hình chung). Đổi được bằng biến môi trường cùng tên.
const P = require('../../platform/config');
const { num } = P;

module.exports = Object.assign({}, P, {
  MIN_PLAYERS: 2,
  MAX_PLAYERS: 2,
  BASE_MS: [5, 10, 15, 30].map(m => m * 60000),   // quỹ thời gian mỗi bên
  INC_MS: [0, 3000, 5000, 10000],                  // cộng thêm sau mỗi nước
  CLAIM_MS: num('CT_CLAIM_MS', 60000),             // đối thủ vắng liên tục bao lâu thì được "Xử thắng"
  FIRST_MOVE_MS: num('CT_FIRST_MOVE_MS', 60000),   // nước đầu không trừ giờ nhưng phải đi trong thời gian này
  RESUME_MS: num('CT_RESUME_MS', 60000),           // sau khởi động lại: đồng hồ đứng chờ mọi người vào lại tối đa bấy lâu
  QUIET_PLIES: 120,                                // 60 nước mỗi bên không ăn quân thì hòa
  OFFERS: 3,                                       // số lần xin hòa / xin đi lại mỗi bên mỗi ván
});
