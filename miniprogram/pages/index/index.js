/**
 * 智能龟缸温度监控 — 实时温度页面
 *
 * 功能:
 *   - 大字显示当前温度
 *   - 根据温度区间变换颜色 (蓝/绿/橙/红)
 *   - 设备切换 (支持多龟缸)
 *   - 自动刷新 (每3秒)
 *   - 下拉手动刷新
 */

const api = require('../../utils/api.js');
const app = getApp();

// 温度颜色阈值 (适合乌龟生存的温度范围)
const TEMP_COLD   = 20;   // < 20°C  偏冷 (蓝色)
const TEMP_WARM   = 28;   // 20~28°C 适宜 (绿色)
const TEMP_HOT    = 32;   // 28~32°C 偏热 (橙色)
                          // > 32°C  过热 (红色)

Page({
  data: {
    // 设备相关
    deviceList: [],           // 设备列表
    currentDeviceId: '',      // 当前选中设备
    deviceIndex: 0,           // 当前设备在列表中的索引

    // 温度数据
    temperature: null,        // 当前温度值
    tempColor: '#2E8B57',     // 温度显示颜色
    tempStatus: '--',         // 温度状态文字 (适宜/偏冷/偏热/过热)
    tempStatusBg: '#e8f5e9',   // 状态标签背景色
    updateTime: '',           // 最后更新时间

    // UI 状态
    loading: true,            // 是否正在加载
    error: null,              // 错误信息
    timerId: null             // 自动刷新定时器 ID
  },

  // ==================== 生命周期 ====================
  onLoad() {
    this.initDeviceList();
  },

  onShow() {
    // 每次进入页面时: 同步设备列表, 开始自动刷新
    this.syncDeviceList();
    this.startAutoRefresh();
  },

  onHide() {
    // 离开页面时停止自动刷新, 节省资源
    this.stopAutoRefresh();
  },

  onUnload() {
    this.stopAutoRefresh();
  },

  onPullDownRefresh() {
    // 下拉刷新
    this.fetchTemperature().finally(() => {
      wx.stopPullDownRefresh();
    });
  },

  // ==================== 设备管理 ====================
  /**
   * 从 app.globalData 初始化设备列表
   */
  initDeviceList() {
    const list = app.globalData.deviceList;
    const currentId = app.globalData.currentDeviceId;
    const index = list.findIndex(d => d.id === currentId);
    this.setData({
      deviceList: list,
      currentDeviceId: currentId,
      deviceIndex: index >= 0 ? index : 0
    });
  },

  /**
   * 同步设备列表 (从其他页面切换回来后可能有新增/删除)
   */
  syncDeviceList() {
    const list = app.globalData.deviceList;
    const currentId = app.globalData.currentDeviceId;
    // 当前设备可能已被删除, 回退到第一个
    const exists = list.find(d => d.id === currentId);
    if (!exists && list.length > 0) {
      app.globalData.currentDeviceId = list[0].id;
    }
    const newIndex = list.findIndex(d => d.id === app.globalData.currentDeviceId);
    this.setData({
      deviceList: list,
      currentDeviceId: app.globalData.currentDeviceId,
      deviceIndex: newIndex >= 0 ? newIndex : 0
    });
  },

  /**
   * 用户切换设备 (Picker 选择)
   */
  onDeviceChange(e) {
    const index = parseInt(e.detail.value);
    const device = this.data.deviceList[index];
    if (device) {
      app.globalData.currentDeviceId = device.id;
      this.setData({
        currentDeviceId: device.id,
        deviceIndex: index,
        temperature: null,   // 清空旧数据, 避免显示上设备的温度
        error: null
      });
      this.fetchTemperature();
    }
  },

  // ==================== 数据获取 ====================
  /**
   * 从云 API 获取最新温度数据
   */
  async fetchTemperature() {
    const deviceId = this.data.currentDeviceId;
    if (!deviceId) return;

    this.setData({ loading: this.data.temperature === null, error: null });

    try {
      const record = await api.getLatestTemperature(deviceId);

      if (record) {
        const temp = record.temperature;
        const colorInfo = this.getTemperatureColor(temp);
        const timeStr = this.formatTime(record.timestamp);

        this.setData({
          temperature: temp,
          tempColor: colorInfo.color,
          tempStatus: colorInfo.status,
          tempStatusBg: colorInfo.bgColor,
          updateTime: timeStr,
          loading: false,
          error: null
        });

      } else {
        this.setData({
          loading: false,
          error: '暂无温度数据\n请确认 ESP32 和电脑中转脚本正在运行'
        });
      }
    } catch (err) {
      console.error('[Index] 获取温度失败:', err);
      // 保留上一次的温度数据, 只设置错误提示
      this.setData({
        loading: false,
        error: `获取失败: ${err.message}`
      });
    }
  },

  // ==================== 自动刷新 ====================
  startAutoRefresh() {
    this.stopAutoRefresh();  // 先清除旧定时器
    // 立即获取一次
    this.fetchTemperature();
    // 每 3 秒自动刷新
    const timerId = setInterval(() => {
      this.fetchTemperature();
    }, 3000);
    this.setData({ timerId });
  },

  stopAutoRefresh() {
    if (this.data.timerId) {
      clearInterval(this.data.timerId);
      this.setData({ timerId: null });
    }
  },

  // ==================== 温度颜色判定 ====================
  /**
   * 根据温度值返回对应的显示颜色和状态文字
   * 参考乌龟适宜水温: 22~28°C 最适宜
   */
  getTemperatureColor(temp) {
    if (temp < TEMP_COLD) {
      return { color: '#2196F3', status: '偏冷', bgColor: '#e3f2fd' };
    } else if (temp <= TEMP_WARM) {
      return { color: '#2E8B57', status: '适宜', bgColor: '#e8f5e9' };
    } else if (temp <= TEMP_HOT) {
      return { color: '#FF9800', status: '偏热', bgColor: '#fff3e0' };
    } else {
      return { color: '#F44336', status: '过热', bgColor: '#ffebee' };
    }
  },

  // ==================== 工具函数 ====================
  /**
   * 格式化时间戳为可读时间
   * @param {number} timestamp - 毫秒时间戳
   */
  formatTime(timestamp) {
    const date = new Date(timestamp);
    const M = String(date.getMonth() + 1).padStart(2, '0');
    const D = String(date.getDate()).padStart(2, '0');
    const h = String(date.getHours()).padStart(2, '0');
    const m = String(date.getMinutes()).padStart(2, '0');
    const s = String(date.getSeconds()).padStart(2, '0');
    return `${M}-${D} ${h}:${m}:${s}`;
  }
});
