const https = require('https');

const ENV_ID = 'turtle-tank-3giyel2kd7e4d4e5';
const CREDENTIAL = 'dbf3026beac42de3ba771ec1fac428d7';

function request(path, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const options = {
      hostname: `${ENV_ID}.ap-shanghai.tcb-api.tencentcloudapi.com`,
      path: path,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${CREDENTIAL}`
      },
      timeout: 5000
    };
    console.log(`请求: ${options.hostname}${path}`);
    const req = https.request(options, (res) => {
      let responseData = '';
      res.on('data', c => responseData += c);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(responseData) });
        } catch {
          resolve({ status: res.statusCode, body: responseData });
        }
      });
    });
    req.on('error', (err) => reject(err));
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.write(data);
    req.end();
  });
}

async function main() {
  console.log('=== 测试新环境 HTTP API ===\n');

  // 1. 写入一条测试数据
  console.log('1. 写入测试数据...');
  try {
    const r = await request('/api/v1/database/add', {
      collectionName: 'temperature_records',
      data: {
        device_id: 'turtle_tank_1',
        temperature: 99.9,
        timestamp: Date.now(),
        createTime: new Date().toISOString()
      }
    });
    console.log(JSON.stringify(r, null, 2));
  } catch (err) {
    console.log('写入失败:', err.message);
  }

  // 2. 查询最新数据
  console.log('\n2. 查询最新数据...');
  try {
    const r = await request('/api/v1/database/query', {
      collectionName: 'temperature_records',
      query: { device_id: 'turtle_tank_1' },
      order: [{ field: 'timestamp', direction: 'desc' }],
      limit: 1
    });
    console.log(JSON.stringify(r, null, 2));
  } catch (err) {
    console.log('查询失败:', err.message);
  }
}

main();
