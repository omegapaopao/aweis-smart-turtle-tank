/**
 * 测试 CloudBase HTTP API 访问
 */
const https = require('https');

const ENV_ID = 'turtle-tank-d3gn77kab50dd712a';
const CREDENTIAL = 'dbf3026beac42de3ba771ec1fac428d7';
const COLLECTION = 'temperature_records';

function cloudbaseRequest(action, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const options = {
      hostname: `${ENV_ID}.ap-shanghai.tcb-api.tencentcloudapi.com`,
      path: `/api/v1/database/${action}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${CREDENTIAL}`,
        'Content-Length': Buffer.byteLength(data)
      }
    };

    const req = https.request(options, (res) => {
      let responseData = '';
      res.on('data', (chunk) => responseData += chunk);
      res.on('end', () => {
        console.log(`状态码: ${res.statusCode}`);
        try {
          const json = JSON.parse(responseData);
          resolve(json);
        } catch {
          resolve(responseData);
        }
      });
    });

    req.on('error', (err) => reject(err));
    req.write(data);
    req.end();
  });
}

async function main() {
  console.log('=== 测试 CloudBase HTTP API ===\n');

  // 1. 查询最新温度
  console.log('1. 查询最新温度...');
  try {
    const result = await cloudbaseRequest('query', {
      collectionName: COLLECTION,
      query: { device_id: 'turtle_tank_1' },
      order: [{ field: 'timestamp', direction: 'desc' }],
      limit: 1
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.error('失败:', err.message);
  }

  // 如果上面的域名不对，尝试其他域名格式
  console.log('\n2. 尝试备用域名...');
  const domains = [
    `${ENV_ID}.service.tcloudbase.com`,
    `${ENV_ID}.ap-shanghai.service.tcloudbase.com`,
    `tcb-api.tencentcloudapi.com`,
  ];

  for (const domain of domains) {
    try {
      await new Promise((resolve, reject) => {
        const req = https.request({
          hostname: domain,
          path: '/api/v1/database/query',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${CREDENTIAL}`
          },
          timeout: 5000
        }, (res) => {
          console.log(`${domain} → HTTP ${res.statusCode}`);
          resolve();
        });
        req.on('error', (err) => {
          console.log(`${domain} → ${err.message}`);
          resolve();
        });
        req.end(JSON.stringify({ collectionName: COLLECTION, limit: 1 }));
      });
    } catch {}
  }

  // 3. 也尝试通过 cloud-writer 查询（确认数据流正常）
  console.log('\n3. 通过本地 cloud-writer 查询（验证数据流）:');
  try {
    const http = require('http');
    await new Promise((resolve) => {
      http.get('http://127.0.0.1:8766/latest?device_id=turtle_tank_1', (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => {
          console.log(data.substring(0, 300));
          resolve();
        });
      }).on('error', () => { console.log('cloud-writer 未运行'); resolve(); });
    });
  } catch {}
}

main();
