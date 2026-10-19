const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');

const root = path.resolve(__dirname, '..');
const project = require('../project.config.json');
const sourceRoot = path.resolve(root, project.miniprogramRoot);

function listFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filename = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(filename) : [filename];
  });
}

function readJson(filename) {
  return JSON.parse(fs.readFileSync(filename, 'utf8'));
}

function checkEntry(filename, isComponent = false) {
  const relative = path.relative(sourceRoot, filename);
  assert(!relative.startsWith('..') && !path.isAbsolute(relative), `路径超出小程序目录：${filename}`);

  for (const extension of ['.js', '.json', '.wxml', '.wxss']) {
    assert(fs.existsSync(`${filename}${extension}`), `缺少页面或组件文件：${relative}${extension}`);
  }

  if (isComponent) {
    assert.equal(readJson(`${filename}.json`).component, true, `组件未声明 component: true：${relative}`);
  }
}

function checkProject() {
  assert.equal(project.compileType, 'miniprogram', '项目类型必须为 miniprogram。');
  assert(fs.existsSync(path.join(sourceRoot, 'app.js')), '缺少 app.js。');
  assert(fs.existsSync(path.join(sourceRoot, 'app.wxss')), '缺少 app.wxss。');

  const files = [
    ...listFiles(sourceRoot),
    ...listFiles(path.join(root, 'scripts')),
    ...listFiles(path.join(root, 'tests')),
    ...listFiles(path.join(root, 'cloudfunctions')).filter((filename) => !filename.includes(`${path.sep}node_modules${path.sep}`)),
    ...['package.json', 'project.config.json', 'README.md', 'AGENTS.md'].map((name) => path.join(root, name)),
  ];

  for (const filename of files) {
    if (!/\.(js|json|wxml|wxss|md)$/.test(filename)) {
      continue;
    }

    const source = fs.readFileSync(filename, 'utf8');
    assert(!/[\t ]+$/m.test(source), `存在行尾空白：${path.relative(root, filename)}`);
    assert(source.endsWith('\n'), `文件末尾缺少换行：${path.relative(root, filename)}`);

    if (filename.endsWith('.js')) {
      new Script(source, { filename });
    }

    if (filename.endsWith('.json')) {
      const config = readJson(filename);
      for (const componentPath of Object.values(config.usingComponents || {})) {
        const base = componentPath.startsWith('/') ? sourceRoot : path.dirname(filename);
        checkEntry(path.resolve(base, componentPath.replace(/^\//, '')), true);
      }
    }
  }

  const app = readJson(path.join(sourceRoot, 'app.json'));
  assert(Array.isArray(app.pages) && app.pages.length > 0, '至少需要一个首页路由。');
  const pages = [
    ...app.pages,
    ...(app.subPackages || []).flatMap((group) => group.pages.map((page) => `${group.root}/${page}`)),
  ];
  assert.equal(new Set(pages).size, pages.length, '页面路由不能重复。');
  pages.forEach((page) => checkEntry(path.resolve(sourceRoot, page)));
  assert(fs.existsSync(path.join(sourceRoot, app.sitemapLocation)), 'sitemapLocation 指向的文件不存在。');

  const { tools } = require('../miniprogram/config/tools');
  assert.equal(new Set(tools.map((tool) => tool.id)).size, tools.length, '工具标识不能重复。');

  for (const tool of tools) {
    assert(/^[a-z][a-z0-9-]*$/.test(tool.id), `工具标识须使用小写短横线命名：${tool.id}`);
    for (const field of ['name', 'description', 'category', 'badge', 'path']) {
      assert(typeof tool[field] === 'string' && tool[field].trim(), `${tool.id} 缺少 ${field}。`);
    }
    assert(Array.isArray(tool.keywords) && tool.keywords.every((keyword) => typeof keyword === 'string'), `${tool.id} 的 keywords 必须是字符串数组。`);
    assert(tool.path.startsWith('/') && pages.includes(tool.path.slice(1)), `工具页面未注册：${tool.path}`);
  }

  console.log(`检查通过：${pages.length} 个页面、${tools.length} 个工具；JavaScript 语法、JSON、组件引用与文件格式正常。`);
}

try {
  checkProject();
} catch (error) {
  console.error(`项目检查失败：${error.message}`);
  process.exitCode = 1;
}
