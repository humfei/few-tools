const fs = require('node:fs');
const path = require('node:path');

function configure(root) {
  const local = path.join(root, 'config.local.json');
  if (!fs.existsSync(local)) throw new Error('请复制 config.example.json 为 config.local.json，填写自己的配置后运行 npm run configure。');
  const config = JSON.parse(fs.readFileSync(local, 'utf8'));
  if (!/^wx[a-f0-9]{16}$/.test(config.appid) || typeof config.env !== 'string' || !config.env.trim() || typeof config.filingNumber !== 'string') {
    throw new Error('本地配置无效，请检查 appid、env 和 filingNumber。');
  }
  const write = (file, text) => {
    const target = path.join(root, file);
    if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== text) fs.writeFileSync(target, text);
  };
  const project = JSON.parse(fs.readFileSync(path.join(root, 'project.config.example.json'), 'utf8'));
  project.appid = config.appid;
  write('project.config.json', JSON.stringify(project, null, 2) + '\n');
  write('miniprogram/config/deployment.js', `// 本地生成，请勿提交。\nmodule.exports = ${JSON.stringify({ env: config.env, filingNumber: config.filingNumber }, null, 2)};\n`);
  write('cloudfunctions/aaLedger/deployment.js', `// 本地生成，请勿提交。\nmodule.exports = ${JSON.stringify({ appid: config.appid }, null, 2)};\n`);
}

if (require.main === module) configure(path.resolve(__dirname, '..'));
module.exports = { configure };
