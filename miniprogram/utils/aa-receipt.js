// 与页面共享账目数据，以独立排版生成完整结算图片。
function receiptLayout(data, measure) {
  const lines = [];
  const blocks = [];
  const ink = '#373b34';
  const muted = '#887e70';
  const accent = '#b94f2b';
  const rect = (x, y, width, height, color) => blocks.push({ x, y, width, height, color });
  const text = (value, x, y, width, size = 26, color = ink, align = 'left', weight = 'normal') => {
    let part = '';
    const chunks = [];
    for (const character of String(value)) {
      if (part && measure(part + character, size, weight) > width) { chunks.push(part); part = ''; }
      part += character;
    }
    chunks.push(part);
    chunks.forEach((chunk, i) => lines.push({ text: chunk, x, y: y + i * (size + 10), width, size, color, align, weight }));
    return chunks.length * (size + 10);
  };
  text('结算单', 40, 44, 300, 26, muted);
  let y = 94;
  y += text(data.title, 40, y, 670, 40, ink, 'left', 'bold') + 22;
  const amountHeight = text(`¥ ${data.total}`, 68, y + 56, 614, 58, accent, 'left', 'bold');
  const heroHeight = 100 + amountHeight;
  rect(40, y, 670, heroHeight, '#f2eadc');
  text('共同支出', 68, y + 22, 220, 24, muted);
  text(`${data.expenses.length} 笔 · ${data.settlementMode === 'family' ? '分组 AA' : '个人 AA'}`, 682, y + 24, 320, 23, muted, 'right');
  y += heroHeight + 38;
  y += 12;
  text('转账建议', 40, y, 300, 30, ink, 'left', 'bold');
  y += 54;
  for (const item of data.transfers) {
    const start = y;
    const namesHeight = text(`${item.from} → ${item.to}`, 68, y + 24, 360, 27, ink, 'left', 'bold');
    const amountHeight = text(`¥${item.amount}`, 682, y + 24, 218, 30, accent, 'right', 'bold');
    const height = Math.max(namesHeight, amountHeight) + 48;
    rect(40, start, 670, height, '#f2eadc');
    rect(40, start, 4, height, item.fromColor || accent);
    y += height + 14;
  }
  if (!data.transfers.length) {
    rect(40, y, 670, 84, '#eef0e7');
    text('账目已平，无需转账', 68, y + 26, 610, 26, '#56705a');
    y += 100;
  }
  y += 22;
  text('分摊明细', 40, y, 300, 30, ink, 'left', 'bold');
  text('金额 / 元', 710, y + 4, 160, 22, muted, 'right');
  y += 52;
  rect(40, y, 670, 48, '#eeeee6');
  text(data.settlementMode === 'family' ? '组别' : '成员', 60, y + 10, 250, 23, muted);
  text('垫付', 492, y + 10, 150, 23, muted, 'right');
  text('分摊', 690, y + 10, 160, 23, muted, 'right');
  y += 66;
  for (const row of data.visibleRows) {
    if (row.color) rect(60, y + 7, 7, 26, row.color);
    const nameHeight = text(row.name, row.color ? 80 : 60, y, 230, 28, ink, 'left', 'bold');
    const paidHeight = text(row.paid, 492, y + 2, 160, 26, ink, 'right');
    const shareHeight = text(row.share, 690, y + 2, 170, 26, ink, 'right');
    y += Math.max(nameHeight, paidHeight, shareHeight) + 6;
    if (row.people) y += text(row.people, 60, y, 630, 22, muted) + 4;
    y += text(`${row.label}  ¥${row.balance}`, 690, y, 630, 25, row.label === '已平' ? muted : row.label === '应收' ? '#497c69' : accent, 'right', 'bold');
    rect(60, y + 10, 630, 1, '#e6dfd3');
    y += 32;
  }
  if (!data.visibleRows.length) y += text('暂无结算项目', 60, y, 630, 26, muted) + 24;
  y += 16;
  rect(40, y, 670, 1, '#d8cfbf');
  text('以上为结算建议，不代表已付款', 40, y + 24, 670, 22, muted);
  return { width: 750, height: y + 100, lines, blocks };
}

