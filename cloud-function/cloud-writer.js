/**
 * 云数据库写入代理 + 静态托管上传
 * 接收 bridge 推送的温度数据，写入 CloudBase 数据库，同时更新 latest.json 到托管
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const cloudbase = require('@cloudbase/node-sdk');
const CloudBase = require('@cloudbase/manager-node');

const PORT = 8766;
const ENV_ID = 'turtle-tank-d3gn77kab50dd712a';
const SECRET_ID = process.env.TCB_SECRET_ID || 'your-secret-id';
const SECRET_KEY = process.env.TCB_SECRET_KEY || 'your-secret-key';
const COLLECTION = 'temperature_records';
const HOSTING_DOMAIN = 'turtle-tank-d3gn77kab50dd712a-1435461534.tcloudbaseapp.com';

const app = cloudbase.init({ env: ENV_ID, secretId: SECRET_ID, secretKey: SECRET_KEY });
const db = app.database();
const manager = new CloudBase({ secretId: SECRET_ID, secretKey: SECRET_KEY, envId: ENV_ID });

const TMP_FILE = path.join(__dirname, 'latest_temp.json');

function jsonReply(res, code, data, message) {
  res.writeHead(code === 0 ? 200 : 500, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(JSON.stringify({ code, data, message }));
}

function parseBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      try { resolve(JSON.parse(body)); }
      catch { resolve(null); }
    });
  });
}

async function uploadToHosting(temperature, deviceId, timestamp) {
  try {
    const data = JSON.stringify({
      device_id: deviceId,
      temperature: temperature,
      timestamp: timestamp,
      time: new Date().toISOString()
    });
    fs.writeFileSync(TMP_FILE, data);
    await manager.hosting.uploadFiles({ localPath: TMP_FILE, cloudPath: 'latest.json' });
    console.log(`[托管] ${temperature}°C → ${HOSTING_DOMAIN}/latest.json`);
  } catch (err) {
    console.error('[托管失败]', err.message);
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST', 'Access-Control-Allow-Headers': 'Content-Type' });
    return res.end();
  }

  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'POST' && url.pathname === '/upload') {
    const body = await parseBody(req);
    if (!body || !body.device_id || body.temperature == null) {
      return jsonReply(res, -1, null, '缺少 device_id 或 temperature');
    }
    try {
      const record = {
        device_id: String(body.device_id),
        temperature: parseFloat(Number(body.temperature).toFixed(1)),
        timestamp: parseInt(body.timestamp) || Date.now(),
        createTime: new Date().toISOString()
      };
      const result = await db.collection(COLLECTION).add(record);
      console.log(`[云写入] ${record.device_id} | ${record.temperature}°C | id:${result.id}`);
      uploadToHosting(record.temperature, record.device_id, record.timestamp);
      return jsonReply(res, 0, { id: result.id }, 'ok');
    } catch (err) {
      console.error('[云写入失败]', err.message);
      return jsonReply(res, -1, null, err.message);
    }
  }

  if (req.method === 'GET' && url.pathname === '/latest') {
    const deviceId = url.searchParams.get('device_id') || 'turtle_tank_1';
    try {
      const result = await db.collection(COLLECTION)
        .where({ device_id: deviceId })
        .orderBy('timestamp', 'desc')
        .limit(1)
        .get();
      jsonReply(res, 0, result.data[0] || null, 'ok');
    } catch (err) {
      jsonReply(res, -1, null, err.message);
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/history') {
    const deviceId = url.searchParams.get('device_id') || 'turtle_tank_1';
    const hours = Math.min(parseInt(url.searchParams.get('hours')) || 24, 720);
    const limit = Math.min(parseInt(url.searchParams.get('limit')) || 200, 500);
    const startTime = Date.now() - hours * 3600000;
    try {
      const result = await db.collection(COLLECTION)
        .where({ device_id: deviceId, timestamp: db.command.gte(startTime) })
        .orderBy('timestamp', 'asc')
        .limit(limit)
        .get();
      jsonReply(res, 0, { records: result.data, total: result.data.length }, 'ok');
    } catch (err) {
      jsonReply(res, -1, null, err.message);
    }
    return;
  }

  jsonReply(res, -1, null, 'not found');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('══════════════════════════════════════════════');
  console.log(`  云写入代理已启动: http://127.0.0.1:${PORT}`);
  console.log(`  CloudBase 环境: ${ENV_ID}`);
  console.log(`  静态托管: https://${HOSTING_DOMAIN}/latest.json`);
  console.log(`  端点: POST /upload | GET /latest | GET /history`);
  console.log('══════════════════════════════════════════════');
});
