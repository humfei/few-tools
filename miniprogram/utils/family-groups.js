const GROUP_NAMES = ['青松组', '晴川组', '云杉组', '山岚组', '清风组', '明月组', '竹影组', '星河组', '远山组', '听雨组', '溪桥组', '海棠组', '白鹭组', '朝露组', '秋水组', '春山组', '暖阳组', '流云组', '松涛组', '望舒组'];
// 仅推荐温和、日常的名称；旧账本中的自定义组名仍保持原样。
const GROUP_STYLES = [
  { name: '可爱动物', names: ['小鹿队', '熊猫队', '白兔队', '海豚队', '企鹅队', '松鼠队', '小熊队', '白鲸队', '海獭队', '玉兔队', '云雀队', '天鹅队', '燕子队', '喜鹊队', '金丝雀队', '雪兔队', '小马队', '长颈鹿队', '考拉队', '小象队'] },
  { name: '美味食物', names: ['汤圆队', '年糕队', '蜜桃队', '甜橙队', '草莓队', '樱桃队', '蛋挞队', '奶茶队', '布丁队', '曲奇队', '桂花糕队', '蜂蜜队', '红枣队', '莲子队', '银耳队', '糯米队', '燕麦队', '牛奶队', '可可队', '巧克力队'] },
];
// 按家庭标识稳定排序，同一份账本在编辑、结算和分享中使用同一套颜色。
const COLORS = ['#bb6542', '#497c69', '#547ea0', '#a17b35', '#8b638d', '#438a8b', '#ad6673', '#777e3f', '#86684d', '#626c9c', '#c18452', '#4b8760', '#47718c', '#9b8750', '#976f80', '#537e7e', '#ab735f', '#73845d', '#8a7465', '#7671a2'];

function groupOrder(a, b) {
  if (GROUP_NAMES.includes(a) && GROUP_NAMES.includes(b)) return GROUP_NAMES.indexOf(a) - GROUP_NAMES.indexOf(b);
  const left = /^家庭(\d+)$/.exec(a);
  const right = /^家庭(\d+)$/.exec(b);
  if (left && right) return Number(left[1]) - Number(right[1]);
  return a < b ? -1 : a > b ? 1 : 0;
}

function buildGroups(draft, extra = []) {
  const names = [...new Set([...extra, ...draft.map((item) => item.family)].filter(Boolean))];
  const slots = new Map();
  const used = new Set();
  const assign = (name, preferred) => {
    let slot = preferred;
    for (let offset = 0; offset < COLORS.length && used.has(slot); offset += 1) slot = (slot + 1) % COLORS.length;
    used.add(slot); slots.set(name, slot);
  };
  names.slice().sort(groupOrder).filter((name) => GROUP_NAMES.includes(name)).forEach((name) => assign(name, GROUP_NAMES.indexOf(name)));
  names.slice().sort(groupOrder).filter((name) => /^家庭\d+$/.test(name)).forEach((name) => assign(name, (Number(name.slice(2)) - 1 + COLORS.length) % COLORS.length));
  names.slice().sort(groupOrder).filter((name) => !slots.has(name)).forEach((name) => assign(name, Array.from(name).reduce((sum, char) => sum + char.codePointAt(0), 0) % COLORS.length));
  return names.map((name) => ({ name, color: COLORS[slots.get(name)], members: draft.map((item, memberIndex) => ({ ...item, index: memberIndex })).filter((item) => item.family === name) }));
}

function nextGroupName(names, style = 0) {
  const pool = (GROUP_STYLES[style] || GROUP_STYLES[0]).names;
  const preset = pool.find((name) => !names.includes(name));
  if (preset) return preset;
  let index = 1;
  while (names.includes(`${pool[0]}${index}`)) index += 1;
  return `${pool[0]}${index}`;
}

function assignGroup(draft, index, family, groups) {
  if (!Number.isInteger(index) || !draft[index] || !groups.some((group) => group.name === family)) return draft;
  return draft.map((item, position) => position === index ? { ...item, family } : { ...item });
}

function hitGroup(rects, board, x, y) {
  if (!board || x < board.left || x > board.right || y < board.top || y > board.bottom) return '';
  const target = rects.find((rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
  return target ? target.dataset.family : '';
}

module.exports = { buildGroups, nextGroupName, assignGroup, hitGroup, GROUP_STYLES };