async function saveReceipt(api, data) {
  const canvas = await new Promise((resolve, reject) => {
    api.createSelectorQuery().select('#receiptCanvas').fields({ node: true, size: true }).exec((result) => {
      if (result[0] && result[0].node) resolve(result[0].node);
      else reject(new Error('无法生成结算图片'));
    });
  });
  const ctx = canvas.getContext('2d');
  const layout = receiptLayout(data, (text, size, weight) => { ctx.font = `${weight} ${size}px sans-serif`; return ctx.measureText(text).width; });
  // 长账单等比缩小，避免超过移动设备画布尺寸限制，不裁掉末尾内容。
  const scale = Math.min(1, 8000 / layout.height);
  canvas.width = Math.ceil(layout.width * scale);
  canvas.height = Math.ceil(layout.height * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = '#fffdf7';
  ctx.fillRect(0, 0, layout.width, layout.height);
  layout.blocks.forEach((block) => { ctx.fillStyle = block.color; ctx.fillRect(block.x, block.y, block.width, block.height); });
  ctx.textBaseline = 'top';
  layout.lines.forEach((line) => {
    ctx.font = `${line.weight} ${line.size}px sans-serif`;
    ctx.textAlign = line.align;
    ctx.fillStyle = line.color;
    ctx.fillText(line.text, line.x, line.y);
  });
  const result = await new Promise((resolve, reject) => api.canvasToTempFilePath({ canvas, fileType: 'png', success: resolve, fail: reject }));
  await new Promise((resolve, reject) => api.saveImageToPhotosAlbum({ filePath: result.tempFilePath, success: resolve, fail: reject }));
}

function invitationTitleLines(title, measure, width = 820) {
  const lines = [];
  let line = '';
  for (const character of Array.from(title)) {
    if (line && measure(line + character) > width) { lines.push(line); line = ''; }
    line += character;
  }
  if (line) lines.push(line);
  return lines;
}

async function createInvitationCover(api, title) {
  const canvas = await new Promise((resolve, reject) => {
    api.createSelectorQuery().select('#invitationCanvas').fields({ node: true }).exec(result => {
      if (result[0] && result[0].node) resolve(result[0].node);
      else reject(new Error('邀请封面未准备好，请重试'));
    });
  });
  canvas.width = 1000; canvas.height = 800;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f4f1eb'; ctx.fillRect(0, 0, 1000, 800);
  ctx.fillStyle = '#fffdf7'; ctx.fillRect(45, 45, 910, 710);
  ctx.fillStyle = '#b94f2b'; ctx.fillRect(88, 104, 824, 5);
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#82735f'; ctx.font = '30px sans-serif';
  ctx.fillText('邀你加入账本', 88, 144);
  let size = 64;
  let lines;
  do {
    ctx.font = `bold ${size}px sans-serif`;
    lines = invitationTitleLines(title, text => ctx.measureText(text).width);
    if (lines.length <= 2) break;
    size -= 2;
  } while (size > 32);
  ctx.fillStyle = '#343831';
  lines.forEach((line, index) => ctx.fillText(line, 88, 202 + index * (size + 14)));
  ctx.fillStyle = '#e9e3d7'; ctx.fillRect(275, 394, 542, 264);
  ctx.fillStyle = '#f9f6ef'; ctx.fillRect(253, 374, 542, 264);
  const colors = ['#b94f2b', '#497c69', '#a17b35'];
  colors.forEach((color, index) => {
    const y = 431 + index * 74;
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(321, y, 14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#d4cbbc'; ctx.fillRect(365, y - 5, 210 - index * 20, 10);
    ctx.strokeStyle = color; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(670, y); ctx.lineTo(687, y + 14); ctx.lineTo(714, y - 15); ctx.stroke();
  });
  ctx.fillStyle = '#b94f2b'; ctx.beginPath(); ctx.arc(195, 513, 72, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fffdf7'; ctx.font = 'bold 45px sans-serif'; ctx.fillText('AA', 163, 487);
  ctx.fillStyle = '#82735f'; ctx.font = '26px sans-serif'; ctx.fillText('一起出发 · 一起记账', 88, 699);
  const result = await new Promise((resolve, reject) => api.canvasToTempFilePath({ canvas, fileType: 'png', success: resolve, fail: reject }));
  return result.tempFilePath;
}

module.exports = { receiptLayout, saveReceipt, invitationTitleLines, createInvitationCover };
