/* Cờ tướng và Cờ úp (từ bản 3.13) — giao diện phía trình duyệt. Dùng các hàm nền tảng trong core/app.js (h, $, act, toast, show, S…).
   Trình duyệt không có engine: máy chủ gửi sẵn bàn cờ (chuỗi 90 ký tự), nước hợp lệ cho người tới lượt và chữ ký hiệu.
   Bàn vẽ bằng SVG dựng qua DOM (CSP cấm script nội tuyến). Người chơi luôn thấy quân mình ở dưới; người xem thấy Đỏ ở dưới. */
'use strict';
const CT = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const CELL = 40, PAD = 26, W = PAD * 2 + CELL * 8, HH = PAD * 2 + CELL * 9, R = 17;
  const HAN = { K: '帥', A: '仕', B: '相', R: '俥', C: '炮', N: '傌', P: '兵', k: '將', a: '士', b: '象', r: '車', c: '砲', n: '馬', p: '卒' };
  const VIET = { K: 'Tg', A: 'S', B: 'T', R: 'X', C: 'P', N: 'M', P: 'B' };
  const LEVEL = { easy: 'Dễ', medium: 'Vừa', hard: 'Khó' };
  const NAME = { K: 'Tướng', A: 'Sĩ', B: 'Tượng', R: 'Xe', C: 'Pháo', N: 'Mã', P: 'Tốt' };
  const REASON = {
    mate: 'chiếu bí', stalemate: 'hết nước đi', time: 'hết giờ', resign: 'đầu hàng', leave: 'rời phòng', abandon: 'vắng quá lâu',
    perpetual: 'chiếu dai', repeat: 'lặp thế cờ', nocapture: '60 nước không ăn quân', material: 'hai bên hết quân tấn công', agree: 'hai bên đồng ý hòa',
  };
  const pref = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } };
  const setPref = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  let glyph = pref('ct_glyph', 'han');   // chữ trên quân, nhớ theo máy
  let sel = -1, clockBase = null, ticker = null, lastGameId = null, lastPly = -1, warnUntil = 0;

  const isRed = p => p === p.toUpperCase();
  const isCt = id => id === 'cotuong' || id === 'coup';
  let flipAt = null;
  const label = p => (p === 'X' || p === 'x' ? '?' : glyph === 'han' ? HAN[p] : VIET[p.toUpperCase()]);
  const mySeat = () => (S && S.role !== 'spec' ? S.you : -1);
  const mySide = () => (S && S.g && mySeat() >= 0 ? (mySeat() === S.g.red ? 'r' : 'b') : null);
  const flip = () => mySide() === 'b';
  const seatOfSide = s => (s === 'r' ? S.g.red : 1 - S.g.red);
  const sideOfSeat = k => (k === S.g.red ? 'r' : 'b');
  let boardFlip = false;   // hướng của bàn đang vẽ (bàn đang chơi hoặc bàn xem lại)
  const xy = sq => {
    let r = Math.floor(sq / 9), c = sq % 9;
    if (boardFlip) { r = 9 - r; c = 8 - c; }
    return [PAD + c * CELL, PAD + r * CELL];
  };
  const svg = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.append(e);
    return e;
  };
  const fmt = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

  /* ---------- nhận trạng thái ---------- */
  function onState(s, evs, first) {
    const prev = S;
    S = s;
    const g = S.g;
    if (!g || g.id !== lastGameId) { sel = -1; lastGameId = g ? g.id : null; lastPly = g ? g.ply : -1; }
    if (g && g.ply !== lastPly) { sel = -1; lastPly = g.ply; }
    if (g && sel >= 0 && !g.legal.some(m => m[0] === sel)) sel = -1;
    clockBase = g ? { at: performance.now(), left: g.clock.left.slice(), running: g.clock.running, first: g.clock.first ? Object.assign({}, g.clock.first) : null } : null;
    if (!first) sounds(evs, prev);
    const away = ['sHistory', 'sStats', 'sReplay', 'sRules', 'sCtReplay'].includes(current) || (current === 'sCreate' && editMode);
    if (!away) show('sCotuong');
    render();
    if (!ticker) ticker = setInterval(tickClock, 250);
  }
  function sounds(evs, prev) {
    for (const e of evs) {
      if (e.type === 'move') {
        if (e.rev) flipAt = { sq: e.to, until: Date.now() + 700 };   // Cờ úp: quân vừa lật
        Sound.play(e.cap ? 'play_big' : 'place');
        if (e.check) { vibrate(60); callCheck(); }
      } else if (e.type === 'start') Sound.play('start');
      else if (e.type === 'warn') { warnUntil = Date.now() + 6000; Sound.play('warn5'); }
      else if (e.type === 'offer' && e.by !== mySeat()) Sound.play('notify');
      else if (e.type === 'end') {
        const r = e.result, me = mySeat();
        Sound.play(me >= 0 && r.winner === me ? 'win' : me >= 0 && r.winner >= 0 ? 'lose' : 'end');
      }
    }
    const g = S.g;
    if (g && S.phase === 'play' && g.legal.length && !(prev && prev.g && prev.g.legal && prev.g.legal.length)) Sound.play('myturn');
  }

  /* ---------- hô "將軍" (jiāngjūn) khi chiếu: giọng đọc tiếng Trung có sẵn trong máy, không cần file ---------- */
  let callOn = pref('ct_call', '1') === '1';
  const tts = window.speechSynthesis;
  function zhVoice() {
    const vs = tts.getVoices();
    return vs.find(v => /^zh[-_]CN/i.test(v.lang)) || vs.find(v => /^(zh|cmn)/i.test(v.lang)) || null;
  }
  function callCheck() { try { sayCheck(); } catch (x) { /* giọng đọc không được làm hỏng game */ } }
  function sayCheck() {
    if (!callOn || !tts || typeof settings === 'undefined' || settings.mute || !S || !S.g) return;
    const seat = seatOfSide(S.g.turn === 'r' ? 'b' : 'r');   // vừa đi xong thì tới lượt bên kia: người chiếu là bên còn lại
    const v = zhVoice();
    if (!v && tts.getVoices().length) return;   // máy không có giọng tiếng Trung: thà im còn hơn đọc sai tiếng
    const p = S.players[seat];
    const u = new SpeechSynthesisUtterance(v && /TW|HK|Hant/i.test(v.lang) ? '將軍！' : '将军！');
    u.lang = v ? v.lang : 'zh-CN';
    if (v) u.voice = v;
    u.rate = 1.05;
    u.pitch = p && p.gender === 'nu' ? 1.35 : 0.8;   // người chiếu là nữ thì giọng cao, nam thì trầm
    u.volume = Math.min(1, ((settings.master ?? 80) / 100) * ((settings.sfx ?? 85) / 100) * 1.2);
    setTimeout(() => { try { tts.cancel(); tts.speak(u); } catch (x) {} }, 120);   // sau tiếng đặt quân
  }
  if (tts) {
    try { tts.getVoices(); tts.onvoiceschanged = () => tts.getVoices(); } catch (x) {}
    // iPhone chỉ cho đọc sau khi người dùng chạm: mồi một câu rỗng ở lần chạm đầu
    const prime = () => { try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; tts.speak(u); } catch (x) {} document.removeEventListener('pointerdown', prime, true); };
    document.addEventListener('pointerdown', prime, true);
  }
  function toggleCall() { callOn = !callOn; setPref('ct_call', callOn ? '1' : '0'); toast(callOn ? '📢 Bật hô "將軍" khi chiếu' : '📢 Tắt hô "將軍" khi chiếu'); if (callOn) callCheck(); }

  /* ---------- vẽ ---------- */
  function render() {
    if (!S || !isCt(S.game)) return;
    $('ctTitle').textContent = GAMES[S.game].name + ' · ' + S.code;
    $('btCtGlyph').textContent = glyph === 'han' ? '漢' : 'Vi';
    const lobby = S.phase === 'lobby' || !S.g;
    $('ctLobby').hidden = !lobby;
    $('ctGame').hidden = lobby;
    if (lobby) return renderLobby();
    renderBoard($('ctBoard'), S.g.board, {
      flip: flip(), last: S.g.last, check: S.g.check ? S.g.turn : null, legal: S.g.legal, sel,
      flipSq: flipAt && Date.now() < flipAt.until ? flipAt.sq : -1,
      wasDown: S.phase === 'over' ? S.g.down || [] : [],   // hết ván: quân còn úp được mở, viền đứt
    });
    renderPlayers();
    renderStatus();
    renderMoves($('ctMoves'), S.g.moves, S.g.moves.length - 1);
    tickClock();
  }

  function renderLobby() {
    const box = $('ctLobby'); box.textContent = '';
    const code = h('div', 'code-box');
    code.append(h('small', '', 'Mã phòng'), h('div', 'code', S.code));
    const cp = h('button', 'btn slim', '🔗 Sao chép link mời');
    cp.onclick = async () => {
      const url = location.origin + location.pathname + '?room=' + S.code;
      try { await navigator.clipboard.writeText(url); toast('Đã sao chép link mời'); } catch (e) { toast(url, 5000); }
    };
    code.append(cp); box.append(code);
    const seats = h('div', 'ct-seats');
    for (let k = 0; k < 2; k++) {
      const p = S.players[k];
      const c = h('div', 'ct-seat' + (p ? '' : ' empty') + (k === S.you && S.role !== 'spec' ? ' me' : ''));
      c.dataset.seat = k;
      if (p) {
        c.append(h('span', 'ct-av', p.av || '🙂'), h('b', '', p.name));
        const tags = [];
        if (k === S.host) tags.push('Chủ phòng');
        if (p.bot) tags.push('🤖 Máy ' + LEVEL[S.settings.botLevel]);
        if (!p.online) tags.push('mất kết nối');
        c.append(h('small', '', tags.join(' · ')));
        if (p.bot && S.you === S.host && S.role !== 'spec') {
          const out = h('button', 'btn slim', 'Mời ra'); out.onclick = () => act('kick', { idx: k });
          c.append(out);
        }
      } else {
        c.append(h('span', 'ct-av', '🪑'), h('b', '', 'Ghế trống'), h('small', '', 'Gửi link mời cho bạn'));
      }
      seats.append(c);
    }
    box.append(seats);
    const st = S.settings;
    if (S.you === S.host && S.role !== 'spec' && S.players.length < 2) {
      // chưa có đối thủ: chủ phòng thêm máy
      const row = h('div', 'ct-addbot');
      row.append(h('small', 'muted', 'Hoặc chơi với máy:'));
      for (const lv of ['easy', 'medium', 'hard']) {
        const b = h('button', 'btn slim', '🤖 ' + LEVEL[lv]); b.onclick = () => act('addBot', { level: lv });
        row.append(b);
      }
      box.append(row);
    }
    box.append(h('p', 'muted center', `⏱ ${st.baseMs / 60000} phút + ${st.incMs / 1000} giây mỗi nước · ${st.allowUndo ? 'cho xin đi lại' : 'không xin đi lại'} · màu quân bốc ngẫu nhiên, ván sau đổi màu`));
    const host = S.you === S.host && S.role !== 'spec';
    if (host) {
      const row = h('div', 'row');
      const ed = h('button', 'btn', 'Cài đặt phòng'); ed.onclick = () => openCreate(S.settings);
      row.append(ed); box.append(row);
      const go = h('button', 'btn gold big', S.players.length < 2 ? 'Chờ đối thủ vào…' : 'Bắt đầu');
      go.disabled = S.players.length < 2;
      go.onclick = () => act('start');
      box.append(go);
    } else if (S.role === 'spec') {
      if (S.players.length < 2) {
        const sit = h('button', 'btn gold big', '🪑 Vào chơi');
        sit.onclick = async () => {
          const j = await api('join', { room: S.code, name: store.get('sam_name', 'Khách'), av: myAv });
          if (j.err) toast(j.err); else store.set('sam_role', 'player');
        };
        box.append(sit);
      } else box.append(h('p', 'muted center', 'Bạn đang xem. Chờ chủ phòng bắt đầu…'));
    } else box.append(h('p', 'muted center', 'Chờ chủ phòng bắt đầu…'));
  }

  // board: chuỗi 90 ký tự; opt: { flip, last, check (bên bị chiếu), legal, sel }
  function renderBoard(host, board, opt) {
    host.textContent = '';
    boardFlip = !!opt.flip;
    const root = svg('svg', { viewBox: `0 0 ${W} ${HH}`, class: 'ct-svg', role: 'img', 'aria-label': 'Bàn cờ' }, host);
    svg('rect', { x: 2, y: 2, width: W - 4, height: HH - 4, rx: 10, class: 'ct-wood' }, root);
    const L = (x1, y1, x2, y2) => svg('line', { x1, y1, x2, y2, class: 'ct-line' }, root);
    for (let r = 0; r < 10; r++) L(PAD, PAD + r * CELL, PAD + 8 * CELL, PAD + r * CELL);
    for (let c = 0; c < 9; c++) {
      if (c === 0 || c === 8) L(PAD + c * CELL, PAD, PAD + c * CELL, PAD + 9 * CELL);
      else { L(PAD + c * CELL, PAD, PAD + c * CELL, PAD + 4 * CELL); L(PAD + c * CELL, PAD + 5 * CELL, PAD + c * CELL, PAD + 9 * CELL); }
    }
    for (const top of [0, 7]) {   // cung
      L(PAD + 3 * CELL, PAD + top * CELL, PAD + 5 * CELL, PAD + (top + 2) * CELL);
      L(PAD + 5 * CELL, PAD + top * CELL, PAD + 3 * CELL, PAD + (top + 2) * CELL);
    }
    const river = svg('text', { x: W / 2, y: PAD + 4.5 * CELL + 6, class: 'ct-river' }, root);
    river.textContent = glyph === 'han' ? '楚 河　　　　漢 界' : 'SÔNG　　　　GIỚI';
    if (opt.last) for (const s of [opt.last.from, opt.last.to]) {
      const [x, y] = xy(s);
      svg('rect', { x: x - R - 2, y: y - R - 2, width: 2 * R + 4, height: 2 * R + 4, rx: 6, class: 'ct-last' }, root);
    }
    const targets = opt.sel >= 0 ? opt.legal.filter(m => m[0] === opt.sel).map(m => m[1]) : [];
    for (let s = 0; s < 90; s++) {
      const p = board[s];
      if (p === '.') continue;
      const [x, y] = xy(s);
      const red = isRed(p);
      const gEl = svg('g', { class: 'ct-pc ' + (red ? 'red' : 'blk') + (p === 'X' || p === 'x' ? ' down' : '') + (s === opt.flipSq ? ' flip' : '') + (opt.wasDown && opt.wasDown.includes(s) ? ' was-down' : '') + (s === opt.sel ? ' sel' : '') + (opt.check && (p === 'K' || p === 'k') && (red ? 'r' : 'b') === opt.check ? ' check' : '') + (targets.includes(s) ? ' target' : '') }, root);
      svg('circle', { cx: x, cy: y, r: R, class: 'ct-disc' }, gEl);
      svg('circle', { cx: x, cy: y, r: R - 3.5, class: 'ct-ring' }, gEl);
      const t = svg('text', { x, y: y + (glyph === 'han' ? 6.5 : 5), class: 'ct-glyph' + (glyph === 'han' ? ' han' : '') }, gEl);
      t.textContent = label(p);
    }
    for (const s of targets) {
      if (board[s] !== '.') continue;
      const [x, y] = xy(s);
      svg('circle', { cx: x, cy: y, r: 6, class: 'ct-dot' }, root);
    }
    if (opt.legal) root.addEventListener('click', e => onBoardClick(root, e));
  }
  function onBoardClick(root, e) {
    if (!S || !S.g || S.phase !== 'play') return;
    const pt = root.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const m = root.getScreenCTM(); if (!m) return;
    const p = pt.matrixTransform(m.inverse());
    let c = Math.round((p.x - PAD) / CELL), r = Math.round((p.y - PAD) / CELL);
    if (c < 0 || c > 8 || r < 0 || r > 9) return;
    if (flip()) { r = 9 - r; c = 8 - c; }
    const s = r * 9 + c, legal = S.g.legal;
    if (!legal.length) { if (mySeat() >= 0 && S.g.board[s] !== '.') toast('Chưa tới lượt bạn'); return; }
    if (sel >= 0 && legal.some(x => x[0] === sel && x[1] === s)) {
      const from = sel; sel = -1; render();
      act('move', { from, to: s });
      return;
    }
    if (legal.some(x => x[0] === s)) { sel = s; Sound.play('select'); }
    else sel = -1;
    render();
  }

  function renderPlayers() {
    const g = S.g, me = mySeat();
    const bottomSide = flip() ? 'b' : 'r';
    const fill = (el, side) => {
      el.textContent = '';
      const k = seatOfSide(side), p = S.players[k];
      const vc = ['invoice', 'talking'].filter(c => el.classList.contains(c) && +el.dataset.seat === k);   // giữ viền voice tới lần Voice vẽ lại
      el.className = 'ct-player ' + (side === 'r' ? 'red' : 'blk') + (S.phase === 'play' && g.turn === side ? ' turn' : '') + (k === me ? ' me' : '') + (vc.length ? ' ' + vc.join(' ') : '');
      el.dataset.seat = k;   // voice chat: sáng viền người đang nói
      const who = h('div', 'who');
      who.append(h('span', 'ct-av', p ? p.av || '🙂' : '🪑'));
      const nm = h('div', 'ct-nm');
      nm.append(h('b', '', p ? p.name : '(đã rời)'), h('small', '', (side === 'r' ? 'Đỏ' : 'Đen') + (p && p.bot ? ' · 🤖 ' + LEVEL[S.settings.botLevel] : '') + (p && !p.online ? ' · mất kết nối' : '')));
      who.append(nm);
      // quân của đối thủ mà người này đã ăn
      const caps = h('div', 'caps');
      for (const q of (side === 'r' ? g.caps.b : g.caps.r)) caps.append(h('span', 'cap ' + (isRed(q) ? 'red' : 'blk'), label(q)));
      const clk = h('div', 'clk'); clk.dataset.seat = k;
      el.append(who, caps, clk);
    };
    fill($('ctBottom'), bottomSide);
    fill($('ctTop'), bottomSide === 'r' ? 'b' : 'r');
  }

  function tickClock() {
    if (!S || !S.g || !clockBase || current !== 'sCotuong') return;
    const dt = performance.now() - clockBase.at;
    document.querySelectorAll('#ctGame .clk').forEach(el => {
      const k = +el.dataset.seat;
      let ms = clockBase.left[k];
      if (clockBase.running === k) ms -= dt;
      el.textContent = fmt(ms);
      el.classList.toggle('run', clockBase.running === k);
      el.classList.toggle('low', clockBase.running === k && ms < 30000);
      const f = clockBase.first;
      if (f && f.seat === k) { el.textContent = 'nước đầu ' + fmt(f.left - dt); el.classList.add('first'); } else el.classList.remove('first');
    });
    const aw = $('ctAway');
    if (aw) {
      const k = +aw.dataset.seat, secs = Math.floor((S.g.away[k] || 0) + (performance.now() - clockBase.at) / 1000);
      aw.firstChild.textContent = `${S.players[k] ? S.players[k].name : 'Đối thủ'} mất kết nối ${secs} giây`;
      const cb = aw.querySelector('button'); if (cb) cb.hidden = secs * 1000 < S.g.claimMs;
    }
  }

  function renderStatus() {
    const box = $('ctStatus'); box.textContent = '';
    const g = S.g, me = mySeat();
    if (S.phase === 'over' && g.result) return renderResult(box);
    const line = h('div', 'ct-line1');
    if (g.clock.frozen) line.textContent = '⏸ Máy chủ vừa khởi động lại, đồng hồ đứng chờ mọi người vào lại';
    else if (me < 0) line.textContent = `Lượt ${g.turn === 'r' ? 'Đỏ' : 'Đen'}${g.check ? ' · đang bị chiếu' : ''}`;
    else if (g.legal.length) line.textContent = g.check ? '⚠️ Bạn đang bị chiếu!' : 'Tới lượt bạn';
    else line.textContent = 'Đối thủ đang nghĩ…';
    if (g.legal.length) line.classList.add('mine');
    box.append(line);
    if (Date.now() < warnUntil) box.append(h('div', 'ct-warn', 'Thế cờ lặp lại lần 2. Lặp lần 3: bên chiếu dai thua, còn lại hòa'));
    // lời xin đang chờ
    if (g.offer) {
      const what = g.offer.kind === 'draw' ? 'hòa' : 'đi lại';
      const o = h('div', 'ct-offer');
      if (g.offer.by === me) {
        o.append(h('span', '', `Đang chờ đối thủ trả lời lời xin ${what}…`));
        const c = h('button', 'btn slim', 'Rút lại'); c.onclick = () => act(g.offer.kind, { op: 'cancel' }); o.append(c);
      } else if (me >= 0) {
        o.append(h('span', '', `${S.players[g.offer.by].name} xin ${what}`));
        const no = h('button', 'btn slim', 'Từ chối'); no.onclick = () => act(g.offer.kind, { op: 'decline' });
        const yes = h('button', 'btn slim gold', 'Đồng ý'); yes.onclick = () => act(g.offer.kind, { op: 'accept' });
        o.append(no, yes);
      } else o.append(h('span', '', `${S.players[g.offer.by].name} xin ${what}`));
      box.append(o);
    }
    // đối thủ mất kết nối: đếm giây, quá 60 giây thì có nút Xử thắng
    if (me >= 0) {
      const opp = 1 - me;
      if (S.players[opp] && g.away[opp] > 0) {
        const aw = h('div', 'ct-away'); aw.id = 'ctAway'; aw.dataset.seat = opp;
        aw.append(h('span', '', ''));
        const cb = h('button', 'btn slim gold', 'Xử thắng'); cb.hidden = true;
        cb.onclick = async () => { if (await confirmBox('Đối thủ vắng quá 60 giây. Xử thắng ván này?')) act('claim'); };
        aw.append(cb); box.append(aw);
      }
    }
  }

  function resultText(r, me) {
    const why = REASON[r.reason] || r.reason;
    if (r.winner < 0) return { cls: 'draw', title: 'Hòa', sub: why };
    const wn = S.players[r.winner] ? S.players[r.winner].name : (r.winner === r.red ? 'Đỏ' : 'Đen');
    if (me >= 0) return r.winner === me ? { cls: 'win', title: 'Bạn thắng!', sub: why } : { cls: 'loss', title: 'Bạn thua', sub: why };
    return { cls: 'win', title: wn + ' thắng', sub: why };
  }
  function renderResult(box) {
    const r = S.g.result, me = mySeat();
    const t = resultText(r, me);
    const p = h('div', 'ct-result ' + t.cls);
    p.append(h('b', '', t.title), h('small', '', t.sub + (r.void ? ' · ván không tính' : '')));
    const row = h('div', 'row');
    if (me >= 0) {
      const rp = h('button', 'btn slim', '▶ Xem lại'); rp.onclick = () => openReplay(S.g.id); row.append(rp);
    }
    if (S.you === S.host && S.role !== 'spec') {
      const again = h('button', 'btn slim gold', 'Ván mới'); again.disabled = S.players.length < 2; again.onclick = () => act('start');
      const lb = h('button', 'btn slim', 'Phòng chờ'); lb.onclick = () => act('lobby');
      row.append(lb, again);
    }
    p.append(row);
    box.append(p);
  }

  function renderMoves(box, moves, upto) {
    box.textContent = '';
    if (!moves.length) { box.append(h('div', 'muted', 'Chưa có nước nào. Đỏ đi trước.')); return; }
    const ol = h('ol', 'ct-movelist');
    for (let k = 0; k < moves.length; k += 2) {
      const li = h('li', '');
      li.append(h('span', 'n', (k / 2 + 1) + '.'));
      for (const j of [k, k + 1]) if (moves[j]) li.append(h('span', 'mv ' + (j % 2 ? 'blk' : 'red') + (j === upto ? ' cur' : ''), moves[j][2]));
      ol.append(li);
    }
    box.append(ol);
    box.scrollTop = box.scrollHeight;
  }

  /* ---------- menu thao tác ---------- */
  function openMenu() {
    const body = $('ctMenuBody'); body.textContent = '';
    const g = S && S.g, me = mySeat(), play = S && S.phase === 'play' && g && me >= 0;
    const btn = (text, cls, fn, dis) => { const b = h('button', 'btn ' + (cls || ''), text); b.disabled = !!dis; b.onclick = () => { $('ctMenu').classList.remove('on'); fn(); }; body.append(b); };
    if (play) {
      btn(`🤝 Xin hòa (còn ${g.drawLeft[me]})`, '', () => act('draw', { op: 'offer' }), !g.drawLeft[me] || !!g.offer);
      if (S.variant === 'standard' && S.settings.allowUndo) btn(`↩️ Xin đi lại (còn ${g.undoLeft[me]})`, '', () => act('undo', { op: 'ask' }), !g.undoLeft[me] || !!g.offer || !g.ply);
      const opp = 1 - me;
      if (g.away[opp] * 1000 >= g.claimMs) btn('🏆 Xử thắng (đối thủ vắng quá 60 giây)', 'gold', () => act('claim'));
      btn('🏳️ Đầu hàng', 'red', async () => { if (await confirmBox('Đầu hàng ván này?')) act('resign'); });
    }
    if (S && S.you === S.host && S.role !== 'spec' && S.players.some(p => p.bot)) {
      btn(S.settings.botChat ? '🔇 Tắt máy nói chuyện' : '💬 Bật máy nói chuyện', '', () => act('settings', { settings: { botChat: !S.settings.botChat } }));
    }
    if (tts) btn(callOn ? '📢 Tắt hô "將軍" khi chiếu' : '📢 Bật hô "將軍" khi chiếu', '', toggleCall);
    btn(glyph === 'han' ? 'Đổi sang chữ Việt (Tg, S, T, X, P, M, B)' : 'Đổi sang chữ Hán (帥 將 車 馬…)', '', toggleGlyph);
    btn('Rời phòng', '', () => leaveRoom());
    $('ctMenu').classList.add('on');
  }
  function toggleGlyph() {
    glyph = glyph === 'han' ? 'viet' : 'han';
    setPref('ct_glyph', glyph);
    render();
    if (current === 'sCtReplay') Rp.render();
  }
  $('btCtMenu').onclick = openMenu;
  $('btCtGlyph').onclick = toggleGlyph;
  $('btCtLeave').onclick = () => leaveRoom();
  $('btCloseCtMenu').onclick = () => $('ctMenu').classList.remove('on');
  function leave() { clearInterval(ticker); ticker = null; sel = -1; lastGameId = null; clockBase = null; }

  /* ---------- xem lại ---------- */
  const START = 'rnbakabnr..........c.....c.p.p.p.p.p..................P.P.P.P.P.C.....C..........RNBAKABNR';
  // Cờ úp: mọi quân trừ Tướng úp ở ô xuất phát
  const START_UP = START.replace(/[abnrcp]/g, 'x').replace(/[ABNRCP]/g, 'X');
  const Rp = {
    data: null, frames: [], i: 0,
    build(rp) {
      // dựng lại bàn cờ sau từng nước từ các sự kiện đã lưu (có cả đi lại)
      let board = (rp.variant === 'up' ? START_UP : START).split(''), stack = [];
      const frames = [{ board: board.join(''), last: null, text: 'Thế cờ ban đầu', moves: [] }];
      let moves = [];
      for (const e of rp.events) {
        if (e.type === 'move') {
          stack.push({ board: board.slice(), moves: moves.slice() });
          board[e.to] = e.rev || board[e.from]; board[e.from] = '.';   // quân úp lật ra quân thật
          moves = moves.concat([[e.from, e.to, e.text]]);
          frames.push({ board: board.join(''), last: { from: e.from, to: e.to }, text: e.text + (e.check ? ' · chiếu!' : ''), moves, check: e.check });
        } else if (e.type === 'undo') {
          for (let k = 0; k < e.n && stack.length; k++) { const s = stack.pop(); board = s.board; moves = s.moves; }
          frames.push({ board: board.join(''), last: null, text: `Đi lại ${e.n} nước`, moves });
        }
      }
      return frames;
    },
    render() {
      const f = this.frames[this.i];
      renderBoard($('ctRpBoard'), f.board, { flip: replaySeat === 'b', last: f.last, check: f.check ? (f.moves.length % 2 ? 'b' : 'r') : null, legal: null, sel: -1 });
      $('ctRpInfo').textContent = `${this.i}/${this.frames.length - 1} · ${f.text}`;
      renderMoves($('ctRpMoves'), f.moves, f.moves.length - 1);
    },
  };
  async function openReplay(id) {
    const j = await api('replay', { game: id });
    if (j.err) return toast(j.err);
    const rp = j.replay;
    Rp.data = rp; Rp.frames = Rp.build(rp); Rp.i = Rp.frames.length - 1;
    const r = rp.result || {};
    const me = rp.seat;
    const who = k => (rp.players[k] ? rp.players[k].name : '?');
    $('ctRpTitle').textContent = `Xem lại · ván ${rp.no}`;
    $('ctRpHead').textContent = `🔴 ${who(rp.red)} · ⚫ ${who(1 - rp.red)} · ` + (r.winner < 0 ? 'Hòa' : (r.winner === me ? 'Bạn thắng' : 'Bạn thua')) + ` (${REASON[r.reason] || r.reason})`;
    replaySeat = me === rp.red ? 'r' : 'b';
    show('sCtReplay');
    Rp.render();
  }
  let replaySeat = 'r';
  const go = i => { Rp.i = Math.max(0, Math.min(Rp.frames.length - 1, i)); Rp.render(); };
  $('ctRpFirst').onclick = () => go(0);
  $('ctRpPrev').onclick = () => go(Rp.i - 1);
  $('ctRpNext').onclick = () => go(Rp.i + 1);
  $('ctRpLast').onclick = () => go(Rp.frames.length - 1);
  $('ctRpBack').onclick = () => backToBase();

  /* ---------- thống kê ---------- */
  function renderStats(box, s) {
    const grid = h('div', 'stats');
    const tile = (label, val, note, wide) => { const t = h('div', 'st-tile' + (wide ? ' wide' : '')); t.append(h('small', '', label), h('b', '', val)); if (note) t.append(h('em', '', note)); grid.append(t); };
    tile('Ván với người', `${s.games}`, `${s.wins} thắng · ${s.draws} hòa · ${s.losses} thua`, true);
    tile('Tỉ lệ thắng', s.games ? Math.round((s.wins / s.games) * 100) + '%' : '–');
    tile('Chuỗi thắng dài nhất', `${s.bestStreak}`);
    tile('Cầm Đỏ', `${s.redWins}/${s.asRed}`, 'thắng / số ván');
    for (const k of ['easy', 'medium', 'hard']) { const b = s.bot[k] || [0, 0]; tile('Thắng máy ' + LEVEL[k], `${b[0]}/${b[1]}`); }
    box.append(grid);
  }

  return { onState, leave, render, openReplay, renderStats };
})();

