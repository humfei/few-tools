const GROUP_NAMES = ['青松组', '晴川组', '云杉组', '山岚组', '清风组', '明月组', '竹影组', '星河组', '远山组', '听雨组', '溪桥组', '海棠组', '白鹭组', '朝露组', '秋水组', '春山组', '暖阳组', '流云组', '松涛组', '望舒组'];
const GROUP_STYLES = [
  { name: '山水自然', names: GROUP_NAMES },
  { name: '轻松出游', names: ['慢慢走', '去吹风', '看日落', '好天气', '逛吃队', '下一站', '不赶路', '一路笑'] },
  { name: '美食小队', names: ['小笼包', '糯米团', '蛋挞队', '奶茶队', '烤串队', '火锅队', '糖葫芦', '小汤圆'] },
  { name: '可爱动物', names: ['小熊队', '海獭队', '企鹅队', '柴犬队', '小鹿队', '水豚队', '猫咪队', '白鲸队'] },
  { name: '星空宇宙', names: ['银河队', '月球队', '北斗队', '彗星队', '星云队', '极光队', '晨星队', '天琴队'] },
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
  const names = [...new Set([...extra, ...draft.map((item) => item.family)].filter(Boolean))].sort(groupOrder);
  const slots = new Map();
  const used = new Set();
  const assign = (name, preferred) => {
    let slot = preferred;
    for (let offset = 0; offset < COLORS.length && used.has(slot); offset += 1) slot = (slot + 1) % COLORS.length;
    used.add(slot); slots.set(name, slot);
  };
  names.filter((name) => GROUP_NAMES.includes(name)).forEach((name) => assign(name, GROUP_NAMES.indexOf(name)));
  names.filter((name) => /^家庭\d+$/.test(name)).forEach((name) => assign(name, (Number(name.slice(2)) - 1 + COLORS.length) % COLORS.length));
  names.filter((name) => !slots.has(name)).forEach((name) => assign(name, Array.from(name).reduce((sum, char) => sum + char.codePointAt(0), 0) % COLORS.length));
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
