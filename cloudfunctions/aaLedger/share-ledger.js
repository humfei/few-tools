const { restoreLedger } = require('./ledger');

function shareMemberIndices(source) {
  const invited = new Set(source.freeMembers || []);
  const representatives = source.settlementMode === 'family'
    ? source.familyRepresentatives || [...new Set(source.familyNames)].map(name => source.familyNames.indexOf(name)) : [];
  const payers = new Set(source.expenses.map(expense => expense.payer));
  return source.members.map((_, i) => i).filter(i => !invited.has(i) || payers.has(i) || representatives.includes(i));
}

// 分享使用独立的数据副本。受邀成员的真实姓名不会返回小程序端。
function shareLedger(value) {
  const source = restoreLedger(value);
  const invited = new Set(source.freeMembers || []);
  if (!invited.size) return source;
  const privateNames = [...invited].map((i) => source.members[i]).sort((a, b) => b.length - a.length);
  const redact = (text) => privateNames.reduce((result, name) => result.split(name).join('同行'), text);
  const representatives = source.settlementMode === 'family'
    ? source.familyRepresentatives || [...new Set(source.familyNames)].map((name) => source.familyNames.indexOf(name)) : [];
  const payers = new Set(source.expenses.map((expense) => expense.payer));
  const indices = source.members.map((_, i) => i).filter((i) => !invited.has(i) || payers.has(i) || representatives.includes(i));
  const used = new Set(source.members.filter((_, i) => !invited.has(i)));
  const anonymous = (base) => {
    let name = base;
    let n = 1;
    while (used.has(name)) name = `${base}${n++}`;
    used.add(name);
    return name;
  };
  const members = indices.map((i) => invited.has(i) ? anonymous(payers.has(i) ? '代垫记录' : '本组负责人') : source.members[i]);
  const freeMembers = indices.flatMap((i, index) => invited.has(i) ? [index] : []);
  const familyLabels = new Map();
  (source.familyNames || []).forEach((name) => {
    if (!familyLabels.has(name)) {
      let label = redact(name).slice(0, 10);
      let suffix = 1;
      while ([...familyLabels.values()].includes(label)) label = redact(name).slice(0, 9) + suffix++;
      familyLabels.set(name, label);
    }
  });
  const familyNames = source.familyNames ? indices.map((i) => familyLabels.get(source.familyNames[i])) : undefined;
  // 账本校验要求至少两项；无费用的占位不会出现在分享展示中。
  if (members.length < 2) {
    freeMembers.push(members.length);
    members.push(anonymous('其他记录'));
    if (familyNames) familyNames.push(familyNames[0]);
  }
  const result = { version: 1, title: redact(source.title).slice(0, 24), members, freeMembers,
    expenses: source.expenses.map((expense) => ({ ...expense, note: redact(expense.note).slice(0, 40), payer: indices.indexOf(expense.payer),
      participants: expense.participants.filter((i) => !invited.has(i)).map((i) => indices.indexOf(i)) })) };
  if (source.settlementMode) result.settlementMode = source.settlementMode;
  if (familyNames) result.familyNames = familyNames;
  if (source.settlementMode === 'family') result.familyRepresentatives = representatives.filter((i) => indices.includes(i)).map((i) => indices.indexOf(i));
  return restoreLedger(result);
}

module.exports = { shareLedger, shareMemberIndices };
