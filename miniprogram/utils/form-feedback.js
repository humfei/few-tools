// 提交校验失败时保留草稿，用屏幕中央的轻提示反馈，不依赖页面滚动位置。
function formFeedback(api, page, patch) {
  page.setData(patch);
  const entry = Object.entries(patch).find(([key, value]) => /error$/i.test(key) && typeof value === 'string' && value);
  if (entry && api.showToast) api.showToast({ title: entry[1], icon: 'none', duration: 3000, mask: false });
}

module.exports = { formFeedback };
