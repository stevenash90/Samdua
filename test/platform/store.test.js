// Lưu ván theo game (FileStore): cột game, lọc theo game, ván cũ không có game là Sâm.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { FileStore, MIGRATIONS } = require('../../src/platform/store');

test('migration 3 thêm cột game cho bảng games', () => {
  const m = MIGRATIONS.find(x => x.version === 3);
  assert.ok(m && /ADD COLUMN IF NOT EXISTS game text NOT NULL DEFAULT 'sam'/.test(m.sql));
});

test('FileStore ghi game của ván, gamesFor lọc được theo game, ván cũ là sam', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'samdua-store-'));
  const st = new FileStore(dir, () => {});
  await st.init();
  const players = [{ pid: 'p1', name: 'An' }, { pid: 'p2', name: 'Bình' }];
  const play = async (game, id, at) => {
    await st.commit('R1', { v: 2, game, code: 'R1', g: { id } }, {
      gameStart: { game, id, room: 'R1', no: 1, startedAt: at, players, settings: {} },
      events: [{ seq: 1, type: 'x' }],
      gameEnd: { id, endedAt: at + 10, result: { winner: 0 }, deltas: null },
    });
  };
  await play('sam', 'g-sam', 1000);
  await play('thu', 'g-thu', 2000);
  // ván lưu từ bản cũ: không có trường game
  fs.writeFileSync(path.join(dir, 'games', 'g-old.json'), JSON.stringify({ id: 'g-old', room: 'R0', no: 1, startedAt: 1, endedAt: 500, players, result: {}, deltas: [1, -1], events: [] }));
  await st.flush();
  const all = await st.gamesFor('p1', 50);
  assert.deepStrictEqual(all.map(g => [g.id, g.game]), [['g-thu', 'thu'], ['g-sam', 'sam'], ['g-old', 'sam']]);
  assert.deepStrictEqual((await st.gamesFor('p1', 50, 'sam')).map(g => g.id), ['g-sam', 'g-old']);
  assert.deepStrictEqual((await st.gamesFor('p2', 50, 'thu')).map(g => g.id), ['g-thu']);
  assert.strictEqual((await st.getGame('g-old')).game, 'sam');
  assert.strictEqual((await st.getGame('g-thu')).game, 'thu');
});
