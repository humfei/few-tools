const fs = require('node:fs');
const path = require('node:path');

function nextBuild(version, builds) {
  if (builds.some(value => !Number.isSafeInteger(value) || value < 0)) {
    throw new Error('编译号无效，请检查 build-info.json');
  }
  const build = Math.max(0, ...builds) + 1;
  if (!Number.isSafeInteger(build)) throw new Error('编译号超出范围');
  return { version, build };
}

function bumpBuild(root) {
  const targets = ['miniprogram/config/build-info.json', 'cloudfunctions/aaLedger/build-info.json']
    .map(file => path.join(root, file));
  const builds = targets.map(file => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).build : 0);
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const info = nextBuild(version, builds);
  targets.forEach(file => {
    fs.writeFileSync(file, `${JSON.stringify(info, null, 2)}\n`);
    fs.writeFileSync(file.replace(/\.json$/, '.js'), `// 由 scripts/bump-build.js 自动生成。\nmodule.exports = ${JSON.stringify(info, null, 2)};\n`);
  });
  console.info(`[编译 v${info.version} #${info.build}] 编译号已更新`);
  return info;
}

if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  require('./configure').configure(root);
  bumpBuild(root);
}
module.exports = { nextBuild, bumpBuild };
