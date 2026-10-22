const crypto = require('node:crypto');

function invalid(message) { throw Object.assign(new Error(message), { code: 'INVALID' }); }

async function readProfile(db, id) {
  try { return (await db.collection('aa_data').doc(`profile_${id}`).get()).data || {}; }
  catch (error) {
    if (error.code === 'DOCUMENT_NOT_FOUND' || /document.*(?:not exist|not found)/i.test(error.errMsg || error.message || '')) return {};
    throw error;
  }
}

// 身份只取自云函数上下文；旧账号再次使用时自动补齐，不能从哈希反推。
async function ensureProfileIdentity(db, openid) {
  const id = crypto.createHash('sha256').update(openid).digest('hex');
  if ((await readProfile(db, id)).openid === openid) return;
  await db.runTransaction(async tx => {
    const profile = await readProfile(tx, id);
    if (profile.openid === openid) return;
    const next = { ...profile, openid };
    delete next._id;
    await tx.collection('aa_data').doc(`profile_${id}`).set({ data: next });
  });
}

async function profileView(profile, cloud) {
  let avatar = '';
  if (profile.avatarFile && cloud && cloud.getTempFileURL) {
    const result = await cloud.getTempFileURL({ fileList: [profile.avatarFile] });
    const file = result.fileList && result.fileList[0];
    if (file && file.tempFileURL) avatar = file.tempFileURL;
  }
  return { nickname: profile.nickname || '', avatar, ...(profile.resetAt ? { resetAt: profile.resetAt } : {}) };
}

async function saveProfile(db, id, event, cloud) {
  const nickname = typeof event.nickname === 'string' ? event.nickname.trim() : '';
  if (!nickname || nickname.length > 10) invalid('昵称请填写 1–10 字');
  let avatarFile;
  if (event.avatarData !== undefined) {
    if (typeof event.avatarData !== 'string' || event.avatarData.length > 360000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(event.avatarData)) invalid('头像文件无效，请重新选择');
    const buffer = Buffer.from(event.avatarData, 'base64');
    const jpeg = buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
    const png = buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if ((!jpeg && !png) || buffer.length > 256 * 1024) invalid('请选择小于 256 KB 的 JPG 或 PNG 头像');
    if (!cloud || !cloud.uploadFile) invalid('头像暂时无法保存，请稍后再试');
    const digest = crypto.createHash('sha256').update(buffer).digest('hex');
    const uploaded = await cloud.uploadFile({ cloudPath: `avatars/${id}/${digest}.${jpeg ? 'jpg' : 'png'}`, fileContent: buffer });
    avatarFile = uploaded.fileID;
    if (!avatarFile) throw new Error('avatar upload failed');
  }
  const saved = await db.runTransaction(async (tx) => {
    const previous = await readProfile(tx, id);
    const profile = { nickname, avatarFile: avatarFile || previous.avatarFile || '', updatedAt: Date.now(), ...(previous.resetAt ? { resetAt: previous.resetAt } : {}), ...(previous.openid ? { openid: previous.openid } : {}) };
    await tx.collection('aa_data').doc(`profile_${id}`).set({ data: profile });
    return profile;
  });
  return profileView(saved, cloud);
}

async function memberAvatars(db, state, hidden, cloud) {
  if (!cloud || !cloud.getTempFileURL) return {};
  const entries = Object.entries(state.claims || {}).filter(([, claim]) => claim.status === 'confirmed').map(([id, claim]) => [id, claim.index]);
  const match = /^(?:book|owner)_([a-f0-9]{64})/.exec(state._id || '');
  if (match && Number.isInteger(state.creatorIndex)) entries.push([match[1], state.creatorIndex]);
  const avatars = {};
  try {
    const profiles = await Promise.all(entries.filter(([, index]) => !hidden.includes(index)).map(async ([id, index]) => ({ index, ...(await readProfile(db, id)) })));
    const files = [...new Set(profiles.map((item) => item.avatarFile).filter(Boolean))];
    if (!files.length) return avatars;
    const result = await cloud.getTempFileURL({ fileList: files });
    for (const profile of profiles) {
      const file = result.fileList.find((item) => item.fileID === profile.avatarFile);
      if (file && file.tempFileURL) avatars[profile.index] = file.tempFileURL;
    }
  } catch (error) { /* 头像暂不可用时显示姓名头像，不阻断账目读取。 */ }
  return avatars;
}

module.exports = { readProfile, profileView, saveProfile, memberAvatars, ensureProfileIdentity };
