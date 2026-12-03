# Kiến trúc — nền tảng board game

Từ v3.2, mã nguồn chia thành **nền tảng** (dùng chung cho mọi game) và **game** (luật, máy, giao diện bàn riêng). Hiện có 4 game: Sâm Lốc (`sam`), Ma Sói (`masoi`, từ v3.3), Cờ tướng (`cotuong`, từ v3.11) và Cờ úp (`coup`, từ v3.13).

## Cây thư mục

```
server.js                     điểm khởi động (Render chạy: node server.js) → src/platform/server.js
src/
  platform/                   ── NỀN TẢNG ──
    server.js                 HTTP + API + WebSocket, danh sách phòng, phục vụ file tĩnh
    config.js                 cấu hình chung (cổng, DB, thời gian phòng, Google, DEFAULT_GAME)
    store.js  migrate.js      lưu trữ Postgres/File, chuyển DB
    accounts.js               tài khoản, phiên, Google
    players.js                pid, làm sạch tên/avatar/chat
    room-base.js              lớp phòng nền cho game mới (người chơi, người xem, chủ phòng, chat theo kênh, voice, lưu/khôi phục)
    ice.js                    STUN/TURN cho voice
    news.js                   tin thời sự cho máy chat
    bots/personas.js          19 nhân vật máy (tính cách, câu thoại) — dùng được cho mọi game
  games/
    index.js                  danh sách game: get(id), list()
    sam/                      ── GAME SÂM LỐC ──
      index.js                mô tả game {id, name, minPlayers, maxPlayers, Room, normalizeSettings, summarize, stats, replay}
      history.js              lịch sử, thống kê, xem lại của Sâm (nền tảng gọi qua index.js)
      config.js               cấu hình riêng (10 lá, thời gian báo Sâm, máy…), kế thừa platform/config
      rules.js scoring.js     luật bài, tính tiền
      ai.js aipro.js          máy Amateur / Pro, báo Sâm
      room.js                 phòng & ván (state machine), chat máy, voice, đổi chỗ, bộ bài
    cotuong/                  ── CỜ TƯỚNG / CỜ ÚP ── (kế thừa platform/room-base.js)
      engine.js               luật thuần: thế cờ, sinh nước, chiếu, băm thế cờ (Zobrist), perft
      notation.js             ký hiệu nước đi kiểu Việt ("Pháo 2 bình 5")
      room.js                 makeRoom(gameId, variant): 2 ghế, đồng hồ, xin hòa / đi lại, lặp thế, xử thắng, lưu ván, máy chơi
      ai.js                   máy: search(pos, opts) alpha-beta đào sâu dần, dừng theo số nút (Dễ / Vừa / Khó trong config.js)
      ai-worker.js            chạy ai.js trong một worker_threads dùng chung, hàng chờ lần lượt, trần 5 giây; CT_AI_SYNC=1 chạy thẳng (test)
      lines.js                câu thoại máy trên bàn cờ (bộ câu chung + nhóm start / win / lose / reply của nhân vật)
      history.js config.js    lịch sử / thống kê / xem lại; quỹ giờ, thời hạn, số nút của máy
      index.js                mô tả game
    coup/index.js             ── CỜ ÚP ── mô tả game, dùng lại mã cotuong/ với biến thể 'up'
    masoi/                    ── GAME MA SÓI ── (kế thừa platform/room-base.js)
      roles.js                vai & chia vai theo số người
      room.js                 đêm → Phù thủy → sáng → thảo luận → bỏ phiếu → treo cổ; kênh chat all/wolf/ghost
      ai.js                   máy chơi theo độ nghi (soi, lời khai Tiên tri, chat người chơi, phiếu bầu)
public/
  index.html  style.css       khung giao diện
  core/                       ── NỀN TẢNG (trình duyệt) ──
    audio.js  voice.js        âm thanh, voice chat
    app.js                    mạng, tài khoản, trang chủ, phòng đang mở, tạo phòng, chat, cài đặt, lịch sử
    boot.js                   khởi động (nạp sau cùng)
  games/sam/                  ── GAME SÂM LỐC (trình duyệt) ──
    game.js                   lá bài, bàn, bài trên tay, kết quả, sự kiện ván, quản lý bàn, xem lại
    decks/<bộ>/*.webp         J Q K + mặt lưng của 4 bộ bài ảnh
  games/masoi/                ── GAME MA SÓI (trình duyệt) ── game.js, game.css (màn #sMasoi)
  games/cotuong/              ── CỜ TƯỚNG (trình duyệt) ── game.js, game.css (màn #sCotuong, xem lại #sCtReplay); bàn SVG dựng qua DOM
  audio/                      giọng đọc + hiệu ứng
test/
  platform/                   test nền tảng
  games/sam/                  test luật, máy, phòng Sâm
  games/cotuong/              test engine, ký hiệu, phòng, máy (ai.test.js: chiếu bí 1–2 nước, Khó thắng Dễ; bot.test.js: máy trong phòng)
  e2e/                        test máy chủ thật qua WebSocket
```

