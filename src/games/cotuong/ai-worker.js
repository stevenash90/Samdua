// Chạy máy chơi (ai.js) trong một worker_threads dùng chung cho cả máy chủ, để lượt tìm không làm khựng các phòng khác.
// Worker khởi động khi có lượt tìm đầu tiên, gọi unref() để không giữ tiến trình. Mỗi lúc chỉ một lượt tìm:
// các yêu cầu xếp hàng và xử lý lần lượt (worker không cho thêm CPU, chỉ giữ cho vòng lặp chính rảnh).
// Mỗi lượt có trần thời gian (AI_MAX_MS): quá thì ai.js trả nước tốt nhất đã tìm được.
//
// CT_AI_SYNC=1 (dùng cho test): gọi search trực tiếp trong tiến trình chính, không qua worker.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const AI = require('./ai');

/* ---------------- phía worker ---------------- */
if (!isMainThread && workerData && workerData.ctAi) {
  parentPort.on('message', job => {
    let res = null, err = null;
    const t0 = Date.now();
    try { res = AI.search(job.pos, job.opts); } catch (e) { err = String(e && e.message || e); }
    parentPort.postMessage({ id: job.id, res, err, ms: Date.now() - t0 });
  });
}

/* ---------------- phía máy chủ ---------------- */
const C = require('./config');
let worker = null, busy = null, seq = 0;
const queue = [];
const stat = {};   // theo mức: { n, ms } để /health tính thời gian tìm trung bình

function record(level, ms) {
  const s = stat[level] || (stat[level] = { n: 0, ms: 0, max: 0 });
  s.n++; s.ms += ms; s.max = Math.max(s.max, ms);
}
function spawn() {
  worker = new Worker(__filename, { workerData: { ctAi: true } });
  worker.unref();
  worker.on('message', msg => {
    const job = busy;
    if (!job || job.id !== msg.id) return;
    busy = null;
    clearTimeout(job.guard);
    record(job.level, msg.ms);
    if (msg.err) job.reject(new Error(msg.err)); else job.resolve(msg.res);
    pump();
  });
  const fail = e => {
    worker = null;
    const job = busy;
    busy = null;
    if (job) { clearTimeout(job.guard); job.reject(e instanceof Error ? e : new Error('worker dừng')); }
    pump();
  };
  worker.on('error', fail);
  worker.on('exit', code => { if (worker) fail(new Error('worker thoát ' + code)); });
}
function pump() {
  if (busy || !queue.length) return;
  busy = queue.shift();
  if (!worker) spawn();
  // worker không trả lời quá lâu (treo, quá tải): bỏ worker, báo lỗi để phòng tự xử lý
  busy.guard = setTimeout(() => {
    const w = worker;
    worker = null;
    if (w) w.terminate().catch(() => {});
    const job = busy;
    busy = null;
    if (job) job.reject(new Error('worker quá giờ'));
    pump();
  }, busy.opts.timeMs + 5000);
  if (busy.guard.unref) busy.guard.unref();
  const pos = busy.pos;
  worker.postMessage({ id: busy.id, pos: { board: pos.board, turn: pos.turn, down: [...(pos.down || [])], coup: !!pos.coup }, opts: busy.opts });
}

// Tìm nước cho máy. pos: thế cờ của engine; level: 'easy' | 'medium' | 'hard'; extra: { seen, timeMs }.
// Trả Promise<{ from, to, … } | null>.
function think(pos, level, extra = {}) {
  const L = C.AI_LEVELS[level] || C.AI_LEVELS.medium;
  const opts = Object.assign({}, L, { seen: extra.seen || {}, downVal: extra.downVal || null, timeMs: Math.min(C.AI_MAX_MS, extra.timeMs || C.AI_MAX_MS) });
  if (process.env.CT_AI_SYNC === '1') {
    const t0 = Date.now();
    try {
      const res = AI.search(pos, Object.assign(opts, extra.rng ? { rng: extra.rng } : {}));
      record(level, Date.now() - t0);
      return Promise.resolve(res);
    } catch (e) { return Promise.reject(e); }
  }
  return new Promise((resolve, reject) => {
    queue.push({ id: ++seq, pos, opts, level, resolve, reject });
    pump();
  });
}

// cho /health?key=…: số lượt tìm đang chờ, thời gian tìm trung bình từng mức
function stats() {
  const levels = {};
  for (const k of Object.keys(stat)) levels[k] = { n: stat[k].n, avgMs: Math.round(stat[k].ms / stat[k].n), maxMs: stat[k].max };
  return { pending: queue.length + (busy ? 1 : 0), worker: !!worker, levels };
}

// dừng worker (test)
function shutdown() {
  const w = worker;
  worker = null;
  if (w) return w.terminate();
  return Promise.resolve();
}

module.exports = { think, stats, shutdown };
