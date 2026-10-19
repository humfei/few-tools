const fs = require('node:fs');
const path = require('node:path');
// 云函数部署目录需自包含；同步唯一的账本校验和分摊逻辑。
const root = path.resolve(__dirname, '..');
fs.copyFileSync(path.join(root, 'miniprogram/utils/aa-ledger.js'), path.join(root, 'cloudfunctions/aaLedger/ledger.js'));
console.log('云函数账本逻辑已同步');
