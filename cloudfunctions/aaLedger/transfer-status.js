const crypto = require('node:crypto');
const { summarize } = require('./ledger');
const { shareMemberIndices, shareLedger } = require('./share-ledger');

function plan(ledger) {
  if (!ledger) return [];
  const result = summarize(ledger);
  return result.transfers.map(item => ({ from: result.accounts[item.from].representative || result.accounts[item.from].name, to: result.accounts[item.to].representative || result.accounts[item.to].name, cents: item.cents }));
}
function signature(ledger) {
  return crypto.createHash('sha256').update(JSON.stringify(plan(ledger))).digest('hex');
}
function statusView(state, displayed = state.ledger, actorName) {
  const key = signature(state.ledger);
  const saved = state.transferStatus || {};
  const original = plan(state.ledger);
  const sourceMembers = state.ledger ? state.ledger.members : [];
  const displayMembers = displayed ? displayed.members : [];
  const redacted = state.ledger && JSON.stringify(displayMembers) !== JSON.stringify(sourceMembers) && JSON.stringify(displayMembers) === JSON.stringify(shareLedger(state.ledger).members);
  const members = redacted && state.ledger ? shareMemberIndices(state.ledger) : sourceMembers.map((_, i) => i);
  const originalName = name => redacted ? sourceMembers[members[displayMembers.indexOf(name)]] : name;
  const indices = plan(displayed).map(item => original.findIndex(row => row.from === originalName(item.from) && row.to === originalName(item.to) && row.cents === item.cents));
  return { key, version: saved.version || 0, paid: indices.map(index => index >= 0 && saved.key === key && (saved.paid || []).includes(index)),
    ...(actorName !== undefined ? { indices, editable: indices.map(index => index >= 0 && [original[index].from, original[index].to].includes(actorName)) } : {}) };
}
function resetChangedPlan(previous, next) {
  if (signature(previous.ledger) !== signature(next.ledger)) next.transferStatus = { version: ((previous.transferStatus || {}).version || 0) + 1, paid: [] };
}
module.exports = { plan, signature, statusView, resetChangedPlan };
