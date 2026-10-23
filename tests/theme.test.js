const test = require('node:test');
const assert = require('node:assert/strict');
const { withTheme, syncTheme, readTheme, suspendTheme, resumeTheme } = require('../miniprogram/utils/theme');

test('从后台恢复保留业务内容，页面间返回仍执行原刷新逻辑', () => {
  let theme = 'light';
  let refreshes = 0;
  const api = { getAppBaseInfo: () => ({ theme }) };
  const page = withTheme(api, { data: { editing: true, dialogOpen: true, draft: '午饭', scrollTop: 360 }, onShow() { refreshes++; } });
  page.setData = patch => Object.assign(page.data, patch);
  page.onLoad();
  page.onShow();
  suspendTheme([page]);
  theme = 'dark';
  syncTheme(api, [page], theme); // 主题事件可能早于返回前台。
  resumeTheme(api, [page]);
  page.onShow();
  assert.equal(refreshes, 1);
  assert.equal(page.data.themeMode, 'dark');
  assert.equal(page.data.editing, true);
  assert.equal(page.data.dialogOpen, true);
  assert.equal(page.data.draft, '午饭');
  assert.equal(page.data.scrollTop, 360);
  suspendTheme([page]);
  resumeTheme(api, [page]);
  page.onShow();
  assert.equal(refreshes, 1);
  page.onShow(); // 页面间正常返回不受影响。
  assert.equal(refreshes, 2);
});

test('前后台切换同步主题，保留表单草稿及原页面生命周期', async () => {
  let theme = 'light';
  const navigation = [];
  const api = { getAppBaseInfo: () => ({ theme }), setNavigationBarColor: value => navigation.push(value) };
  let shows = 0;
  const page = withTheme(api, { data: { draft: '未保存的内容' }, async onLoad(options) { this.options = options; return 'loaded'; }, onShow() { shows++; return 'shown'; } });
  page.setData = patch => Object.assign(page.data, patch);
  assert.equal(await page.onLoad({ id: 'book' }), 'loaded');
  assert.equal(page.data.themeMode, 'light');
  theme = 'dark';
  assert.equal(page.onShow(), 'shown');
  assert.equal(page.data.themeMode, 'dark');
  assert.match(page.data.themeStyle, /--theme-modal-surface:#36322c/);
  assert.match(page.data.themeStyle, /--theme-transfer-surface:#51483c/);
  theme = 'light';
  page.onShow();
  assert.equal(page.data.draft, '未保存的内容');
  assert.match(page.data.themeStyle, /--night-surface:initial/);
  assert.equal(navigation.at(-1).frontColor, '#000000');
  assert.equal(shows, 2);
});

test('主题事件同步整个页面栈，重复事件不重绘，接口不可用时保留现有主题', () => {
  let writes = 0;
  const pages = [0, 1].map(() => ({ data: {}, setData(patch) { writes++; Object.assign(this.data, patch); } }));
  syncTheme({}, pages, 'dark');
  assert.equal(writes, 2);
  syncTheme({}, pages, 'dark');
  syncTheme({}, pages);
  assert.equal(writes, 2);
  syncTheme({}, pages, 'light');
  assert.equal(writes, 4);
  assert.ok(pages.every(page => page.data.themeMode === 'light'));
  assert.equal(readTheme({ getAppBaseInfo() { throw new Error('旧版'); }, getSystemInfoSync: () => ({ theme: 'dark' }) }), 'dark');
});

for (const pageFirst of [false, true]) {
  test(`返回前台主题信息滞后且${pageFirst ? '页面' : '应用'}先显示时不会重新加载`, () => {
    let theme = 'light';
    let loads = 0;
    const api = { getAppBaseInfo: () => ({ theme }) };
    const page = withTheme(api, {
      data: { dialogOpen: true, draft: '尚未保存', scrollTop: 420 },
      onShow() { loads++; this.setData({ loading: true }); },
    });
    page.setData = patch => Object.assign(page.data, patch);
    page.onLoad();
    page.onShow();
    page.setData({ loading: false });
    suspendTheme([page]);
    if (pageFirst) { page.onShow(); resumeTheme(api, [page]); }
    else { resumeTheme(api, [page]); page.onShow(); }
    // 返回时接口仍给出旧主题，随后才收到主题事件。
    theme = 'dark';
    syncTheme(api, [page], theme);
    assert.equal(loads, 1);
    assert.equal(page.data.loading, false);
    assert.equal(page.data.themeMode, 'dark');
    assert.equal(page.data.dialogOpen, true);
    assert.equal(page.data.draft, '尚未保存');
    assert.equal(page.data.scrollTop, 420);
    page.onShow();
    assert.equal(loads, 2);
  });
}

test('后台恢复标记不会影响新打开页面的首次加载', () => {
  const api = { getAppBaseInfo: () => ({ theme: 'dark' }) };
  let shows = 0;
  const makePage = () => {
    const page = withTheme(api, { data: {}, onShow() { shows++; } });
    page.setData = patch => Object.assign(page.data, patch);
    page.onLoad();
    return page;
  };
  const previous = makePage();
  suspendTheme([previous]);
  const next = makePage();
  resumeTheme(api, [previous, next]);
  next.onShow();
  assert.equal(shows, 1);
});
