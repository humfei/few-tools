// 只保留微信生命周期提供的最近一次入口，不保存到本地存储。
let latestEntry = null;

function rememberEntry(entry) {
  latestEntry = entry || null;
}

function readOptions(wx, name) {
  try { return typeof wx[name] === 'function' ? wx[name]() || {} : {}; }
  catch (error) { return {}; }
}

function invitationTicket(wx, token) {
  const current = readOptions(wx, 'getEnterOptionsSync');
  const matches = entry => entry && entry.shareTicket && (!entry.query || entry.query.share === token);
  if (matches(current)) return current.shareTicket;
  if (matches(latestEntry)) return latestEntry.shareTicket;
  // 已有明确的新入口时，不回退到上次冷启动的卡片。
  if (latestEntry || (current.query && Object.keys(current.query).length)) return '';
  const launch = readOptions(wx, 'getLaunchOptionsSync');
  return matches(launch) && launch.query && launch.query.share === token ? launch.shareTicket : '';
}

module.exports = { rememberEntry, invitationTicket };
