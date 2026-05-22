/**
 * 温度上传云函数 — 接收 bridge 推送，写入云数据库
 * 部署后需开启 HTTP 触发器
 */
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const COL = 'temperature_records';

exports.main = async (event, context) => {
  const { device_id, temperature, timestamp } = event;

  if (!device_id || temperature == null) {
    return { code: -1, message: '缺少 device_id 或 temperature' };
  }

  const record = {
    device_id: String(device_id),
    temperature: Math.round(temperature * 10) / 10,
    timestamp: parseInt(timestamp) || Date.now(),
    createTime: new Date().toISOString()
  };

  const result = await db.collection(COL).add({ data: record });

  return { code: 0, data: { id: result._id }, message: 'ok' };
};
