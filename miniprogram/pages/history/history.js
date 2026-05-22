/**
 * 智能龟缸温度监控 — 历史温度曲线页面
 *
 * 功能:
 *   - Canvas 2D 绑制温度随时间变化的折线图
 *   - 时间范围切换: 1小时 / 6小时 / 24小时 / 7天
 *   - 设备切换
 *   - 触摸显示数据点详情
 */

const api = require('../../utils/api.js');
const app = getApp();

// 时间范围选项
const TIME_RANGES = [
  { label: '1小时', hours: 1, limit: 120 },
  { label: '6小时', hours: 6, limit: 360 },
  { label: '24小时', hours: 24, limit: 500 },
  { label: '7天', hours: 168, limit: 500 }
];

Page({
  data: {
    deviceList: [],
    currentDeviceId: '',
    deviceIndex: 0,

    timeRanges: TIME_RANGES,
    activeRangeIndex: 2,    // 默认选中 "24小时"

    records: [],
    maxTemp: null,
    minTemp: null,
    avgTemp: null,
    recordCount: 0,
    loading: false,
    error: null,
    chartReady: false
  },

  // Canvas 相关引用
  canvasNode: null,
  canvasCtx: null,
  canvasWidth: 0,
  canvasHeight: 0,

  // ==================== 生命周期 ====================
  onLoad() {
    const list = app.globalData.deviceList;
    const currentId = app.globalData.currentDeviceId;
    const index = list.findIndex(d => d.id === currentId);
    this.setData({
      deviceList: list,
      currentDeviceId: currentId,
      deviceIndex: index >= 0 ? index : 0
    });
  },

  onReady() {
    // 延迟初始化 Canvas, 确保 DOM 渲染完成
    setTimeout(() => {
      this.initCanvas();
    }, 300);
  },

  onShow() {
    if (this.canvasCtx) {
      this.fetchHistory();
    }
  },

  // ==================== Canvas 初始化 ====================
  /**
   * 获取 Canvas 2D 节点和上下文
   */
  initCanvas() {
    const query = wx.createSelectorQuery();
    query.select('#tempChart')
      .fields({ node: true, size: true })
      .exec((res) => {
        if (!res || !res[0]) {
          console.error('[History] Canvas 节点未找到, 重试中...');
          setTimeout(() => this.initCanvas(), 500);
          return;
        }

        const canvas = res[0].node;
        const ctx = canvas.getContext('2d');
        const dpr = wx.getSystemInfoSync().pixelRatio;

        this.canvasNode = canvas;
        this.canvasCtx = ctx;
        this.canvasWidth = res[0].width;
        this.canvasHeight = res[0].height;

        // 设置 Canvas 物理尺寸 (适配高分屏)
        canvas.width = res[0].width * dpr;
        canvas.height = res[0].height * dpr;
        ctx.scale(dpr, dpr);

        console.log(`[History] Canvas 初始化完成: ${this.canvasWidth}x${this.canvasHeight} DPR:${dpr}`);

        this.setData({ chartReady: true });
        this.fetchHistory();
      });
  },

  // ==================== 数据获取 ====================
  async fetchHistory() {
    const deviceId = this.data.currentDeviceId;
    if (!deviceId) return;

    const range = TIME_RANGES[this.data.activeRangeIndex];

    this.setData({ loading: true, error: null });

    try {
      const data = await api.getHistory(deviceId, range.hours, range.limit);

      if (data.records && data.records.length > 0) {
        const temps = data.records.map(r => r.temperature);
        this.setData({
          records: data.records,
          maxTemp: Math.max(...temps),
          minTemp: Math.min(...temps),
          avgTemp: (temps.reduce((a, b) => a + b, 0) / temps.length).toFixed(1),
          recordCount: data.records.length,
          loading: false
        });
        // 数据就绪后重绑图表
        setTimeout(() => this.drawChart(), 100);
      } else {
        this.setData({
          records: [],
          loading: false,
          error: '该时间范围内暂无温度记录'
        });
        this.drawEmptyChart();
      }
    } catch (err) {
      console.error('[History] 获取历史数据失败:', err);
      this.setData({
        loading: false,
        error: `获取失败: ${err.message}`
      });
    }
  },

  // ==================== 设备切换 ====================
  onDeviceChange(e) {
    const index = parseInt(e.detail.value);
    const device = this.data.deviceList[index];
    if (device) {
      app.globalData.currentDeviceId = device.id;
      this.setData({
        currentDeviceId: device.id,
        deviceIndex: index,
        records: []
      });
      this.fetchHistory();
    }
  },

  // ==================== 时间范围切换 ====================
  onRangeChange(e) {
    const index = parseInt(e.currentTarget.dataset.index);
    if (index !== this.data.activeRangeIndex) {
      this.setData({ activeRangeIndex: index, records: [] });
      this.fetchHistory();
    }
  },

  // ==================== Canvas 绑图 ====================
  /**
   * 绑制温度折线图
   */
  drawChart() {
    if (!this.canvasCtx || !this.canvasWidth) return;

    const ctx = this.canvasCtx;
    const w = this.canvasWidth;
    const h = this.canvasHeight;
    const records = this.data.records;

    if (records.length === 0) {
      this.drawEmptyChart();
      return;
    }

    // ---------- 边距定义 ----------
    const pad = { top: 20, right: 16, bottom: 40, left: 48 };
    const chartW = w - pad.left - pad.right;
    const chartH = h - pad.top - pad.bottom;

    // ---------- 清空画布 ----------
    ctx.clearRect(0, 0, w, h);

    // ---------- 数据范围计算 ----------
    const temps = records.map(r => r.temperature);
    const minTemp = Math.floor(Math.min(...temps) - 1);
    const maxTemp = Math.ceil(Math.max(...temps) + 1);
    const tempRange = maxTemp - minTemp || 1;

    // ---------- 辅助函数: 数据 → 画布坐标 ----------
    const getX = (i) => pad.left + (i / (records.length - 1 || 1)) * chartW;
    const getY = (t) => pad.top + (1 - (t - minTemp) / tempRange) * chartH;

    // ---------- 绑制水平网格线 ----------
    ctx.strokeStyle = '#f0f0f0';
    ctx.lineWidth = 0.5;
    const gridLines = 5;
    for (let i = 0; i <= gridLines; i++) {
      const y = pad.top + (i / gridLines) * chartH;
      const val = maxTemp - (i / gridLines) * tempRange;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();

      // Y 轴刻度标签
      ctx.fillStyle = '#999';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(val.toFixed(1) + '°', pad.left - 6, y + 4);
    }

    // ---------- 绑制 X 轴时间标签 ----------
    ctx.textAlign = 'center';
    ctx.fillStyle = '#999';
    ctx.font = '10px sans-serif';
    const xLabelCount = Math.min(5, records.length);
    for (let i = 0; i < xLabelCount; i++) {
      const idx = Math.floor((i / (xLabelCount - 1 || 1)) * (records.length - 1));
      const x = getX(idx);
      const timeStr = this.formatShortTime(records[idx].timestamp);
      ctx.fillText(timeStr, x, h - pad.bottom + 18);
    }

    // ---------- 温度参考线 (22°C 和 28°C 适宜区间) ----------
    [22, 28].forEach(refTemp => {
      if (refTemp >= minTemp && refTemp <= maxTemp) {
        const y = getY(refTemp);
        ctx.strokeStyle = refTemp === 22 ? 'rgba(33,150,243,0.3)' : 'rgba(255,152,0,0.3)';
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(w - pad.right, y);
        ctx.stroke();
        ctx.setLineDash([]);

        // 参考线标签
        ctx.fillStyle = refTemp === 22 ? '#2196F3' : '#FF9800';
        ctx.font = '10px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(refTemp + '°C', w - pad.right + 4, y + 3);
      }
    });

    // ---------- 绑制数据折线 ----------
    ctx.strokeStyle = '#2E8B57';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    records.forEach((r, i) => {
      const x = getX(i);
      const y = getY(r.temperature);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // ---------- 绑制数据点 ----------
    records.forEach((r, i) => {
      const x = getX(i);
      const y = getY(r.temperature);
      ctx.fillStyle = '#2E8B57';
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    });

    // ---------- 最高/最低温标注 ----------
    const maxRecord = records.reduce((a, b) => a.temperature > b.temperature ? a : b);
    const minRecord = records.reduce((a, b) => a.temperature < b.temperature ? a : b);
    const maxIdx = records.indexOf(maxRecord);
    const minIdx = records.indexOf(minRecord);

    [{ record: maxRecord, idx: maxIdx, color: '#F44336', offset: -12 },
     { record: minRecord, idx: minIdx, color: '#2196F3', offset: 16 }
    ].forEach(({ record, idx, color, offset }) => {
      const x = getX(idx);
      const y = getY(record.temperature);
      ctx.fillStyle = color;
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(record.temperature.toFixed(1) + '°', x, y + offset);
    });
  },

  /**
   * 绑制空白图表 (无数据时显示提示)
   */
  drawEmptyChart() {
    if (!this.canvasCtx || !this.canvasWidth) return;
    const ctx = this.canvasCtx;
    const w = this.canvasWidth;
    const h = this.canvasHeight;

    ctx.clearRect(0, 0, w, h);

    // 绑制空白网格
    const pad = { top: 20, right: 16, bottom: 40, left: 48 };
    const chartH = h - pad.top - pad.bottom;
    const chartW = w - pad.left - pad.right;

    ctx.strokeStyle = '#f0f0f0';
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= 5; i++) {
      const y = pad.top + (i / 5) * chartH;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();
    }

    // 居中提示文字
    ctx.fillStyle = '#ccc';
    ctx.font = '16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('暂无数据', w / 2, h / 2);
  },

  // ==================== 工具函数 ====================
  formatShortTime(timestamp) {
    const d = new Date(timestamp);
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  }
});