// form tạo phòng của Cờ tướng (#ctForm, tiền tố fCt) và Cờ úp (#coForm, tiền tố fCo, không có xin đi lại)
function ctForm(el, pre, undo) {
  const id = k => pre + k;
  return {
    el,
    load(s) {
      // sửa cài đặt phòng đang ở thì không đổi đối thủ (thêm / mời máy ra ở phòng chờ)
      $(id('OppRow')).hidden = editMode;
      setSeg(id('Opp'), s.vsBot && s.botLevel ? s.botLevel : 'human');
      $(id('BotChat')).checked = s.botChat !== undefined ? !!s.botChat : true;
      setSeg(id('Base'), s.baseMs || 600000);
      setSeg(id('Inc'), s.incMs !== undefined ? s.incMs : 5000);
      if (undo) $(id('Undo')).checked = s.allowUndo !== undefined ? s.allowUndo : true;
      $(id('Private')).checked = !!s.private;
    },
    read() {
      const opp = segVal(id('Opp')), bot = opp !== 'human';
      const s = { baseMs: +segVal(id('Base')), incMs: +segVal(id('Inc')), allowUndo: undo ? $(id('Undo')).checked : false, private: $(id('Private')).checked, botChat: $(id('BotChat')).checked, vsBot: bot };
      if (bot) s.botLevel = opp;
      return s;
    },
  };
}
const ctHistoryRow = g => {
  const cls = g.outcome === 'win' ? 'p' : g.outcome === 'loss' ? 'n' : '';
  return { title: g.title + (g.void ? ' · không tính' : ''), right: h('div', 'dl ' + cls, g.outcome === 'win' ? 'Thắng' : g.outcome === 'loss' ? 'Thua' : 'Hòa') };
};

GAMES.cotuong = {
  name: 'Cờ tướng', icon: '♟️', sub: '2 người · có đồng hồ',
  screen: () => 'sCotuong',
  leaveConfirm: 'Rời phòng giữa ván là đầu hàng. Rời phòng?',
  phaseText: { play: 'Đang chơi' },
  form: ctForm('ctForm', 'fCt', true),
  onState: CT.onState,
  leave: CT.leave,
  historyRow: ctHistoryRow,
  openReplay: id => CT.openReplay(id),
  renderStats: (box, s) => CT.renderStats(box, s),
};

GAMES.coup = {
  name: 'Cờ úp', icon: '🀫', sub: 'Quân úp xáo ngẫu nhiên, lật khi đi',
  screen: () => 'sCotuong',
  leaveConfirm: 'Rời phòng giữa ván là đầu hàng. Rời phòng?',
  phaseText: { play: 'Đang chơi' },
  form: ctForm('coForm', 'fCo', false),
  onState: CT.onState,
  leave: CT.leave,
  historyRow: ctHistoryRow,
  openReplay: id => CT.openReplay(id),
  renderStats: (box, s) => CT.renderStats(box, s),
};
