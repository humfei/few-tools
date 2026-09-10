const STORAGE_KEY = 'few-tools:big-two:v1';

function createState() {
  return { version: 1, players: ['1', '2', '3', '4'], rounds: [], history: [] };
}

function parseRound(values) {
  if (!Array.isArray(values) || values.length !== 4) throw new Error('请填写四位玩家的剩余分');
  const counts = values.map((value) => {
    if (typeof value !== 'number' && typeof value !== 'string') throw new Error('剩余分须为 0–52 的整数');
    const text = String(value).trim();
    if (!/^\d+$/.test(text)) throw new Error('请完整填写，出完者填 0');
    const number = Number(text);
    if (!Number.isInteger(number) || number > 52) throw new Error('剩余分须为 0–52 的整数');
    return number;
  });
  if (counts.filter((value) => value === 0).length !== 1) throw new Error('每轮须恰好一人出完，填 0');
  return counts;
}

function summarize(rounds) {
  const totals = [0, 0, 0, 0];
  const scores = [0, 0, 0, 0];
  rounds.forEach((round) => {
    const counts = parseRound(round);
    const sum = counts.reduce((total, value) => total + value, 0);
    counts.forEach((value, index) => {
      totals[index] += value;
      scores[index] += sum - value * 4;
    });
  });
  return { totals, scores };
}

function parseRoundInput(values) {
  if (!Array.isArray(values) || values.length !== 4) throw new Error('请填写四位玩家的剩余分');
  const blanks = values.filter((value) => typeof value === 'string' && !value.trim()).length;
  return parseRound(blanks === 1 ? values.map((value) => typeof value === 'string' && !value.trim() ? 0 : value) : values);
}

function updatePlayers(state, draft) {
  if (!Array.isArray(draft) || draft.length !== 4 || new Set(draft.map((item) => item.index)).size !== 4 || draft.some((item) => !Number.isInteger(item.index) || item.index < 0 || item.index > 3)) throw new Error('玩家顺序无效');
  const players = draft.map((item) => typeof item.name === 'string' ? item.name.trim() : '');
  if (players.some((name) => Array.from(name).length !== 1)) throw new Error('每位玩家的名称只能填写一个字');
  return { ...state, players, rounds: state.rounds.map((round) => draft.map((item) => round[item.index])) };
}

function validPlayers(players) {
  return Array.isArray(players) && players.length === 4 && players.every((name) => typeof name === 'string' && name.trim() && name.length <= 12);
}

function restoreState(value) {
  if (!value || value.version !== 1 || !validPlayers(value.players) || !Array.isArray(value.rounds) || !Array.isArray(value.history)) {
    throw new Error('本地记录格式异常，未覆盖原记录');
  }
  const history = value.history.map((session) => {
    if (!session || typeof session.id !== 'string' || !Number.isFinite(session.time) || !validPlayers(session.players) || !Array.isArray(session.rounds) || !session.rounds.length) {
      throw new Error('历史记录格式异常，未覆盖原记录');
    }
    return { id: session.id, time: session.time, players: session.players.slice(), rounds: session.rounds.map(parseRound) };
  });
  return { version: 1, players: value.players.slice(), rounds: value.rounds.map(parseRound), history };
}

function archiveSession(state, time = Date.now()) {
  if (!state.rounds.length) throw new Error('请先记录一轮');
  const session = {
    id: `${time}-${state.history.length}`,
    time,
    players: state.players.slice(),
    rounds: state.rounds.map((round) => round.slice()),
  };
  return { ...state, rounds: [], history: [session, ...state.history] };
}

module.exports = { STORAGE_KEY, createState, parseRound, parseRoundInput, updatePlayers, summarize, restoreState, archiveSession };