## Hợp đồng giữa nền tảng và game

**Máy chủ** — `src/games/<id>/index.js` xuất `Room` có các hàm nền tảng gọi tới:

| Nhóm | Hàm |
|---|---|
| Người | `addHuman(token, name, av, ident)`, `addSpectator(...)`, `who(token)`, `idxOf(pid)`, `specIdx(pid)`, `humans()`, `connect(pid)`, `disconnect(pid)`, `removeSpectator(pid)` |
| Hành động | `handle(pid, msg)` → `{err?}` (gồm cả chat `chat`, voice `vjoin/vmic/vleave`) |
| Trạng thái | `view(i, role)` (phải có `game: '<id>'`), `eventsFor(i)`, `listing()` cho trang chủ |
| Vòng đời | `commit()`, `publish()`, `tick()`, `close()`, `snapshot()` (phải có `game` và `v: 2`), `static restore(snap, deps)` |
| Voice | `voice` (Map), `vidOf(pid)` |

Phòng tạo qua API `create` với `game: '<id>'` (bỏ trống = `DEFAULT_GAME`). Phòng lưu cũ không có `game` được coi là `sam`.

**Khôi phục sau khởi động lại:** máy chủ chỉ khôi phục snapshot `v: 2` (`BaseRoom.baseSnapshot()` ghi `v: 2` từ v3.9; snapshot `v: 1` của game kế thừa BaseRoom vẫn được nhận để không mất phòng lúc nâng cấp).

**Lưu ván (từ v3.9):** game kế thừa `BaseRoom` đẩy dữ liệu ván vào `this.pending = { events, gameStart, gameEnd }`; `commit()` gửi cho store rồi xoá hàng chờ.
- `gameStart = { game, id, room, no, startedAt, players, settings }` (players phải có `pid`).
- Mỗi sự kiện có `seq` tăng dần trong ván (khoá `(game_id, seq)`, ghi lặp không nhân đôi); mã ván lấy từ `gameStart.id` hoặc `snapshot.g.id`.
- `gameEnd = { id, endedAt, result, deltas }`.
Bảng `games` có cột `game` (migration 3, ván cũ là `sam`). `store.gamesFor(pid, limit, game?)` lọc theo game.

**Lịch sử / thống kê / xem lại:** `index.js` của game khai báo tùy chọn ba hàm, nền tảng chuyển tiếp theo game của ván:
| Hàm | Dùng cho |
|---|---|
| `summarize(g, seat)` → `{ title, win, delta, … }` | API `history` (mọi game lẫn nhau, mỗi dòng có `game`) |
| `stats(games, pid)` → `{ games, … }` | API `stats` với tham số `game` (mặc định `sam`); không khai báo thì `stats: null` |
| `replay(g, seat)` → `{ events, … }` | API `replay`; không khai báo thì báo "chưa hỗ trợ xem lại" |

**Trình duyệt** — script thường (không module), dùng chung phạm vi toàn cục, nạp theo thứ tự:
`core/audio.js → core/voice.js → core/app.js → games/<id>/game.js → core/boot.js`.
Mỗi game tự đăng ký một đối tượng; nền tảng dựng ô trang chủ, ô chọn game, tiêu đề, danh sách phòng, lịch sử và thống kê từ đó
(không có nhánh `if` theo tên game trong `core/`), và chuyển trạng thái phòng tới đúng game theo `s.game`:

```
GAMES[id] = {
  name, icon, sub, short?,           ô trang chủ (sub), danh sách phòng (short, mặc định name), tiêu đề tạo phòng
  screen(s),                         id màn cần hiện theo trạng thái phòng
  leaveConfirm,                      câu hỏi khi rời giữa ván
  phaseText,                         { pha: chữ } cho danh sách phòng (lobby, over có sẵn)
  form: { el, load(saved), read() }, khối cài đặt riêng trong màn tạo phòng (el = id khối trong index.html)
  onState(s, evs, first), leave?(), onChat?(m)
  historyRow?(g) → { title, right },  openReplay?(id), renderStats?(box, stats)
}
```
Cài đặt tạo phòng lần trước nhớ theo game (`sam_room_defaults`, `<id>_defaults`). Màn thống kê hiện ô chọn game khi có từ 2 game khai báo `renderStats`.

