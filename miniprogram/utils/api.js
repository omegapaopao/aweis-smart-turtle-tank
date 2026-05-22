/**
 * 智能龟缸温度监控 — API 工具模块
 *
 * 数据源优先级: 本地 HTTP API (快速) → CloudBase 静态托管 (远程)
 * - 同一 WiFi/热点时走本地 HTTP, 响应快
 * - 远程访问时回退到 CloudBase 托管 latest.json
 */

const app = getApp();

const HOSTING_URL = 'https://turtle-tank-d3gn77kab50dd712a-1435461534.tcloudbaseapp.com/latest.json';

function getBaseUrl() {
  return app.globalData.apiBaseUrl;
}

// ====================== 本地 HTTP ======================

function get(path, params = {}) {
  return new Promise((resolve, reject) => {
    const parts = [];
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') {
        parts.push(`${k}=${encodeURIComponent(v)}`);
      }
    }
    const qs = parts.length > 0 ? '?' + parts.join('&') : '';

    wx.request({
      url: getBaseUrl() + path + qs,
      method: 'GET',
      timeout: 5000,
      success(res) {
        if (res.statusCode === 200 && res.data && res.data.code === 0) {
          resolve(res.data.data);
        } else {
          reject(new Error(res.data.message || 'HTTP ' + res.statusCode));
        }
      },
      fail(err) {
        reject(new Error('网络请求失败: ' + err.errMsg));
      }
    });
  });
}

// ====================== 托管回退 ======================

function getHostingLatest() {
  return new Promise((resolve, reject) => {
    wx.request({
      url: HOSTING_URL,
      method: 'GET',
      timeout: 5000,
      success(res) {
        if (res.statusCode === 200 && res.data) {
          resolve({
            device_id: res.data.device_id,
            temperature: res.data.temperature,
            timestamp: res.data.timestamp,
            _source: 'cloud'
          });
        } else {
          reject(new Error('托管返回 ' + res.statusCode));
        }
      },
      fail(err) {
        reject(new Error('托管请求失败: ' + err.errMsg));
      }
    });
  });
}

// ====================== 统一接口 ======================

function getLatestTemperature(deviceId) {
  return get('/temperature/latest', { device_id: deviceId })
    .then(data => { data._source = 'local'; return data; })
    .catch(() => getHostingLatest());
}

function getHistory(deviceId, hours, limit) {
  return get('/temperature', { device_id: deviceId, hours, limit });
}

module.exports = { getLatestTemperature, getHistory };
