// Phòng Cờ tướng (và Cờ úp ở bản 3.13): 2 ghế, pha lobby → play → over, đồng hồ do máy chủ giữ.
// Luật đi quân nằm ở engine.js; phòng lo lượt, đồng hồ, lặp thế, đếm nước không ăn quân, xin hòa / đi lại,
// rời phòng, xử thắng, lưu ván. Trình duyệt không có engine: máy chủ gửi sẵn nước hợp lệ và chữ ký hiệu.
// Máy chơi (bản 3.12): lệnh addBot, chế độ "Chơi với máy" (settings.vsBot), máy tìm nước qua ai-worker.js.
const crypto = require('crypto');
const C = require('./config');
const E = require('./engine');
const AI = require('./ai');
const Brain = require('./ai-worker');
const Lines = require('./lines');
const { notate } = require('./notation');
const { BaseRoom } = require('../../platform/room-base');
const { BOT_LIST } = require('../../platform/bots/personas');

const DEFAULT_SETTINGS = () => ({ baseMs: 600000, incMs: 5000, allowUndo: true, botLevel: 'medium', vsBot: false, botChat: true, private: false });
const LEVELS = ['easy', 'medium', 'hard'];
const LEVEL_TEXT = { easy: 'Dễ', medium: 'Vừa', hard: 'Khó' };
// variant 'up' (Cờ úp): không có xin đi lại (lật quân rồi không rút lại được thông tin)
function normalizeSettings(s, base, variant) {
  const d = Object.assign(DEFAULT_SETTINGS(), base || {});
  if (variant === 'up') { s = Object.assign({}, s, { allowUndo: false }); d.allowUndo = false; }
  s = s || {};
  const pick = (v, list, dv) => (list.includes(+v) ? +v : dv);
  const bool = (v, dv) => (v !== undefined ? !!v : !!dv);
  return {
    baseMs: pick(s.baseMs, C.BASE_MS, d.baseMs),
    incMs: pick(s.incMs, C.INC_MS, d.incMs),
    allowUndo: bool(s.allowUndo, d.allowUndo),
    botLevel: LEVELS.includes(s.botLevel) ? s.botLevel : d.botLevel,
    vsBot: bool(s.vsBot, d.vsBot),
    botChat: bool(s.botChat, d.botChat),
    private: bool(s.private, d.private),
  };
}

const REASON_TEXT = {
  mate: 'chiếu bí', stalemate: 'hết nước đi', time: 'hết giờ', resign: 'đầu hàng', leave: 'rời phòng', abandon: 'vắng quá lâu',
  perpetual: 'chiếu dai', repeat: 'lặp thế cờ', nocapture: '60 nước không ăn quân', material: 'hai bên hết quân tấn công', agree: 'hai bên đồng ý hòa',
};
const PIECE_NAME = { K: 'Tướng', A: 'Sĩ', B: 'Tượng', N: 'Mã', R: 'Xe', C: 'Pháo', P: 'Tốt' };

// thế cờ lưu trong g (JSON) ↔ thế cờ của engine
const toEngine = p => { const e = { board: p.board.slice(), turn: p.turn, down: new Set(p.down || []) }; if (p.coup) e.coup = true; return e; };
const fromEngine = p => { const j = { board: p.board.slice(), turn: p.turn, down: [...p.down] }; if (p.coup) j.coup = true; return j; };
// Cờ úp: quân bị ăn lúc đang úp lưu là "?" + quân thật, chỉ bên ăn được thấy quân thật
const capReal = q => (q[0] === '?' ? q[1] : q);
// giá trị trung bình dùng cho quân úp (khớp bảng giá trị của ai.js)
const AVG_VAL = { A: 200, B: 200, N: 400, R: 900, C: 450, P: 100 };
const POOL = { A: 2, B: 2, N: 2, R: 2, C: 2, P: 5 };

// Cờ úp: xáo 15 quân mỗi bên (crypto.randomInt) vào 15 ô xuất phát của bên đó. Trả { ô: quân thật }.
function shuffleHidden(pos) {
  const hidden = {};
  for (const side of ['r', 'b']) {
    const squares = [...pos.down].filter(sq => E.sideOf(pos.board[sq]) === side).sort((a, b) => a - b);
    const pieces = squares.map(sq => pos.board[sq]);
    for (let k = pieces.length - 1; k > 0; k--) { const j = crypto.randomInt(k + 1); [pieces[k], pieces[j]] = [pieces[j], pieces[k]]; }
    squares.forEach((sq, k) => { hidden[sq] = pieces[k]; });
  }
  return hidden;
}

