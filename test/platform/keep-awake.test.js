// Lịch giữ app thức trên Render (giờ Việt Nam, UTC+7).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { isAwakeWindow, startKeepAwake } = require('../../src/platform/keep-awake');

// Giờ VN → Date. Tháng 12/2026: 4 = Thứ Sáu, 5 = Thứ Bảy, 6 = Chủ Nhật, 7 = Thứ Hai.
const vn = (day, h, m = 0, s = 0) => new Date(Date.UTC(2026, 11, day, h - 7, m, s));
const awake = (day, hm) => { const [h, m] = hm.split(':').map(Number); return isAwakeWindow(vn(day, h, m)); };

test('ngày thường: thức 11:00–13:00 và 19:00–23:00, biên bắt đầu tính thức, biên kết thúc tính ngủ', () => {
  for (const day of [4, 7]) {   // Thứ Sáu, Thứ Hai
    for (const t of ['11:00', '12:59', '19:00', '22:59']) assert.strictEqual(awake(day, t), true, `ngày ${day} ${t}`);
    for (const t of ['00:00', '06:59', '07:00', '10:59', '13:00', '18:59', '23:00', '23:59']) assert.strictEqual(awake(day, t), false, `ngày ${day} ${t}`);
  }
  assert.strictEqual(isAwakeWindow(vn(4, 10, 59, 59)), false);
  assert.strictEqual(isAwakeWindow(vn(4, 12, 59, 59)), true);
});

test('Thứ Bảy, Chủ Nhật: thức liền 07:00–23:00', () => {
  for (const day of [5, 6]) {
    for (const t of ['07:00', '09:30', '13:00', '15:00', '18:59', '22:59']) assert.strictEqual(awake(day, t), true, `ngày ${day} ${t}`);
    for (const t of ['00:00', '06:59', '23:00', '23:59']) assert.strictEqual(awake(day, t), false, `ngày ${day} ${t}`);
  }
});

test('tính theo giờ VN chứ không theo UTC: chuyển ngày quanh cuối tuần', () => {
  // 07:00 T7 giờ VN = 00:00 UTC T7; 06:59 T7 giờ VN = 23:59 UTC Thứ Sáu
  assert.strictEqual(isAwakeWindow(new Date('2026-12-05T00:00:00Z')), true);
  assert.strictEqual(isAwakeWindow(new Date('2026-12-04T23:59:00Z')), false);
  // 07:00 Thứ Hai giờ VN = 00:00 UTC Thứ Hai: đã hết cuối tuần nên ngủ
  assert.strictEqual(isAwakeWindow(new Date('2026-12-07T00:00:00Z')), false);
  // 22:59 CN giờ VN = 15:59 UTC CN: còn thức; 23:00 thì ngủ
  assert.strictEqual(isAwakeWindow(new Date('2026-12-06T15:59:00Z')), true);
  assert.strictEqual(isAwakeWindow(new Date('2026-12-06T16:00:00Z')), false);
  // nhận cả số ms
  assert.strictEqual(isAwakeWindow(Date.UTC(2026, 11, 7, 4, 0)), true);   // 11:00 Thứ Hai
});

test('khớp với cron của workflow đánh thức (đầu mỗi khung)', () => {
  assert.strictEqual(isAwakeWindow(new Date('2026-12-05T00:00:00Z')), true);   // '0 0 * * 6,0' T7
  assert.strictEqual(isAwakeWindow(new Date('2026-12-06T00:00:00Z')), true);   // '0 0 * * 6,0' CN
  for (const d of [4, 5, 6, 7]) {
    assert.strictEqual(isAwakeWindow(new Date(Date.UTC(2026, 11, d, 4))), true);    // '0 4 * * *'
    assert.strictEqual(isAwakeWindow(new Date(Date.UTC(2026, 11, d, 12))), true);   // '0 12 * * *'
  }
});

test('startKeepAwake: không có URL thì không chạy; có URL thì ping /healthz', () => {
  assert.strictEqual(startKeepAwake({ url: '', log: () => {} }), null);
  const t = startKeepAwake({ url: 'https://x.onrender.com/', log: () => {}, fetchFn: async () => ({ ok: true }) });
  assert.ok(t);
  clearInterval(t);
});