**Lưu ý khi gửi lệnh:** `act(a, data)` — `data` không được dùng các tên trường `t`, `a`, `cid` (đã chặn ghi đè từ v3.3, game dùng `target` để chỉ người được chọn).

## Thêm một game mới (ví dụ Tiến Lên, Phỏm, Cờ tướng)

1. Tạo `src/games/<id>/` theo mẫu `sam/` (giữ đúng hợp đồng ở trên), thêm vào `src/games/index.js`.
2. Tạo `public/games/<id>/game.js`; khi có từ 2 game trở lên, `index.html` nạp `game.js` theo game của phòng (bước tiếp theo của lộ trình).
3. Test ở `test/games/<id>/`, thêm vào lệnh `npm test` nếu dùng thư mục mới (mặc định đã quét `test/games/*/`).
4. Thêm CSS/JS mới của game vào danh sách `PRECACHE` trong `public/sw.js` (test `test/platform/pwa.test.js` báo nếu quên).

## Cài lên điện thoại (PWA, v3.14)

- `public/manifest.webmanifest` + icon ở `public/icons/` (192, 512, maskable 512, apple-touch-icon 180): cài được lên màn hình chính, mở toàn màn hình như app.
- `public/sw.js` (service worker, đăng ký ở cuối `core/boot.js`): cài sẵn CSS/JS có `?v=` và trang `offline.html`; ảnh, âm thanh lưu dần khi dùng (tối đa 400 file). **Không** đụng tới `/api`, `/health`, WebSocket; trang chính luôn lấy từ mạng nên không bao giờ kẹt bản cũ.
- **Mỗi lần lên phiên bản**: đổi `VERSION` trong `public/sw.js` cùng `package.json`, `APP_VERSION` trong `core/app.js` và `?v=` trong `index.html` (test kiểm tra khớp nhau). Bộ cài sẵn của bản cũ tự xoá khi bản mới kích hoạt.

## Lộ trình còn lại

- ~~Trang chủ: chọn game khi tạo phòng; danh sách phòng hiện tên game.~~ (xong ở v3.3)
- ~~Form tạo phòng: phần chung + khối cài đặt riêng của game.~~ (xong ở v3.9)
- ~~Thống kê & lịch sử: cột `game` trong bảng `games`, mỗi game tự tóm tắt / thống kê / xem lại.~~ (xong ở v3.9)
- ~~Cờ tướng: engine luật + ký hiệu nước đi (`src/games/cotuong/engine.js`, `notation.js`).~~ (xong ở v3.10, chưa đăng ký game)
- ~~Cờ tướng: phòng + bàn cờ, chơi giữa hai người.~~ (xong ở v3.11)
- ~~Cờ tướng: máy chơi (Dễ / Vừa / Khó), "Chơi với máy" từ form tạo phòng.~~ (xong ở v3.12; cần đo thời gian tìm thật trên Render qua `/health?key=…` → `games.cotuong.levels`, chậm thì giảm `CT_AI_*_NODES`)
- ~~Cờ úp.~~ (xong ở v3.13)
- Chuyển `games/sam/room.js` sang kế thừa `src/platform/room-base.js` như Ma Sói (hiện Sâm vẫn tự chứa phần chung).
- `style.css`: tách phần bàn/lá bài sang `public/games/sam/game.css`.
- Lưu ván Ma Sói (đã có đường lưu qua `this.pending`, Ma Sói chưa dùng).
- Nạp `game.js` theo game của phòng (hiện nạp hết).

## Máy chơi cờ tướng (v3.12)

