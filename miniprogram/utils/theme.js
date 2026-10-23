const palettes = require('../config/theme-colors');

function readTheme(api) {
  for (const method of ['getAppBaseInfo', 'getSystemInfoSync']) {
    try {
      const theme = api[method] && api[method]().theme;
      if (theme === 'light' || theme === 'dark') return theme;
    } catch (_) { /* 旧版本接口不可用时尝试兼容接口。 */ }
  }
  return null;
}

function applyTheme(page, theme) {
  if (!palettes[theme] || page.data.themeMode === theme) return;
  const themeStyle = Object.entries(palettes[theme]).map(([key, value]) => `${key}:${value}`).join(';') + ';';
  page.setData({ themeMode: theme, themeStyle });
}

function syncTheme(api, pages, theme = readTheme(api)) {
  if (!palettes[theme]) return;
  pages.forEach(page => applyTheme(page, theme));
  const background = palettes[theme]['--color-background'];
  if (api.setNavigationBarColor) api.setNavigationBarColor({ frontColor: theme === 'dark' ? '#ffffff' : '#000000', backgroundColor: background });
  if (api.setBackgroundColor) api.setBackgroundColor({ backgroundColor: background, backgroundColorTop: background, backgroundColorBottom: background });
  if (api.setBackgroundTextStyle) api.setBackgroundTextStyle({ textStyle: theme === 'dark' ? 'light' : 'dark' });
}

function suspendTheme(pages) {
  const page = pages[pages.length - 1];
  // 在离开前标记，不依赖主题事件、App.onShow 和 Page.onShow 的先后顺序。
  // 恢复已有页面时保留内容；页面间返回及主动刷新仍走原有业务逻辑。
  if (page) page.preserveBackgroundResume = true;
}

function resumeTheme(api, pages) {
  syncTheme(api, pages);
}

function withTheme(api, definition) {
  const { onLoad, onShow } = definition;
  return {
    ...definition,
    data: { ...definition.data, themeMode: '', themeStyle: '' },
    onLoad(...args) {
      applyTheme(this, readTheme(api));
      return onLoad && onLoad.apply(this, args);
    },
    onShow(...args) {
      syncTheme(api, [this]);
      const skipRefresh = this.preserveBackgroundResume;
      this.preserveBackgroundResume = false;
      if (skipRefresh) return;
      return onShow && onShow.apply(this, args);
    },
  };
}

module.exports = { readTheme, applyTheme, syncTheme, suspendTheme, resumeTheme, withTheme };
