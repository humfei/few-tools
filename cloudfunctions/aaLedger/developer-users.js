const crypto = require('node:crypto');
const { profileView } = require('./profile');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const fail = message => { throw Object.assign(new Error(message), { code: 'INVALID' }); };
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const signature = rows => hash(JSON.stringify(stable(rows.map(row => [row._id, row]).sort((a, b) => a[0].localeCompare(b[0])))));
const owns = (id, user) => id === `owner_${user}` || id.startsWith(`book_${user}_`);

async function scan(db) {
  const rows = [];
  for (let offset = 0; offset < 5000; offset += 100) {
    const result = await db.collection('aa_data').where({}).skip(offset).limit(100).get();
    rows.push(...result.data);
    if (result.data.length < 100) return rows;
  }
  fail('数据量较大，请联系维护人员处理，未执行清除');
}

function affected(rows, user) {
  const owned = new Set(rows.filter(row => owns(row._id, user)).map(row => row._id));
  return rows.filter(row => owned.has(row._id) || row._id === `profile_${user}` || row._id === `catalog_${user}` ||
    (row.ownerId && owned.has(row.ownerId)));
}

async function developerUsers(db, cloud, event, context) {
  const user = hash(context.OPENID);
  if (event.userId !== undefined && event.userId !== user) fail('只能重置本人资料');
  const rows = await scan(db);
  const targets = affected(rows, user);
  const profile = rows.find(row => row._id === `profile_${user}`) || {};
  if (event.action === 'developerUserPreview') {
    let view = { nickname: profile.nickname || '', avatar: '' };
    try { view = await profileView(profile, cloud); } catch (_) { /* 临时头像不可用不影响核对。 */ }
    return { userId: user, ...view, fingerprint: signature(targets),
      ownBooks: targets.filter(row => owns(row._id, user) && row.ledger && !row.deleted).map(row => ({ id: row._id, title: row.ledger.title })),
      records: targets.length, hasAvatarFile: !!profile.avatarFile };
  }
  if (event.action !== 'developerUserReset' || event.confirmation !== '清除全部资料') fail('请核对资料并确认清除');
  if (signature(targets) !== event.fingerprint) fail('用户数据已变化，请重新查看后确认');
  if (targets.length > 80) fail('关联数据较多，请联系维护人员处理，未执行清除');
  // 全部记录在同一事务内核对并更新，避免账目正在修改时使用旧快照覆盖。
  await db.runTransaction(async tx => {
    const current = [];
    for (const row of targets) {
      const result = await tx.collection('aa_data').doc(row._id).get();
      current.push({ ...result.data, _id: row._id });
    }
    if (signature(current) !== event.fingerprint) fail('用户数据已变化，请重新查看后确认');
    for (const row of current) {
      const doc = tx.collection('aa_data').doc(row._id);
      if (owns(row._id, user)) {
        await doc.set({ data: { deleted: true, ledger: null, shareToken: '', revision: (row.revision || 0) + 1, updatedAt: Date.now() } });
      } else if (row._id === `profile_${user}`) {
        await doc.set({ data: { nickname: '', avatarFile: '', resetAt: Date.now(), updatedAt: Date.now() } });
      } else {
        await doc.remove();
      }
    }
  });
  let avatarCleanupPending = false;
  if (profile.avatarFile) {
    try {
      const result = await cloud.deleteFile({ fileList: [profile.avatarFile] });
      avatarCleanupPending = !result.fileList || result.fileList.some(file => file.status !== 0);
    } catch (_) { avatarCleanupPending = true; }
  }
  return { changed: targets.length, avatarCleanupPending };
}

module.exports = { developerUsers };
