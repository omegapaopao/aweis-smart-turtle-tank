/**
 * 智能龟缸温度监控 — 设备管理页面
 *
 * 功能:
 *   - 显示所有已注册的龟缸设备列表
 *   - 每台设备显示最新温度和状态
 *   - 添加新设备 (输入 device_id 和名称)
 *   - 长按删除设备
 *   - 设备数据存储在本地 (wx.Storage)
 *   - 最新温度从云 API 获取
 */

const api = require('../../utils/api.js');
const app = getApp();

Page({
  data: {
    deviceList: [],           // 设备列表, 含最新温度
    loading: true,
    showAddDialog: false,     // 是否显示添加设备弹窗
    newDeviceId: '',          // 新设备 ID 输入值
    newDeviceName: '',        // 新设备名称输入值
    adding: false             // 是否正在添加中
  },

  // ==================== 生命周期 ====================
  onShow() {
    this.loadDeviceList();
  },

  onPullDownRefresh() {
    this.loadDeviceList().finally(() => {
      wx.stopPullDownRefresh();
    });
  },

  // ==================== 加载设备列表及温度 ====================
  /**
   * 加载设备列表, 并逐个查询最新温度
   */
  async loadDeviceList() {
    const devices = app.globalData.deviceList;

    if (devices.length === 0) {
      this.setData({ deviceList: [], loading: false });
      return;
    }

    this.setData({ loading: true });

    // 并发查询所有设备的最新温度
    const enrichedDevices = await Promise.all(
      devices.map(async (device) => {
        try {
          const record = await api.getLatestTemperature(device.id);
          return {
            ...device,
            temperature: record ? record.temperature : null,
            updateTime: record ? record.timestamp : null,
            online: record !== null,
            error: null
          };
        } catch (err) {
          return {
            ...device,
            temperature: null,
            updateTime: null,
            online: false,
            error: err.message
          };
        }
      })
    );

    this.setData({
      deviceList: enrichedDevices,
      loading: false
    });
  },

  // ==================== 温度颜色 ====================
  getTempColor(temp) {
    if (temp === null || temp === undefined) return '#ccc';
    if (temp < 20) return '#2196F3';
    if (temp <= 28) return '#2E8B57';
    if (temp <= 32) return '#FF9800';
    return '#F44336';
  },

  // ==================== 添加设备 ====================
  /**
   * 显示添加设备弹窗
   */
  showAdd() {
    this.setData({
      showAddDialog: true,
      newDeviceId: '',
      newDeviceName: ''
    });
  },

  /**
   * 隐藏添加设备弹窗
   */
  hideAdd() {
    this.setData({
      showAddDialog: false,
      newDeviceId: '',
      newDeviceName: ''
    });
  },

  /**
   * 输入设备 ID
   */
  onDeviceIdInput(e) {
    this.setData({ newDeviceId: e.detail.value.trim() });
  },

  /**
   * 输入设备名称
   */
  onDeviceNameInput(e) {
    this.setData({ newDeviceName: e.detail.value.trim() });
  },

  /**
   * 确认添加设备
   */
  addDevice() {
    const id = this.data.newDeviceId;
    const name = this.data.newDeviceName;

    // 参数校验
    if (!id) {
      wx.showToast({ title: '请输入设备 ID', icon: 'none' });
      return;
    }
    if (!name) {
      wx.showToast({ title: '请输入设备名称', icon: 'none' });
      return;
    }

    // 检查设备 ID 是否已存在
    const exists = app.globalData.deviceList.find(d => d.id === id);
    if (exists) {
      wx.showToast({ title: '设备 ID 已存在', icon: 'none' });
      return;
    }

    this.setData({ adding: true });

    // 添加设备到全局列表
    const newDevice = {
      id: id,
      name: name,
      createdAt: Date.now()
    };

    app.globalData.deviceList.push(newDevice);
    app.saveDeviceList();  // 持久化存储

    this.setData({
      showAddDialog: false,
      adding: false,
      newDeviceId: '',
      newDeviceName: ''
    });

    wx.showToast({ title: '设备已添加', icon: 'success' });
    this.loadDeviceList();  // 刷新列表
  },

  // ==================== 删除设备 ====================
  /**
   * 长按设备项触发删除确认
   */
  onLongPress(e) {
    const index = e.currentTarget.dataset.index;
    const device = this.data.deviceList[index];

    wx.showModal({
      title: '删除设备',
      content: `确定要删除 "${device.name}" (${device.id}) 吗?\n该操作不会删除云端数据`,
      confirmColor: '#F44336',
      success: (res) => {
        if (res.confirm) {
          this.deleteDevice(index);
        }
      }
    });
  },

  /**
   * 执行删除设备
   */
  deleteDevice(index) {
    const device = this.data.deviceList[index];

    // 从全局列表中移除
    app.globalData.deviceList = app.globalData.deviceList.filter(d => d.id !== device.id);
    app.saveDeviceList();

    // 如果删除的是当前选中设备, 切换到第一台
    if (app.globalData.currentDeviceId === device.id) {
      app.globalData.currentDeviceId = app.globalData.deviceList.length > 0
        ? app.globalData.deviceList[0].id
        : '';
    }

    wx.showToast({ title: '已删除', icon: 'success' });
    this.loadDeviceList();
  },

  // ==================== 选中设备 ====================
  /**
   * 点击设备项设为当前设备, 跳转到实时温度页
   */
  onDeviceTap(e) {
    const index = e.currentTarget.dataset.index;
    const device = this.data.deviceList[index];

    app.globalData.currentDeviceId = device.id;

    wx.switchTab({ url: '/pages/index/index' });
  },

  // ==================== 格式化 ====================
  formatTime(timestamp) {
    if (!timestamp) return '--';
    const date = new Date(timestamp);
    const M = String(date.getMonth() + 1).padStart(2, '0');
    const D = String(date.getDate()).padStart(2, '0');
    const h = String(date.getHours()).padStart(2, '0');
    const m = String(date.getMinutes()).padStart(2, '0');
    return `${M}-${D} ${h}:${m}`;
  }
});
