/**
 * 智能龟缸温度监控 — 腾讯云云函数 (SCF)
 *
 * 部署平台: 腾讯云 SCF + API 网关 HTTP 触发器
 * 数据库:   云开发 CloudBase (文档型数据库)
 * 运行时:   Node.js 16+
 *
 * ============ API 接口说明 ============
 *
 * POST /api/temperature
 *   功能: 上传一条温度记录
 *   请求体 (JSON):
 *     { "device_id": "turtle_tank_1", "temperature": 25.3, "timestamp": 1680000000000 }
 *   响应:
 *     { "code": 0, "data": { "id": "rec_xxx" }, "message": "ok" }
 *
 * GET /api/temperature?device_id=turtle_tank_1&hours=24&limit=200
 *   功能: 查询历史温度数据
 *   查询参数:
 *     device_id - 设备ID (必填)
 *     hours     - 查询最近N小时 (默认24)
 *     limit     - 返回条数上限 (默认100, 最大500)
 *   响应:
 *     { "code": 0, "data": { "records": [...], "total": 50 } }
 */

const cloudbase = require('@cloudbase/node-sdk');

// ===================== 初始化 CloudBase =====================
const envId = process.env.TCB_ENV_ID || 'turtle-tank-d3gn77kab50dd712a';
const secretId = process.env.TCB_SECRET_ID;
const secretKey = process.env.TCB_SECRET_KEY;

console.log('[DEBUG] TCB_ENV_ID:', envId);
console.log('[DEBUG] TCB_SECRET_ID exists:', !!secretId, secretId ? secretId.substring(0, 8) + '***' : 'NO');
console.log('[DEBUG] TCB_SECRET_KEY exists:', !!secretKey, secretKey ? secretKey.substring(0, 8) + '***' : 'NO');

const app = cloudbase.init({
  env: envId,
  secretId: secretId,
  secretKey: secretKey,
});

const db = app.database();
const COLLECTION = 'temperature_records';  // 数据库集合名称

// ===================== 统一响应格式 =====================
function makeResponse(statusCode, data, message) {
  return {
    statusCode: statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',          // 允许跨域 (微信小程序)
      'Access-Control-Allow-Methods': 'GET,POST',
      'Access-Control-Allow-Headers': 'Content-Type'
    },
    body: JSON.stringify({
      code: statusCode === 200 ? 0 : -1,
      data: data || null,
      message: message || (statusCode === 200 ? 'ok' : 'error')
    })
  };
}

// ===================== 处理 OPTIONS 预检请求 =====================
async function handleOptions() {
  return makeResponse(200, null, 'ok');
}

// ===================== POST — 存储温度数据 =====================
async function postTemperature(event) {
  // 解析 JSON 请求体
  let body;
  try {
    body = JSON.parse(event.body);
  } catch (e) {
    return makeResponse(400, null, '请求体格式错误, 需要合法的 JSON');
  }

  const { device_id, temperature, timestamp } = body;

  // ---------- 参数校验 ----------
  if (!device_id || typeof device_id !== 'string') {
    return makeResponse(400, null, '缺少或无效的 device_id (必需, 字符串)');
  }

  if (temperature === undefined || temperature === null || isNaN(Number(temperature))) {
    return makeResponse(400, null, '缺少或无效的 temperature (必需, 数字)');
  }

  // ---------- 构建数据库记录 ----------
  const record = {
    device_id:   String(device_id),
    temperature: parseFloat(Number(temperature).toFixed(1)),  // 保留1位小数
    timestamp:   parseInt(timestamp) || Date.now(),           // 未提供则用服务器时间
    createTime:  new Date().toISOString()                     // 记录创建时间
  };

  // ---------- 写入 CloudBase 数据库 ----------
  try {
    const result = await db.collection(COLLECTION).add(record);
    console.log(`[POST] 数据已写入 | id: ${result.id} | device: ${device_id} | temp: ${record.temperature}°C`);
    return makeResponse(200, { id: result.id }, '温度数据已存储');
  } catch (err) {
    console.error('[POST] 数据库写入失败:', err);
    return makeResponse(500, null, `数据库写入失败: ${err.message}`);
  }
}

// ===================== GET — 查询历史温度 =====================
async function getTemperature(event) {
  const query = event.queryStringParameters || {};
  const { device_id, hours, limit } = query;

  // ---------- 参数校验 ----------
  if (!device_id) {
    return makeResponse(400, null, '缺少必填查询参数 device_id');
  }

  // ---------- 查询参数处理 (带默认值和上限) ----------
  const queryHours  = Math.min(Math.max(parseInt(hours) || 24, 1), 720);   // 1~720小时 (30天)
  const recordLimit = Math.min(Math.max(parseInt(limit) || 100, 1), 500);  // 1~500条

  // 计算起始时间戳 (毫秒)
  const startTime = Date.now() - queryHours * 60 * 60 * 1000;

  // ---------- 查询数据库 ----------
  try {
    const result = await db.collection(COLLECTION)
      .where({
        device_id: String(device_id),
        timestamp: db.command.gte(startTime)   // >= 起始时间
      })
      .orderBy('timestamp', 'asc')             // 按时间升序
      .limit(recordLimit)
      .get();

    console.log(`[GET] 查询成功 | device: ${device_id} | 返回 ${result.data.length} 条记录`);

    return makeResponse(200, {
      records:     result.data,
      total:       result.data.length,
      device_id:   device_id,
      query_hours: queryHours
    }, '查询成功');

  } catch (err) {
    console.error('[GET] 数据库查询失败:', err);
    return makeResponse(500, null, `数据库查询失败: ${err.message}`);
  }
}

// ===================== 云函数主入口 =====================
/**
 * event 结构 (API 网关触发):
 * {
 *   httpMethod: "POST" | "GET" | "OPTIONS",
 *   path: "/api/temperature",
 *   headers: { ... },
 *   queryStringParameters: { ... },   // GET 查询参数
 *   body: "{ ... }"                   // POST 请求体 (JSON 字符串)
 * }
 */
exports.main_handler = async (event, context) => {
  console.log('========== 收到请求 ==========');
  console.log('HTTP Method:', event.httpMethod);
  console.log('Path:', event.path);
  console.log('Query:', JSON.stringify(event.queryStringParameters));
  console.log('Body:', event.body ? event.body.substring(0, 200) : '(empty)');

  const method = (event.httpMethod || 'GET').toUpperCase();

  try {
    switch (method) {
      case 'POST':
        return await postTemperature(event);
      case 'GET':
        return await getTemperature(event);
      case 'OPTIONS':
        return await handleOptions();
      default:
        return makeResponse(405, null, `不支持的 HTTP 方法: ${method}`);
    }
  } catch (err) {
    console.error('[FATAL] 云函数未捕获异常:', err);
    return makeResponse(500, null, `服务器内部错误: ${err.message}`);
  }
};
