const test = require('node:test');
const assert = require('node:assert/strict');
const { createState, parseRound, parseRoundInput, updatePlayers, summarize, restoreState, archiveSession } = require('../miniprogram/utils/big-two');
const { tools } = require('../miniprogram/config/tools');
const { filterTools } = require('../miniprogram/utils/tool-catalog');

test('四人剩余分按原工具的 0–52 口径计分且保持零和', () => {
  assert.deepEqual(summarize([[0, 1, 2, 3]]), { totals: [0, 1, 2, 3], scores: [6, 2, -2, -6] });
  for (let winner = 0; winner < 4; winner += 1) {
    for (let value = 1; value <= 52; value += 1) {
      const round = [value, 52, 1, 13];
      round[winner] = 0;
      const result = summarize([round]);
      assert.equal(result.scores.reduce((sum, score) => sum + score, 0), 0);
      assert.ok(result.scores[winner] > 0);
    }
  }
  assert.deepEqual(summarize([[0, 1, 2, 3], [3, 2, 1, 0]]).scores, [0, 0, 0, 0]);
});

test('拒绝空输入、多位赢家、超限、小数及隐式类型转换', () => {
  for (const values of [[0, 0, 1, 2], [1, 2, 3, 4], ['', 1, 2, 3], [null, 1, 2, 3], [false, 1, 2, 3], [0, 53, 1, 2], [0, -1, 1, 2], [0, 1.5, 1, 2], [0, '2x', 1, 2], [0, 1, 2]]) {
    assert.throws(() => parseRound(values));
  }
  assert.deepEqual(parseRound(['0', '01', '13', '52']), [0, 1, 13, 52]);
});

test('归档保存独立快照，恢复时验证轮次', () => {
  const state = createState();
  assert.throws(() => archiveSession(state));
  state.rounds.push([0, 2, 3, 4]);
  const next = archiveSession(state, 1000);
  assert.equal(next.rounds.length, 0);
  assert.equal(state.rounds.length, 1);
  state.players[0] = '改名';
  state.rounds[0][1] = 8;
  assert.equal(next.history[0].players[0], '1');
  assert.equal(next.history[0].rounds[0][1], 2);
  assert.deepEqual(restoreState(next), next);
  assert.throws(() => restoreState({ ...next, rounds: [[0, 0, 0, 0]] }));
});

test('首页可用锄大地和大老二搜索工具', () => {
  for (const query of ['锄大地', '大老二', '计分']) {
    assert.deepEqual(filterTools(tools, query).map((tool) => tool.id), ['big-two']);
  }
});

test('新名称限制一个字，旧版多字玩家与历史仍可读取', () => {
  const state = createState();
  const draft = ['陈', '王', '李', '张'].map((name, index) => ({ name, index }));
  assert.deepEqual(updatePlayers(state, draft).players, ['陈', '王', '李', '张']);
  for (const name of ['', '  ', '小陈']) assert.throws(() => updatePlayers(state, [{ index: 0, name }, ...draft.slice(1)]));
  const legacy = { ...state, players: ['玩家1', '小陈', '小王', '小李'], rounds: [[0, 1, 2, 3]] };
  assert.deepEqual(restoreState(archiveSession(legacy, 1000)).history[0].players, legacy.players);
});

test('填写三人分数时仅补唯一空白为零，仍严格校验赢家和分值', () => {
  for (let index = 0; index < 4; index += 1) {
    const input = ['1', '2', '3', '4'];
    input[index] = '';
    assert.equal(parseRoundInput(input)[index], 0);
    assert.equal(input[index], '');
  }
  for (const input of [['', '', '2', '3'], ['', '0', '2', '3'], ['', '53', '2', '3'], [null, '1', '2', '3']]) assert.throws(() => parseRoundInput(input));
  assert.throws(() => restoreState({ ...createState(), rounds: [['', 1, 2, 3]] }));
});

test('调整玩家顺序和名称时分数跟随原玩家，历史快照保持不变', () => {
  const state = archiveSession({ ...createState(), rounds: [[0, 1, 2, 3]] }, 1000);
  state.rounds = [[1, 0, 3, 4], [5, 6, 0, 8]];
  const original = structuredClone(state);
  const next = updatePlayers(state, [{ index: 2, name: ' 陈 ' }, { index: 0, name: '王' }, { index: 3, name: '李' }, { index: 1, name: '张' }]);
  assert.deepEqual(next.players, ['陈', '王', '李', '张']);
  assert.deepEqual(next.rounds, [[3, 1, 4, 0], [0, 5, 8, 6]]);
  assert.deepEqual(next.history, original.history);
  assert.deepEqual(state, original);
  assert.deepEqual(summarize(next.rounds).totals, [3, 6, 12, 6]);
  assert.throws(() => updatePlayers(state, [0, 0, 2, 3].map((index) => ({ index, name: '玩家' }))));
  assert.throws(() => updatePlayers(state, [0, 1, 2, 3].map((index) => ({ index, name: '' }))));
});
