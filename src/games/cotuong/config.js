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
  // Máy chơi: giới hạn theo số nút tìm kiếm (không theo thời gian). Điểm xuất phát, chỉnh sau khi đo trên Render qua /health.
  AI_LEVELS: {
    easy: { nodes: num('CT_AI_EASY_NODES', 2000), random: 0.3 },   // 30% chọn ngẫu nhiên trong nhóm nước tốt nhất
    medium: { nodes: num('CT_AI_MEDIUM_NODES', 20000) },
    hard: { nodes: num('CT_AI_HARD_NODES', 120000) },
  },
  AI_MAX_MS: num('CT_AI_MAX_MS', 5000),            // trần mỗi lượt tìm: quá thì trả nước tốt nhất đã tìm được
  BOT_MIN_MS: num('CT_BOT_MIN_MS', 700),           // máy đi nhanh quá trông như giật: chờ ít nhất bấy lâu
  BOT_LOW_MS: 10000,                               // đồng hồ của máy còn dưới bấy nhiêu thì dùng mức Dễ
  BOT_CHAT_GAP_MS: 20000,                          // máy nói tối đa một câu mỗi 20 giây
  BOT_DRAW_PLY: 40,                                // máy chỉ nhận hòa sau 40 lượt đi…
  BOT_DRAW_EVAL: -200,                             // …và khi tự thấy kém hơn 2 Tốt
});
