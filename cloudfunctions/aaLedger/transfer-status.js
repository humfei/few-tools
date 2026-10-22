const crypto = require('node:crypto');
const { summarize } = require('./ledger');

function plan(ledger) {
  if (!ledger) return [];
  const result = summarize(ledger);
  return result.transfers.map(item => ({ from: result.accounts[item.from].representative || result.accounts[item.from].name, to: result.accounts[item.to].representative || result.accounts[item.to].name, cents: item.cents }));
}
function signature(ledger) {
  return crypto.createHash('sha256').update(JSON.stringify(plan(ledger))).digest('hex');
}
function statusView(state, displayed = state.ledger) {
  const key = signature(state.ledger);
  const saved = state.transferStatus || {};
  const original = plan(state.ledger);
  return { key, version: saved.version || 0, paid: plan(displayed).map(item => saved.key === key && (saved.paid || []).includes(original.findIndex(row => row.from === item.from && row.to === item.to && row.cents === item.cents))) };
}
function resetChangedPlan(previous, next) {
  if (signature(previous.ledger) !== signature(next.ledger)) next.transferStatus = { version: ((previous.transferStatus || {}).version || 0) + 1, paid: [] };
}
module.exports = { plan, signature, statusView, resetChangedPlan };