- **Tìm nước:** `ai.js` là hàm thuần, chỉ đọc `pos.board` / `pos.turn`. Negamax alpha-beta, đào sâu dần, sắp nước ăn quân (MVV-LVA) và nước sát thủ trước, tìm tiếp nước ăn quân ở lá, đang bị chiếu thì tìm thêm một lớp (để thấy chiếu bí). Điểm thế cờ = giá trị quân + bảng vị trí, cập nhật khi đi / trả trên chính bàn. Hết nước (bị chiếu hay không) là thua.
- **Giới hạn:** dừng theo số nút (`CT_AI_EASY_NODES` 2.000 + 30% chọn ngẫu nhiên trong nhóm tốt nhất, `CT_AI_MEDIUM_NODES` 20.000, `CT_AI_HARD_NODES` 120.000), trần thời gian `CT_AI_MAX_MS` 5 giây. Đo trên máy dev: Khó khoảng 0,25 giây mỗi nước.
- **Lặp thế:** phòng gửi số lần xuất hiện của từng mã băm trong ván (`seen`). Nước dẫn tới lần thứ 3: đang chiếu thì coi như thua (chiếu dai), không thì hòa (điểm 0).
- **Trong phòng:** `commit()` của phòng cờ gọi `botCheck()`: tới lượt máy thì gửi thế cờ cho worker, có kết quả thì đi sau ít nhất `CT_BOT_MIN_MS` (700 ms), chỉ khi ván vẫn ở đúng lượt đó (`g.id:g.seq`). Đồng hồ của máy chạy như người; còn dưới 10 giây thì dùng mức Dễ. Đồng hồ đứng (sau khởi động lại) thì máy chờ.
- **Lời xin:** máy luôn cho đi lại; nhận hòa khi đã qua 40 lượt và tự đánh giá kém hơn 2 Tốt; máy không bao giờ xin hòa.
- **Chat:** bắt đầu, chiếu, ăn Xe, thắng, thua, đáp lời; tối đa một câu mỗi 20 giây; tắt bằng `botChat` (đổi được cả lúc đang chơi).
- **"Chơi với máy":** form tạo phòng có mục Đối thủ. Chọn máy thì `settings.vsBot` bật; `addHuman` của phòng thấy người đầu tiên vào thì tự thêm máy, ép phòng riêng tư và bắt đầu ván. Ở phòng chờ, chủ phòng thêm máy bằng lệnh `addBot {level}` và mời ra bằng `kick`.
- **/health?key=…:** game nào khai báo `health()` trong `index.js` thì số liệu nằm ở `games.<id>`; cờ tướng trả `{ pending, worker, levels: { easy|medium|hard: { n, avgMs, maxMs } } }`.

## Cờ úp (v3.13)

- **Mã chung:** `src/games/coup/index.js` chỉ khai báo `makeRoom('coup', 'up')`; luật, phòng, máy, lịch sử dùng lại `src/games/cotuong/`. Lịch sử, thống kê tách riêng theo id game `coup`. Trình duyệt dùng chung màn `#sCotuong`, form riêng `#coForm` (không có xin đi lại).
- **Engine:** thế cờ có thêm `coup: true`. `down` là các ô còn úp; `board` ở ô úp là loại quân của ô (engine không biết quân thật). Quân úp đi theo loại quân của ô với đủ giới hạn; Sĩ, Tượng đã lật đi chéo ở bất kỳ đâu (Tượng vẫn bị cản mắt) và chiếu được Tướng; Tướng trong cung, Tốt theo sông. `makeMove(pos, move, reveal)` đặt quân thật do phòng đưa vào.
- **Phòng:** `g.hidden = { ô: quân thật }` xáo bằng `crypto.randomInt` lúc bắt đầu, chỉ nằm trong snapshot máy chủ. Quân úp bị ăn lưu trong `g.caps` dạng `?` + quân thật. Lật quân hoặc ăn quân thì đếm lại 120 lượt và xoá danh sách lặp thế. Không có xin đi lại (`allowUndo` luôn false).
- **Che thông tin:** `view()` gửi quân úp là `X` / `x`, khay quân bị ăn hiện `X` / `x` trừ với bên đã ăn; `eventsFor(i, role)` viết lại để che `cap` của sự kiện ăn quân úp với mọi người trừ bên ăn (người xem `eventsFor(-1)` luôn bị che). Hết ván: bàn và khay mở toàn bộ, `g.down` cho biết ô nào còn úp lúc hết ván. Bản lưu ván (`game_events`) có đủ quân thật để xem lại.
- **Máy:** chỉ nhận thế cờ của engine (không có `hidden`) và `downVal = { r, b }`: giá trị trung bình các quân chưa lộ của mỗi bên theo những gì ghế của máy biết (quân đã lật, quân ngửa bị ăn, quân úp chính nó đã ăn).
- **Test lộ thông tin** (`test/games/cotuong/coup.test.js`): đổi quân thật của các quân úp (trên bàn và đã bị ăn) rồi so `view` / `eventsFor` của hai người chơi và người xem: người không được biết phải nhận dữ liệu y hệt; dữ liệu đưa cho máy cũng không đổi. E2E kiểm tin WebSocket thô của người xem.