function makeRoom(gameId, variant) {
  class Room extends BaseRoom {
    constructor(code, deps) {
      super(code, deps, gameId);
      this.variant = variant;
      this.settings = normalizeSettings({}, null, variant);
      this.g = null;
      this.lastRed = null;   // ghế cầm Đỏ ván trước (ván sau đổi màu)
      this.clockT = null;
      this.botKey = null;    // lượt máy đang tìm (g.id:g.seq), để không tìm hai lần một lượt
      this.botSaidAt = -Infinity;
    }
    get maxPlayers() { return C.MAX_PLAYERS; }

    /* ---------- tiện ích ---------- */
    sideOfSeat(k) { return k === this.g.red ? 'r' : 'b'; }
    seatOfSide(s) { return s === 'r' ? this.g.red : 1 - this.g.red; }
    toMove() { return this.seatOfSide(this.g.pos.turn); }
    pos() { return toEngine(this.g.pos); }
    away(k) {
      const p = this.players[k];
      if (!p || p.bot || this.online(p)) return 0;
      const t = this.offlineSince.get(p.pid);
      return t === undefined ? 0 : Math.max(0, this.now() - t);
    }
    emit(type, data) {
      const g = this.g;
      const ev = Object.assign({ seq: ++g.seq, type, at: this.now() }, data);
      this.pending.events.push(ev);
      this.outbox.push(ev);
      return ev;
    }

    /* ---------- máy chơi ---------- */
    botSeat() { return this.players.findIndex(p => p.bot); }
    addBot(level) {
      if (LEVELS.includes(level)) this.settings.botLevel = level;
      const used = this.players.map(p => p.name);
      const free = BOT_LIST.filter(x => !used.includes(x[0]));
      const [nm, av, gender] = free[crypto.randomInt(free.length)];
      this.addBotPlayer(nm, av, gender);
      this.log = `${nm} (máy ${LEVEL_TEXT[this.settings.botLevel]}) vào phòng`;
    }
    // máy nói một câu (tắt được bằng botChat), tối đa một câu mỗi BOT_CHAT_GAP_MS
    botSay(kind, vars, delay = 900) {
      const k = this.botSeat();
      if (k < 0 || !this.settings.botChat) return;
      if (this.now() - this.botSaidAt < C.BOT_CHAT_GAP_MS) return;
      const p = this.players[k];
      const text = Lines.line(p.name, kind, vars);
      if (!text) return;
      this.botSaidAt = this.now();
      this.later(delay, () => {
        if (this.players[k] !== p) return;
        this.addChat({ kind: 'player', bot: true, name: p.name, av: p.av, seat: k, text, ch: 'all' });
        this.publish();
      });
    }
    // Tới lượt máy thì gửi thế cờ cho ai-worker; có kết quả thì đi (nếu ván vẫn ở đúng lượt đó).
    botCheck() {
      const g = this.g;
      if (this.closed || this.phase !== 'play' || !g || g.clock.frozen) return;
      const k = this.toMove(), p = this.players[k];
      if (!p || !p.bot) return;
      const key = g.id + ':' + g.seq;
      if (this.botKey === key) return;
      this.botKey = key;
      const cl = this.clockLeft();
      const left = cl.first && cl.first.seat === k ? cl.first.left : cl.left[k];
      const level = left < C.BOT_LOW_MS ? 'easy' : this.settings.botLevel;
      const seen = {};
      for (const x of g.reps) seen[x.h] = (seen[x.h] || 0) + 1;
      const timeMs = Math.max(300, Math.min(C.AI_MAX_MS, left - 3000));
      const t0 = this.now(), pos = this.pos();
      const downVal = g.hidden ? this.downValues(k) : null;
      const fallback = () => AI.search(pos, Object.assign({}, C.AI_LEVELS.easy, { seen, timeMs: 1000, downVal }));
      Brain.think(pos, level, { seen, timeMs, downVal })
        .catch(e => { this.deps.log && this.deps.log('ai error', this.code, e && e.message); return fallback(); })
        .then(res => {
          if (this.closed) return;
          this.later(C.BOT_MIN_MS - (this.now() - t0), () => this.botPlay(key, k, res));
        });
    }
    botPlay(key, k, res) {
      const g = this.g;
      if (this.botKey !== key || this.phase !== 'play' || !g || g.id + ':' + g.seq !== key) return;
      this.botKey = null;
      if (!res || !E.isLegal(this.pos(), res)) res = E.legalMoves(this.pos())[0];   // không bao giờ xảy ra: phòng hờ
      if (!res) return;
      const before = this.g.caps.r.length + this.g.caps.b.length;
      const r = this.move(k, res.from, res.to);
      if (!r.err && this.phase === 'play') {
        const caps = this.g.caps.r.concat(this.g.caps.b);
        const cap = caps.length > before ? capReal(this.g.caps[this.sideOfSeat(k) === 'r' ? 'b' : 'r'].slice(-1)[0]) : null;
        if (cap && E.typeOf(cap) === 'R') this.botSay('capR');
        else if (E.inCheck(this.pos(), this.g.pos.turn)) this.botSay('check');
      }
      this.commit();
    }
    // Máy trả lời lời xin của người: đi lại thì luôn đồng ý; hòa thì đồng ý khi tự thấy kém hơn 2 Tốt và ván đã qua 40 lượt.
    botAnswer(kind) {
      const g = this.g, k = this.botSeat();
      if (k < 0 || !g.offer || g.offer.by === k) return;
      let ok = true;
      if (kind === 'draw') {
        ok = g.moves.length > C.BOT_DRAW_PLY && AI.evaluate(this.pos(), this.sideOfSeat(k), g.hidden ? this.downValues(k) : null) < C.BOT_DRAW_EVAL;
      }
      this.offer(k, kind, ok ? 'accept' : 'decline');
    }
    onChat(e) {
      const k = this.botSeat();
      if (k < 0 || e.seat === k || e.kind === 'sys') return;
      const name = this.players[k].name;
      if (Lines.calls(name, e.text) || Math.random() < 0.3) this.botSay('reply', { speaker: e.name }, 1500);
    }
    commit() {
      super.commit();
      this.botCheck();
    }
    // "Chơi với máy": người đầu tiên vào phòng thì thêm máy và bắt đầu ván ngay. Máy chủ gán cài đặt trước khi gọi addHuman.
    addHuman(token, name, av, opt) {
      const p = super.addHuman(token, name, av, opt);
      if (this.settings.vsBot && this.players.length === 1 && this.phase === 'lobby') {
        this.settings.private = true;
        this.addBot(this.settings.botLevel);
        this.startGame();
      }
      return p;
    }

    /* ---------- bắt đầu ván ---------- */
    startGame() {
      this.gameNo++;
      const red = this.lastRed === null ? crypto.randomInt(2) : 1 - this.lastRed;   // ván đầu bốc ngẫu nhiên, sau đó đổi màu
      this.lastRed = red;
      const start = this.variant === 'up' ? E.startCoup() : E.start();
      const ms = this.settings.baseMs;
      this.g = {
        id: crypto.randomBytes(6).toString('hex'), no: this.gameNo, variant: this.variant, red,
        startedAt: this.now(), start: fromEngine(start), pos: fromEngine(start), hidden: this.variant === 'up' ? shuffleHidden(start) : null,
        moves: [], caps: { r: [], b: [] }, last: null,
        clock: { ms: [ms, ms], turnAt: this.now(), frozen: false, frozenUntil: null },
        reps: [{ h: E.hash(start), side: null, check: false }], quiet: 0,
        offer: null, drawLeft: [C.OFFERS, C.OFFERS], undoLeft: [C.OFFERS, C.OFFERS], seq: 0, result: null,
      };
      this.phase = 'play';
      this.pending.gameStart = {
        game: this.game, id: this.g.id, room: this.code, no: this.g.no, startedAt: this.g.startedAt,
        players: this.players.map(p => ({ pid: p.pid, name: p.name, av: p.av, bot: !!p.bot, gender: p.gender || 'nam' })),
        settings: Object.assign({}, this.settings, { variant: this.variant }),
      };
      this.emit('start', { red });
      this.log = `Ván ${this.g.no}: ${this.players[red].name} cầm Đỏ đi trước`;
      this.schedule();
      this.botSay('start');
    }

    /* ---------- đồng hồ ---------- */
    // Nước đầu của mỗi bên không trừ giờ nhưng phải đi trong FIRST_MOVE_MS; từ nước thứ 3 trừ quỹ giờ của bên tới lượt.
    deadline() {
      const g = this.g, c = g.clock;
      if (this.phase !== 'play' || c.frozen || c.turnAt === null) return null;
      return g.moves.length < 2 ? c.turnAt + C.FIRST_MOVE_MS : c.turnAt + c.ms[this.toMove()];
    }
    schedule() {
      this.cancel(this.clockT);
      this.clockT = null;
      const dl = this.deadline();
      if (dl === null) return;
      const ply = this.g.moves.length, id = this.g.id;
      this.clockT = this.later(dl - this.now(), () => {
        // hàm hẹn giờ không đi qua đường xử lý lệnh của máy chủ: tự commit
        if (this.phase !== 'play' || this.g.id !== id || this.g.moves.length !== ply) return;
        this.flag(this.toMove());
        this.commit();
      });
    }
    flag(k) {
      const opp = 1 - k;
      // bên còn giờ không còn quân tấn công thì không thắng được: hòa
      const win = E.hasAttackers(this.pos(), this.sideOfSeat(opp)) ? opp : -1;
      this.finish(win, 'time');
    }
    clockLeft() {
      const g = this.g, c = g.clock, left = c.ms.slice();
      const k = this.phase === 'play' ? this.toMove() : -1;
      const running = this.phase === 'play' && !c.frozen && c.turnAt !== null && g.moves.length >= 2 ? k : -1;
      if (running >= 0) left[running] = Math.max(0, left[running] - (this.now() - c.turnAt));
      const out = { left, running };
      if (this.phase === 'play' && g.moves.length < 2 && !c.frozen && c.turnAt !== null) {
        out.first = { seat: k, left: Math.max(0, c.turnAt + C.FIRST_MOVE_MS - this.now()) };
      }
      if (c.frozen) out.frozen = true;
      return out;
    }

    /* ---------- đi quân ---------- */
    move(i, from, to) {
      const g = this.g;
      if (this.phase !== 'play') return { err: 'Ván chưa bắt đầu' };
      if (this.toMove() !== i) return { err: 'Chưa tới lượt bạn' };
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= 90 || to < 0 || to >= 90) return { err: 'Nước đi không hợp lệ' };
      const pos = this.pos();
      if (!E.isLegal(pos, { from, to })) return { err: 'Nước đi không hợp lệ' };
      const c = g.clock, now = this.now();
      if (g.moves.length >= 2 && !c.frozen && c.turnAt !== null) {
        const used = now - c.turnAt;
        if (used >= c.ms[i]) { this.flag(i); return {}; }
        c.ms[i] = c.ms[i] - used + this.settings.incMs;
      }
      // Cờ úp: quân úp đi thì lật ra quân thật (phòng giữ g.hidden, engine không biết); ăn quân úp thì lấy quân thật
      const rev = pos.down.has(from) ? g.hidden[from] : null;
      const capDown = pos.down.has(to);
      const capTrue = capDown ? g.hidden[to] : pos.board[to] || null;
      if (g.hidden) { delete g.hidden[from]; delete g.hidden[to]; }
      const text = notate(pos, { from, to }, rev);
      const piece = rev || pos.board[from];
      const r = E.makeMove(pos, { from, to }, rev);
      g.pos = fromEngine(r.pos);
      g.moves.push([from, to, text]);
      g.last = { from, to };
      const mover = this.sideOfSeat(i);
      if (capTrue || rev) {
        // ăn quân hoặc lật quân: đếm lại 120 lượt, xoá danh sách lặp thế
        if (capTrue) g.caps[E.sideOf(capTrue)].push(capDown ? '?' + capTrue : capTrue);
        g.quiet = 0;
        g.reps = [{ h: E.hash(r.pos), side: null, check: false }];
      } else {
        g.quiet++;
        g.reps.push({ h: E.hash(r.pos), side: mover, check: r.check });
      }
      if (g.offer && (g.offer.kind === 'undo' || g.offer.by === i)) g.offer = null;
      c.turnAt = c.frozen ? null : now;
      this.emit('move', { from, to, piece, rev: rev || null, cap: capTrue, capDown, text, check: r.check, ms: c.ms.slice() });
      this.log = `${this.players[i].name}: ${text}${r.check ? ' · chiếu!' : ''}`;
      if (this.afterMove(r)) return {};
      this.schedule();
      return {};
    }
    // xét hết ván sau mỗi nước; trả true nếu ván đã kết thúc
    afterMove(r) {
      const g = this.g, pos = r.pos;
      const k = this.toMove();
      if (!E.legalMoves(pos).length) { this.finish(1 - k, r.check ? 'mate' : 'stalemate'); return true; }
      const rep = this.repetition();
      if (rep) { this.finish(rep.winner, rep.reason); return true; }
      if (g.quiet >= C.QUIET_PLIES) { this.finish(-1, 'nocapture'); return true; }
      if (!E.hasAttackers(pos, 'r') && !E.hasAttackers(pos, 'b')) { this.finish(-1, 'material'); return true; }
      return false;
    }
    // Thế cờ (bàn + bên tới lượt) xuất hiện lần thứ 3: xét các nước giữa lần thứ 2 và thứ 3. Một bên nước nào cũng chiếu,
    // bên kia có nước không chiếu thì bên chiếu thua; còn lại hòa. Lần thứ 2 thì cảnh báo cả hai.
    repetition() {
      const reps = this.g.reps, h = reps[reps.length - 1].h;
      const at = [];
      reps.forEach((x, k) => { if (x.h === h) at.push(k); });
      if (at.length === 2) { this.outbox.push({ type: 'warn' }); return null; }
      if (at.length < 3) return null;
      const span = reps.slice(at[at.length - 2] + 1, at[at.length - 1] + 1);
      const allCheck = s => span.filter(x => x.side === s).every(x => x.check);
      const r = allCheck('r'), b = allCheck('b');
      if (r && !b) return { winner: this.seatOfSide('b'), reason: 'perpetual' };
      if (b && !r) return { winner: this.seatOfSide('r'), reason: 'perpetual' };
      return { winner: -1, reason: 'repeat' };
    }

    // Dựng lại thế cờ, quân bị ăn, lặp thế, đếm nước từ danh sách nước (dùng khi đi lại).
    rebuild() {
      const g = this.g;
      let pos = toEngine(g.start);
      const caps = { r: [], b: [] };
      let reps = [{ h: E.hash(pos), side: null, check: false }], quiet = 0;
      for (const [from, to] of g.moves) {
        const side = pos.turn;
        const r = E.makeMove(pos, { from, to });
        pos = r.pos;
        if (r.captured) { caps[E.sideOf(r.captured)].push(r.captured); quiet = 0; reps = [{ h: E.hash(pos), side: null, check: false }]; }
        else { quiet++; reps.push({ h: E.hash(pos), side, check: r.check }); }
      }
      const last = g.moves[g.moves.length - 1];
      Object.assign(g, { pos: fromEngine(pos), caps, reps, quiet, last: last ? { from: last[0], to: last[1] } : null });
    }

    /* ---------- kết thúc ---------- */
    finish(winner, reason) {
      const g = this.g;
      if (!g || this.phase !== 'play') return;
      this.cancel(this.clockT); this.clockT = null;
      const c = g.clock;
      if (c.turnAt !== null && !c.frozen && g.moves.length >= 2) {
        const k = this.toMove();
        c.ms[k] = Math.max(0, c.ms[k] - (this.now() - c.turnAt));
      }
      c.turnAt = null;
      g.offer = null;
      const bot = this.players.find(p => p.bot);
      g.result = {
        winner, reason, red: g.red, variant: g.variant, plies: g.moves.length,
        vsBot: !!bot, botLevel: bot ? this.settings.botLevel : null,
        void: g.moves.length < 2,   // một bên chưa đi nước nào: không tính vào thống kê
      };
      this.phase = 'over';
      this.emit('end', { result: g.result });
      this.pending.gameEnd = { id: g.id, endedAt: this.now(), result: g.result, deltas: null };
      const why = REASON_TEXT[reason] || reason;
      this.log = winner >= 0 ? `${this.players[winner] ? this.players[winner].name : '?'} thắng (${why})` : `Hòa (${why})`;
      if (g.result.void) this.log += ' · ván không tính';
      this.sysChat('🏁 ' + this.log);
      this.botKey = null;
      const k = this.botSeat();
      if (k >= 0 && winner >= 0 && reason !== 'leave') this.botSay(winner === k ? 'win' : 'lose', {}, 1500);
    }

    /* ---------- xin hòa / đi lại ---------- */
    offer(i, kind, op) {
      const g = this.g;
      if (this.phase !== 'play') return { err: 'Ván chưa bắt đầu' };
      const opp = 1 - i, cur = g.offer;
      if (op === 'offer' || op === 'ask') {
        if (cur) return { err: cur.by === i ? 'Đang chờ đối thủ trả lời' : 'Đối thủ đang có lời xin, trả lời trước đã' };
        if (kind === 'draw') {
          if (!g.drawLeft[i]) return { err: 'Hết lượt xin hòa ván này' };
          g.drawLeft[i]--;
        } else {
          if (!this.settings.allowUndo || this.variant !== 'standard') return { err: 'Phòng này không cho xin đi lại' };
          if (!g.undoLeft[i]) return { err: 'Hết lượt xin đi lại ván này' };
          if (!this.undoCount(i)) return { err: 'Bạn chưa đi nước nào' };
          g.undoLeft[i]--;
        }
        g.offer = { kind, by: i, ply: g.moves.length };
        this.outbox.push({ type: 'offer', kind, by: i });
        this.log = `${this.players[i].name} xin ${kind === 'draw' ? 'hòa' : 'đi lại'}`;
        if (this.players[opp].bot) this.botAnswer(kind);   // máy trả lời ngay
        return {};
      }
      if (!cur || cur.kind !== kind) return { err: 'Không có lời xin nào' };
      if (op === 'cancel') {
        if (cur.by !== i) return { err: 'Không phải lời xin của bạn' };
        g.offer = null; return {};
      }
      if (cur.by !== opp) return { err: 'Không trả lời lời xin của chính mình được' };
      g.offer = null;
      if (op === 'decline') { this.log = `${this.players[i].name} không đồng ý`; return {}; }
      if (op !== 'accept') return { err: 'Thao tác không hợp lệ' };
      if (kind === 'draw') { this.finish(-1, 'agree'); return {}; }
      this.undo(opp);
      return {};
    }
    // số nước phải rút để tới lượt người xin: nước cuối là của họ thì 1, đối thủ đã đáp lại thì 2
    undoCount(k) {
      const n = this.g.moves.length;
      if (!n) return 0;
      const lastMover = this.toMove() === k ? 1 - k : k;
      if (lastMover === k) return 1;
      return n >= 2 ? 2 : 0;
    }
    undo(k) {
      const g = this.g, n = this.undoCount(k);
      if (!n) return;
      g.moves.splice(-n, n);
      this.rebuild();
      g.clock.turnAt = g.clock.frozen ? null : this.now();   // không trả lại thời gian
      this.emit('undo', { n });
      this.log = `${this.players[k].name} được đi lại`;
      this.schedule();
    }

    /* ---------- lệnh ---------- */
    _handle(i, msg) {
      const a = msg.a, me = this.players[i];
      const isHost = me.pid === this.hostPid;
      const idle = this.phase === 'lobby' || this.phase === 'over';
      switch (a) {
        case 'chat': return this.userChat(me.pid, 'player', me.name, me.av, i, msg.text);
        case 'addBot': {
          if (!isHost || !idle) return { err: 'Không thêm máy được lúc này' };
          if (this.players.length >= C.MAX_PLAYERS) return { err: 'Phòng đã đủ 2 người' };
          if (msg.level !== undefined && !LEVELS.includes(msg.level)) return { err: 'Mức máy không hợp lệ' };
          this.addBot(msg.level);
          return {};
        }
        case 'settings': {
          if (!isHost) return { err: 'Chỉ chủ phòng mới đổi được' };
          if (!idle) {
            if (msg.settings && msg.settings.private !== undefined) this.settings.private = !!msg.settings.private;
            if (msg.settings && msg.settings.botChat !== undefined) this.settings.botChat = !!msg.settings.botChat;
            return {};
          }
          this.settings = normalizeSettings(msg.settings, this.settings, this.variant);
          return {};
        }
        case 'start': {
          if (!isHost) return { err: 'Chỉ chủ phòng mới bắt đầu được' };
          if (!idle) return { err: 'Ván đang chơi' };
          if (this.players.length < C.MIN_PLAYERS) return { err: 'Cần đủ 2 người' };
          this.startGame();
          return {};
        }
        case 'lobby': { if (isHost && this.phase === 'over') { this.phase = 'lobby'; this.g = null; } return {}; }
        case 'move': return this.move(i, msg.from, msg.to);
        case 'resign': {
          if (this.phase !== 'play') return { err: 'Ván chưa bắt đầu' };
          this.finish(1 - i, 'resign');
          return {};
        }
        case 'draw': return this.offer(i, 'draw', msg.op);
        case 'undo': return this.offer(i, 'undo', msg.op);
        case 'claim': {
          if (this.phase !== 'play') return { err: 'Ván chưa bắt đầu' };
          if (this.away(1 - i) < C.CLAIM_MS) return { err: 'Đối thủ chưa vắng đủ 60 giây' };
          this.finish(i, 'abandon');
          return {};
        }
        default: return { err: 'Thao tác không hợp lệ' };
      }
    }

    // rời phòng giữa ván là đầu hàng rồi mới rời ghế (không cho máy đi thay)
    removePlayer(i, reason) {
      if (this.phase === 'play') this.finish(1 - i, 'leave');
      super.removePlayer(i, reason);
    }
    onRoster() { if (this.phase === 'over') { this.phase = 'lobby'; this.g = null; } }

    // sau khởi động lại: đồng hồ đứng tới khi mọi người chơi thật đã vào lại hoặc hết RESUME_MS
    tick() {
      let changed = super.tick();
      const g = this.g;
      if (this.phase === 'play' && g.clock.frozen) {
        const all = this.players.every(p => p.bot || this.online(p));
        if (all || this.now() >= g.clock.frozenUntil) {
          g.clock.frozen = false; g.clock.frozenUntil = null; g.clock.turnAt = this.now();
          this.log = 'Đồng hồ chạy lại';
          this.schedule();
          changed = true;
        }
      }
      return changed;
    }

    /* ---------- lưu & khôi phục ---------- */
    snapshot() {
      const s = this.baseSnapshot();
      const g = this.g ? JSON.parse(JSON.stringify(this.g)) : null;
      if (g && this.phase === 'play' && !g.clock.frozen && g.clock.turnAt !== null && g.moves.length >= 2) {
        // lưu thời gian còn lại tại lúc ghi, để khôi phục đúng
        const k = this.toMove();
        g.clock.ms[k] = Math.max(0, g.clock.ms[k] - (this.now() - g.clock.turnAt));
        g.clock.turnAt = this.now();
      }
      s.g = g; s.lastRed = this.lastRed; s.variant = this.variant;
      return s;
    }
    static restore(s, deps) {
      const r = new Room(s.code, deps);
      r.baseRestore(s);
      r.settings = normalizeSettings(s.settings, null, variant);
      r.g = s.g || null;
      r.lastRed = s.lastRed === undefined ? null : s.lastRed;
      if (r.g && r.phase === 'play') {
        r.g.clock.frozen = true;
        r.g.clock.frozenUntil = r.now() + C.RESUME_MS;
        r.g.clock.turnAt = null;
        r.log = 'Máy chủ vừa khởi động lại. Đồng hồ đứng chờ mọi người vào lại';
      } else if (r.phase === 'play') r.phase = 'lobby';
      return r;
    }

    /* ---------- dữ liệu gửi trình duyệt ---------- */
    boardString(i, role) {
      const g = this.g;
      const over = this.phase === 'over' && g.result;   // hết ván mở toàn bộ
      return g.pos.board.map((p, sq) => {
        if (!p) return '.';
        if (g.pos.down.includes(sq)) return over && g.hidden ? g.hidden[sq] : E.sideOf(p) === 'r' ? 'X' : 'x';
        return p;
      }).join('');
    }
    // khay quân bị ăn của bên side, theo người xem i: quân úp bị ăn hiện "?" (X / x), trừ với bên đã ăn và khi hết ván
    capsFor(i, side) {
      const g = this.g, over = this.phase === 'over' && g.result;
      const eater = this.seatOfSide(side === 'r' ? 'b' : 'r');
      return g.caps[side].map(q => (q[0] !== '?' || over || i === eater ? capReal(q) : side === 'r' ? 'X' : 'x')).join('');
    }
    // Sự kiện gửi đi cũng phải che quân úp bị ăn (BaseRoom gửi mọi sự kiện cho cả phòng).
    // broadcast() gọi eventsFor(-1) cho người xem mà không truyền role: i < 0 là người xem.
    eventsFor(i, role) {
      const evs = super.eventsFor(i, role);
      if (role === 'spec') i = -1;
      return evs.map(e => {
        if (e.type !== 'move' || !e.capDown) return e;
        const eater = this.g && this.g.id ? this.seatOfSide(E.sideOf(e.cap) === 'r' ? 'b' : 'r') : -2;
        if (i >= 0 && i === eater) return e;
        return Object.assign({}, e, { cap: E.sideOf(e.cap) === 'r' ? 'X' : 'x' });
      });
    }
    // Giá trị quân úp cho máy ngồi ghế k: trung bình các quân chưa lộ của mỗi bên, chỉ theo những gì ghế đó biết
    // (quân đã lật, quân ngửa bị ăn, quân úp mà chính ghế đó ăn). Không bao giờ đọc g.hidden.
    downValues(k) {
      const g = this.g, out = {};
      for (const side of ['r', 'b']) {
        const pool = Object.assign({}, POOL);
        const take = t => { if (pool[t] > 0) pool[t]--; };
        g.pos.board.forEach((p, sq) => { if (p && E.sideOf(p) === side && !g.pos.down.includes(sq) && E.typeOf(p) !== 'K') take(E.typeOf(p)); });
        const eater = this.seatOfSide(side === 'r' ? 'b' : 'r');
        for (const q of g.caps[side]) if (q[0] !== '?' || k === eater) take(E.typeOf(capReal(q)));
        let n = 0, sum = 0;
        for (const t of Object.keys(pool)) { n += pool[t]; sum += pool[t] * AVG_VAL[t]; }
        out[side] = n ? Math.round(sum / n) : 300;
      }
      return out;
    }
    view(i, role = 'player') {
      const spec = role === 'spec';
      if (spec) i = -1;
      const v = this.baseView(i, role);
      const g = this.g;
      v.variant = this.variant;
      v.settings = Object.assign({}, this.settings);
      v.players = this.players.map((p, k) => ({
        name: p.name, av: p.av, gender: p.gender, bot: p.bot, member: !!p.member, online: this.online(p), afk: this.isAfk(p),
      }));
      v.g = null;
      if (g) {
        const play = this.phase === 'play';
        const pos = this.pos();
        const mine = play && i >= 0 && this.toMove() === i;
        v.g = {
          id: g.id, no: g.no, variant: g.variant, red: g.red, turn: g.pos.turn, ply: g.moves.length,
          board: this.boardString(i, role), last: g.last, check: play ? E.inCheck(pos, pos.turn) : false,
          clock: this.clockLeft(),
          legal: mine ? E.legalMoves(pos).map(m => [m.from, m.to]) : [],
          moves: g.moves.map(m => m.slice()),
          caps: { r: this.capsFor(i, 'r'), b: this.capsFor(i, 'b') },
          down: g.pos.down.slice(),
          offer: g.offer ? { kind: g.offer.kind, by: g.offer.by } : null,
          drawLeft: g.drawLeft.slice(), undoLeft: g.undoLeft.slice(),
          away: this.players.map((_, k) => Math.floor(this.away(k) / 1000)),
          claimMs: C.CLAIM_MS,
          result: g.result,
        };
      }
      return v;
    }
  }
  return Room;
}

module.exports = { makeRoom, shuffleHidden, normalizeSettings, DEFAULT_SETTINGS, REASON_TEXT, PIECE_NAME, LEVEL_TEXT, toEngine, fromEngine };
