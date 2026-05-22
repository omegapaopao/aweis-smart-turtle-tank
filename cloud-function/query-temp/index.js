/**
 * 温度查询云函数 — HTTP 触发
 * 小程序通过 HTTP 调用此函数获取温度数据
 */
const cloudbase = require('@cloudbase/node-sdk');

const app = cloudbase.init({ env: 'turtle-tank-d3gn77kab50dd712a' });
const db = app.database();
const COLLECTION = 'temperature_records';

function jsonReply(code, data, message) {
  return { code, data, message };
}

exports.main = async (event, context) => {
  const { action, device_id, hours, limit } = event;

  if (!device_id) {
    return jsonReply(-1, null, '缺少 device_id');
  }

  if (action === 'latest') {
    const result = await db.collection(COLLECTION)
      .where({ device_id })
      .orderBy('timestamp', 'desc')
      .limit(1)
      .get();
    return jsonReply(0, result.data[0] || null, 'ok');
  }

  if (action === 'history') {
    const h = Math.min(parseInt(hours) || 24, 720);
    const n = Math.min(parseInt(limit) || 200, 500);
    const startTime = Date.now() - h * 3600000;
    const result = await db.collection(COLLECTION)
      .where({ device_id, timestamp: db.command.gte(startTime) })
      .orderBy('timestamp', 'asc')
      .limit(n)
      .get();
    return jsonReply(0, { records: result.data, total: result.data.length }, 'ok');
  }

  return jsonReply(-1, null, '未知操作: ' + action);
};
