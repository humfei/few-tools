const { request } = require('../../../utils/aa-cloud');
const { profileMethods } = require('../../../utils/user-profile');
const { fitImage, formatBytes } = require('../../../utils/image-compressor');
const { POSITIONS, validateWatermark, drawWatermark } = require('../../../utils/image-watermark');
const { CROP_PRESETS, cropPlan, cropPreview } = require('../../../utils/image-crop');

function call(name, options) {
  return new Promise((resolve, reject) => wx[name]({ ...options, success: resolve, fail: reject }));
}

Page({
  ...profileMethods(wx),
  data: { source: '', sourceSize: '', sourceWidth: 0, sourceHeight: 0, quality: 75, sizes: ['最长边 800 像素', '最长边 1280 像素', '最长边 1920 像素', '最长边 2560 像素'], sizeIndex: 2, result: '', resultSize: '', resultWidth: 0, resultHeight: 0, comparison: '', busy: false, error: '', needPermission: false },
  onLoad() {
    this.setData({ mode: 'compress', resultFormat: '', watermarkText: '', watermarkPosition: 0, watermarkPositions: ['右下角', '左下角', '右上角', '左上角', '居中', '全屏水印'], watermarkScale: 4, watermarkOpacity: 60, watermarkColor: 'white', cropPresets: CROP_PRESETS, cropIndex: 0, cropZoom: 100, cropX: 50, cropY: 50, cropView: null });
  },
  onMode(event) {
    if (this.data.busy) return;
    this.update({ mode: event.currentTarget.dataset.mode, result: '', comparison: '', error: '', needPermission: false });
    if (this.data.mode === 'crop') this.refreshCrop();
  },
  onUnload() { this.closed = true; },
  update(data) { if (!this.closed) this.setData(data); },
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
    this.update({ busy: true, error: '', source: '', result: '', comparison: '', cropView: null });
    try {
      if (!await this.ensureProfilePrivacy()) throw new Error(this.data.profileError || '请先同意隐私指引');
      const chat = event && event.currentTarget.dataset.source === 'chat';
      const response = chat ? await call('chooseMessageFile', { count: 1, type: 'image' }) : await call('chooseMedia', { count: 1, mediaType: ['image'], sourceType: ['album'], sizeType: ['original'] });
      if (this.closed) return;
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
      this.update({ source: path, sourceSize: formatBytes(file.size), sourceWidth: info.width, sourceHeight: info.height, result: '', comparison: '' });
      this.update({ cropZoom: 100, cropX: 50, cropY: 50 });
      if (this.data.mode === 'crop') this.refreshCrop();
    } catch (error) {
      if (!/cancel/i.test(error.errMsg || '')) this.update({ error: error.message || '读取失败，请检查相册权限或换张图片' });
    } finally { this.update({ busy: false }); }
  },
  onQuality(event) { if (!this.data.busy) this.update({ quality: event.detail.value, result: '', comparison: '' }); },
  onSize(event) { if (!this.data.busy) this.update({ sizeIndex: Number(event.detail.value), result: '', comparison: '' }); },
  onWatermark(event) {
    if (this.data.busy) return;
    const field = event.currentTarget.dataset.field;
    if (!['watermarkText', 'watermarkPosition', 'watermarkScale', 'watermarkOpacity', 'watermarkColor'].includes(field)) return;
    const value = ['watermarkPosition', 'watermarkScale', 'watermarkOpacity'].includes(field) ? Number(event.detail.value) : event.detail.value;
    this.update({ [field]: value, result: '', comparison: '', error: '' });
  },
  onCrop(event) {
    if (this.data.busy) return;
    const field = event.currentTarget.dataset.field;
    if (!['cropIndex', 'cropZoom', 'cropX', 'cropY'].includes(field)) return;
    this.update({ [field]: Number(event.detail.value), result: '', comparison: '', error: '' });
    this.refreshCrop();
  },
  refreshCrop() {
    if (!this.data.source) return;
    try {
      const plan = cropPlan(this.data.sourceWidth, this.data.sourceHeight, CROP_PRESETS[this.data.cropIndex], this.data.cropZoom / 100, this.data.cropX, this.data.cropY);
      this.update({ cropView: cropPreview(this.data.sourceWidth, this.data.sourceHeight, plan), cropOutput: `${plan.width} × ${plan.height}`, cropUpscaled: plan.upscaled });
    } catch (error) { this.update({ cropView: null, error: error.message }); }
  },
  canvasNode() {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery().in(this).select('#compress-canvas').fields({ node: true, size: true }).exec((results) => {
        if (results && results[0] && results[0].node) resolve(results[0].node);
        else reject(new Error('画布未准备好，请重新进入工具'));
      });
    });
  },
  async reviewImage(path, text = '') {
    try {
      const canvas = await this.canvasNode();
      const image = canvas.createImage();
      await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('图片读取失败')); image.src = path; });
      const size = fitImage(image.width, image.height, 750);
      canvas.width = size.width; canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size.width, size.height); ctx.drawImage(image, 0, 0, size.width, size.height);
      const thumbnail = await call('canvasToTempFilePath', { canvas, fileType: 'jpg', quality: 0.8 });
      const file = await new Promise((resolve, reject) => wx.getFileSystemManager().readFile({ filePath: thumbnail.tempFilePath, encoding: 'base64', success: resolve, fail: reject }));
      const result = await request(wx, 'checkImage', { image: file.data, text });
      if (!result || result.passed !== true) throw new Error('图片检查未完成，请重试');
    } catch (error) {
      this.update({ source: '', result: '', comparison: '', cropView: null, sourceSize: '', resultSize: '' });
      throw error;
    }
  },
  async onCompress() {
    if (this.data.busy || !this.data.source) return;
    this.update({ busy: true, error: '', result: '', comparison: '' });
    try {
      const watermark = this.data.mode === 'watermark' ? validateWatermark({ text: this.data.watermarkText, position: POSITIONS[this.data.watermarkPosition], scale: this.data.watermarkScale, opacity: this.data.watermarkOpacity, color: this.data.watermarkColor }) : null;
      const canvas = await this.canvasNode();
      const image = canvas.createImage();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error('图片解码失败，请换张图片'));
        image.src = this.data.source;
      });
      if (this.closed) return;
      if (watermark && (Math.max(image.width, image.height) > 4096 || image.width * image.height > 16000000)) throw new Error('原尺寸水印支持最长边 4096 像素、1600 万像素以内的图片，请选择较小的图片');
      const crop = this.data.mode === 'crop' ? cropPlan(image.width, image.height, CROP_PRESETS[this.data.cropIndex], this.data.cropZoom / 100, this.data.cropX, this.data.cropY) : null;
      const size = crop || (watermark ? { width: image.width, height: image.height } : fitImage(image.width, image.height, [800, 1280, 1920, 2560][this.data.sizeIndex]));
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext('2d');
      if (!watermark) {
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, size.width, size.height);
      }
      if (crop) context.drawImage(image, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, size.width, size.height);
      else context.drawImage(image, 0, 0, size.width, size.height);
      if (watermark) drawWatermark(context, size.width, size.height, watermark);
      const output = await call('canvasToTempFilePath', { canvas, width: size.width, height: size.height, destWidth: size.width, destHeight: size.height, fileType: watermark ? 'png' : 'jpg', quality: watermark ? 1 : crop ? 0.95 : this.data.quality / 100 });
      const file = await new Promise((resolve, reject) => wx.getFileSystemManager().getFileInfo({ filePath: output.tempFilePath, success: resolve, fail: reject }));
      await this.reviewImage(output.tempFilePath, watermark ? watermark.text : '');
      if (this.closed) return;
      const reduction = this.originalBytes - file.size;
      this.update({ result: output.tempFilePath, resultFormat: watermark ? 'PNG' : 'JPEG', resultSize: formatBytes(file.size), resultWidth: size.width, resultHeight: size.height, comparison: watermark ? '原图尺寸 · 已添加文字水印' : crop ? `已裁切 · ${crop.upscaled ? '原图选区较小，已放大到预设尺寸' : '按所选范围导出'}` : reduction > 0 ? `比原图减小 ${((reduction / this.originalBytes) * 100).toFixed(1)}%` : '输出未小于原图，可降低质量或尺寸后重试' });
      if (!this.closed && wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 200 });
    } catch (error) { this.update({ error: error.message || '处理失败，请尝试更小的输出尺寸' }); }
    finally { this.update({ busy: false }); }
  },
  onPreview() { if (this.data.result) wx.previewImage({ urls: [this.data.result] }); },
  async onSave() {
    if (!this.data.result || this.data.busy) return;
    this.update({ busy: true, error: '', needPermission: false });
    try {
      await call('saveImageToPhotosAlbum', { filePath: this.data.result });
      if (!this.closed) wx.showToast({ title: '已保存到相册', icon: 'success' });
    } catch (error) {
      const permission = /auth|deny|denied/i.test(error.errMsg || '');
      this.update({ error: permission ? '需要相册写入权限，请在设置中允许后重试' : '保存未完成，请重试', needPermission: permission });
    } finally { this.update({ busy: false }); }
  },
});
