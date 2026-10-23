const { withTheme } = require('../../../utils/theme');
const { request } = require('../../../utils/aa-cloud');
const { profileMethods } = require('../../../utils/user-profile');
const { fitImage, formatBytes, compressToTarget } = require('../../../utils/image-compressor');
const { POSITIONS, validateWatermark, drawWatermark } = require('../../../utils/image-watermark');

function call(name, options) {
  return new Promise((resolve, reject) => wx[name]({ ...options, success: resolve, fail: reject }));
}

Page(withTheme(wx, {
  ...profileMethods(wx),
  data: { mode: 'compress', compressionMode: 'ratio', source: '', sourceSize: '', originalSize: 0, sourceWidth: 0, sourceHeight: 0, ratio: 50, targetKB: '', targetPresets: [100, 200, 500, 1024], result: '', resultSize: '', resultWidth: 0, resultHeight: 0, comparison: '', statusText: '', busy: false, error: '', needPermission: false },
  onLoad() {
    this.setData({ watermarkText: '', watermarkPosition: 5, watermarkPositions: ['右下', '左下', '右上', '左上', '居中', '全屏水印'], watermarkScale: 4, watermarkOpacity: 60, watermarkColor: 'white' });
  },
  onMode(event) {
    if (this.data.busy || !['compress', 'watermark'].includes(event.currentTarget.dataset.mode)) return;
    this.invalidate();
    this.update({ mode: event.currentTarget.dataset.mode, error: '', needPermission: false });
    this.schedulePreview();
  },
  onUnload() { this.closed = true; clearTimeout(this.previewTimer); this.revision = (this.revision || 0) + 1; },
  update(data) { if (!this.closed) this.setData(data); },
  invalidate() {
    this.revision = (this.revision || 0) + 1;
    clearTimeout(this.previewTimer);
    this.update({ result: '', resultSize: '', comparison: '' });
  },
  schedulePreview() {
    clearTimeout(this.previewTimer);
    if (this.closed || !this.data.source || this.data.error) return;
    if (this.data.mode === 'watermark' && !this.data.watermarkText.trim()) return;
    this.previewTimer = setTimeout(() => { this.previewPending = true; this.onCompress(); }, 300);
  },
  onCompressionMode(event) {
    const compressionMode = event.currentTarget.dataset.mode;
    if (this.saving || !['ratio', 'size'].includes(compressionMode) || compressionMode === this.data.compressionMode) return;
    this.invalidate();
    this.update({ compressionMode, error: '' });
    this.schedulePreview();
  },
  onCompression(event) {
    if (this.saving) return;
    const field = event.currentTarget.dataset.field;
    if (field !== (this.data.compressionMode === 'size' ? 'targetKB' : 'ratio')) return;
    const value = event.currentTarget.dataset.value !== undefined ? event.currentTarget.dataset.value : event.detail.value;
    this.invalidate();
    const number = Number(value);
    const invalid = !Number.isFinite(number) || number <= 0 || (field === 'ratio' ? number >= 100 : this.originalBytes && number * 1024 >= this.originalBytes);
    this.update({ [field]: value, error: invalid ? (field === 'ratio' ? '比例需大于 0、小于 100%' : '目标大小需大于 0 且小于原图') : '' });
    if (!invalid) this.schedulePreview();
  },
  onChooseSource() {
    if (this.data.busy) return;
    wx.showActionSheet({
      itemList: ['从相册选择', '从聊天选择'],
      success: ({ tapIndex }) => {
        if (this.closed || ![0, 1].includes(tapIndex)) return;
        this.onChoose({ currentTarget: { dataset: { source: tapIndex === 1 ? 'chat' : 'album' } } });
      },
    });
  },
  async onChoose(event) {
    if (this.data.busy) return;
    this.invalidate();
    this.update({ busy: true, statusText: '正在选择图片', error: '', source: '', originalSize: 0, result: '', comparison: '', cropView: null });
    try {
      if (!await this.ensureProfilePrivacy()) throw new Error(this.data.profileError || '请先同意隐私指引');
      const chat = event && event.currentTarget.dataset.source === 'chat';
      const response = chat ? await call('chooseMessageFile', { count: 1, type: 'image' }) : await call('chooseMedia', { count: 1, mediaType: ['image'], sourceType: ['album'], sizeType: ['original'] });
      if (this.closed) return;
      this.update({ statusText: '正在读取图片' });
      const file = response.tempFiles[0];
      if (!file || file.size > 20 * 1024 * 1024) throw new Error('请选择不超过 20 MB 的图片');
      const path = file.tempFilePath || file.path;
      const info = await call('getImageInfo', { src: path });
      if (!['jpeg', 'jpg', 'png'].includes(info.type.toLowerCase())) throw new Error('目前支持 JPEG、PNG 静态图片');
      if (info.width * info.height > 30000000) throw new Error('请选择不超过 3000 万像素的图片');
      if (this.closed) return;
      await this.reviewImage(path);
      if (this.closed) return;
      this.originalBytes = file.size;
      this.update({ source: path, originalSize: file.size, sourceSize: formatBytes(file.size), sourceWidth: info.width, sourceHeight: info.height, result: '', comparison: '' });
      this.update({ ratio: 50, targetKB: Number((file.size / 2048).toFixed(3)) });
    } catch (error) {
      if (!/cancel/i.test(error.errMsg || '')) this.update({ error: error.message || '读取失败，请检查相册权限或换张图片' });
    } finally { this.update({ busy: false }); this.schedulePreview(); }
  },
  onWatermark(event) {
    const field = event.currentTarget.dataset.field;
    if (!['watermarkText', 'watermarkPosition', 'watermarkScale', 'watermarkOpacity', 'watermarkColor'].includes(field)) return;
    const value = ['watermarkPosition', 'watermarkScale', 'watermarkOpacity'].includes(field) ? Number(event.detail.value) : event.detail.value;
    this.invalidate();
    this.update({ [field]: value, error: '' });
    this.schedulePreview();
  },
  canvasNode() {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery().in(this).select('#compress-canvas').fields({ node: true, size: true }).exec((results) => {
        if (results && results[0] && results[0].node) resolve(results[0].node);
        else reject(new Error('画布未准备好，请重新进入工具'));
      });
    });
  },
  async reviewImage(path) {
    try {
      this.update({ statusText: '正在准备内容检查' });
      const canvas = await this.canvasNode();
      const image = canvas.createImage();
      await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('图片读取失败')); image.src = path; });
      const size = fitImage(image.width, image.height, 750);
      canvas.width = size.width; canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size.width, size.height); ctx.drawImage(image, 0, 0, size.width, size.height);
      const thumbnail = await call('canvasToTempFilePath', { canvas, fileType: 'jpg', quality: 0.8 });
      const file = await new Promise((resolve, reject) => wx.getFileSystemManager().readFile({ filePath: thumbnail.tempFilePath, encoding: 'base64', success: resolve, fail: reject }));
      this.update({ statusText: '微信正在检查图片内容' });
      const result = await request(wx, 'checkImage', { image: file.data });
      if (!result || result.passed !== true) throw new Error('图片检查未完成，请重试');
    } catch (error) {
      this.update({ source: '', result: '', comparison: '', cropView: null, sourceSize: '', resultSize: '' });
      throw error;
    }
  },
  async onCompress() {
    if (this.data.busy || !this.data.source) return;
    clearTimeout(this.previewTimer);
    this.previewPending = false;
    const revision = this.revision || 0;
    const settings = { ...this.data };
    this.update({ busy: true, statusText: '正在读取图片', error: '', result: '', comparison: '' });
    try {
      const watermark = settings.mode === 'watermark' ? validateWatermark({ text: settings.watermarkText, position: POSITIONS[settings.watermarkPosition], scale: settings.watermarkScale, opacity: settings.watermarkOpacity, color: settings.watermarkColor }) : null;
      let target;
      if (!watermark) {
        const ratio = Number(settings.ratio);
        if (settings.compressionMode !== 'size' && (!Number.isFinite(ratio) || ratio <= 0 || ratio >= 100)) throw new Error('比例需大于 0、小于 100%');
        target = settings.compressionMode === 'size' ? Math.floor(Number(settings.targetKB) * 1024) : Math.floor(this.originalBytes * ratio / 100);
        if (!Number.isFinite(target) || target < 1 || !this.originalBytes || target >= this.originalBytes) throw new Error('目标大小需大于 0 且小于原图');
      }
      const canvas = await this.canvasNode();
      const image = canvas.createImage();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error('图片解码失败，请换张图片'));
        image.src = settings.source;
      });
      if (this.closed) return;
      if (watermark && (Math.max(image.width, image.height) > 4096 || image.width * image.height > 16000000)) throw new Error('请选择最长边 4096 像素以内的图片');
      const render = async (width, height, quality) => {
        canvas.width = width; canvas.height = height;
        const context = canvas.getContext('2d');
        if (!watermark) { context.fillStyle = '#ffffff'; context.fillRect(0, 0, width, height); }
        context.drawImage(image, 0, 0, width, height);
        if (watermark) drawWatermark(context, width, height, watermark);
        const output = await call('canvasToTempFilePath', { canvas, width, height, destWidth: width, destHeight: height, fileType: watermark ? 'png' : 'jpg', quality });
        const file = await new Promise((resolve, reject) => wx.getFileSystemManager().getFileInfo({ filePath: output.tempFilePath, success: resolve, fail: reject }));
        return { path: output.tempFilePath, size: file.size, width, height };
      };
      this.update({ statusText: watermark ? '正在生成水印图片' : '正在压缩并计算实际大小' });
      let output;
      if (watermark) output = await render(image.width, image.height, 1);
      else {
        output = await compressToTarget(image.width, image.height, target, render);
      }
      if (this.closed || revision !== (this.revision || 0)) return;
      const reduction = this.originalBytes - output.size;
      this.update({ result: output.path, resultSize: formatBytes(output.size), resultWidth: output.width, resultHeight: output.height, comparison: reduction > 0 ? `比原图减小 ${((reduction / this.originalBytes) * 100).toFixed(1)}%` : '' });
    } catch (error) {
      if (revision === (this.revision || 0) || !this.data.source) this.update({ error: error.message || '处理失败，请重试' });
    } finally {
      this.update({ busy: false });
      if (this.previewPending || revision !== (this.revision || 0)) this.schedulePreview();
    }
  },
  onPreview() { if (this.data.result) wx.previewImage({ urls: [this.data.result] }); },
  async onSave() {
    if (!this.data.result || this.data.busy) return;
    this.saving = true;
    this.update({ busy: true, statusText: '正在保存到相册', error: '', needPermission: false });
    try {
      await call('saveImageToPhotosAlbum', { filePath: this.data.result });
      if (!this.closed) wx.showToast({ title: '已保存到相册', icon: 'success' });
    } catch (error) {
      const permission = /auth|deny|denied/i.test(error.errMsg || '');
      this.update({ error: permission ? '需要相册写入权限，请在设置中允许后重试' : '保存未完成，请重试', needPermission: permission });
    } finally { this.saving = false; this.update({ busy: false }); }
  },
}));
