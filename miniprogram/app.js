/**
 * 智能龟缸温度监控 — 微信小程序入口
 *
 * 全局初始化:
 *   1. 从本地存储恢复设备列表
 *   2. 设置全局数据供所有页面共享
 */
App({
  globalData: {
    // 手机连电脑热点时用 192.168.137.1；同WiFi时改为电脑的实际IP
    apiBaseUrl: 'http://192.168.137.1:8765/api',

    // 当前选中的设备 ID, 各页面通过 getApp() 读写
    currentDeviceId: '',

    // 已保存的设备列表 [{ id: 'turtle_tank_1', name: '1号龟缸', ... }]
    deviceList: []
  },

  onLaunch() {
    console.log('[App] 龟缸温度监控小程序启动');

    // 初始化 CloudBase
    if (wx.cloud) {
      wx.cloud.init({
        env: 'turtle-tank-3giyel2kd7e4d4e5',
        traceUser: true
      });
      this.globalData.cloudReady = true;
      console.log('[App] CloudBase 已初始化');
    }

    // 从本地存储恢复设备列表 (持久化保存)
    const savedDevices = wx.getStorageSync('deviceList');
    if (savedDevices && savedDevices.length > 0) {
      this.globalData.deviceList = savedDevices;
      this.globalData.currentDeviceId = savedDevices[0].id;
      console.log('[App] 已恢复设备列表, 共', savedDevices.length, '台设备');
    } else {
      // 首次使用, 创建默认设备
      this.globalData.deviceList = [
        { id: 'turtle_tank_1', name: '1号龟缸', createdAt: Date.now() }
      ];
      this.globalData.currentDeviceId = 'turtle_tank_1';
      wx.setStorageSync('deviceList', this.globalData.deviceList);
      console.log('[App] 已创建默认设备');
    }
  },

  /**
   * 保存设备列表到本地存储
   */
  saveDeviceList() {
    wx.setStorageSync('deviceList', this.globalData.deviceList);
  }
});
