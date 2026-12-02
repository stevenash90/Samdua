// Câu thoại của máy trong phòng cờ. Một bộ câu chung cho cờ, trộn với các nhóm start / win / lose / reply sẵn có
// của nhân vật (src/platform/bots/personas.js). Chưa có câu cờ riêng cho từng nhân vật.
// Câu của nhân vật viết cho Sâm (nói về bài, chặt, báo Sâm…) thì bỏ qua để không lạc đề trên bàn cờ.
const { PERSONAS, mentions } = require('../../platform/bots/personas');

const COMMON = {
  start: ['Bày quân xong rồi, mời đi 😎', 'Ván này nhẹ tay với tôi nhé.', 'Cờ tướng là phải chậm mà chắc.', 'Pháo đầu hay Mã đầu đây ta?'],
  check: ['Chiếu tướng! 😏', 'Chiếu nhé, Tướng chạy đi đâu?', 'Tướng ơi coi chừng!', 'Chiếu! Đỡ được không đó?'],
  capR: ['Xe về tay rồi nhé 🚗', 'Mất Xe là mất nửa bàn cờ đó.', 'Cảm ơn con Xe nha 😁', 'Ăn Xe ngon lành!'],
  win: ['Thắng rồi! Ván sau gỡ nhé 😎', 'GG, ván cờ hay!', 'Cờ cao một bậc thôi 😏', 'Thế là xong, chơi lại không?'],
  lose: ['Thua rồi, công nhận cao tay 👏', 'GG, ván sau tôi phục thù!', 'Sơ hở một nước là đi cả bàn 😭', 'Chịu, ván này bạn hay hơn.'],
  reply: ['Tập trung đánh cờ đi nào 😄', 'Nói ít thôi, nghĩ nước kìa!', 'Ừ ừ, tới lượt ai đó?', 'Đang tính nước, đợi chút 🤔'],
};
// nhóm câu của nhân vật được dùng lại
const PERSONA_KINDS = { start: 'start', win: 'win', lose: 'lose', reply: 'reply' };
// câu nhắc tới bài lá / Ma Sói, hoặc còn biến chưa có giá trị: không hợp với bàn cờ
const OFF_TOPIC = /bài|chia|chặt|sâm|đôi thông|tứ quý|cóng|lá|sói|dân làng|vote|\{/iu;

const pickR = (a, rng) => a[Math.floor((rng || Math.random)() * a.length)];

// Câu cho máy tên `name` khi có chuyện `kind` (start, check, capR, win, lose, reply). vars thay {speaker}…
function line(name, kind, vars = {}, rng) {
  const persona = PERSONAS[name];
  let pool = COMMON[kind] || [];
  const pk = PERSONA_KINDS[kind];
  if (persona && pk && Array.isArray(persona[pk]) && (rng || Math.random)() < 0.5) {
    const own = persona[pk]
      .map(s => s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m)))
      .filter(s => !OFF_TOPIC.test(s));
    if (own.length) pool = own;
  }
  return pool.length ? pickR(pool, rng) : null;
}

// người chơi nhắc tên máy trong chat
function calls(name, text) {
  const persona = PERSONAS[name];
  return persona ? mentions(persona, text) : false;
}

module.exports = { line, calls, COMMON };
