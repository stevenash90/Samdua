// Giữ app thức trên Render (gói free ngủ sau 15 phút không có request) nhưng chỉ trong khung giờ có người chơi.
// Lịch thức theo giờ Việt Nam (Asia/Ho_Chi_Minh, UTC+7, không đổi giờ mùa hè):
//   - Hằng ngày: 11:00–13:00 và 19:00–23:00
//   - Thứ Bảy, Chủ Nhật: 07:00–23:00
// Khung tính [giờ bắt đầu, giờ kết thúc): 11:00 là thức, 13:00 là ngủ.
// Trong khung: cứ PING_MS tự gọi GET /healthz trên URL công khai (RENDER_EXTERNAL_URL) để Render thấy có request.
// Ngoài khung: không ping, app tự ngủ. Lúc app đang ngủ thì không tự dậy được, nên
// .github/workflows/keep-awake.yml gọi /healthz vào đầu mỗi khung để đánh thức.
'use strict';

const VN_OFFSET_MS = 7 * 3600 * 1000;
const PING_MS = 10 * 60 * 1000;

const WEEKDAY = [[11, 13], [19, 23]];
const WEEKEND = [[7, 23]];

// Giờ VN của thời điểm `now` (Date hoặc số ms): { day: 0=CN..6=T7, minutes: phút trong ngày }
function vnClock(now) {
  const d = new Date(+now + VN_OFFSET_MS);
  return { day: d.getUTCDay(), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

function isAwakeWindow(now = new Date()) {
  const { day, minutes } = vnClock(now);
  const slots = day === 0 || day === 6 ? WEEKEND : WEEKDAY;
  return slots.some(([a, b]) => minutes >= a * 60 && minutes < b * 60);
}

// Bật vòng tự ping. Không có URL (chạy ở máy, không phải Render) thì không làm gì.
function startKeepAwake({ url = process.env.RENDER_EXTERNAL_URL, log = console.log, fetchFn = globalThis.fetch, every = PING_MS } = {}) {
  if (!url || typeof fetchFn !== 'function') return null;
  const target = url.replace(/\/+$/, '') + '/healthz';
  const tick = async () => {
    if (!isAwakeWindow(new Date())) return;
    try {
      const r = await fetchFn(target, { signal: AbortSignal.timeout(30000) });
      if (!r.ok) log('keep-awake: /healthz trả', r.status);
    } catch (e) { log('keep-awake lỗi', e && e.message); }
  };
  const timer = setInterval(tick, every);
  timer.unref();
  log(`keep-awake: ping ${target} mỗi ${Math.round(every / 60000)} phút trong khung giờ thức`);
  return timer;
}

module.exports = { isAwakeWindow, startKeepAwake, PING_MS };
