const https = require('https');

const HOSTING_URL = 'https://turtle-tank-d3gn77kab50dd712a-1435461534.tcloudbaseapp.com/latest.json';

exports.main = async (event, context) => {
  const deviceId = event.device_id || 'turtle_tank_1';

  const data = await new Promise((resolve, reject) => {
    https.get(HOSTING_URL, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(body)); }
        catch (e) { reject(new Error('JSON解析失败')); }
      });
    }).on('error', (err) => {
      reject(new Error(`请求失败: ${err.message}`));
    });
  });

  return {
    code: 0,
    data: {
      device_id: data.device_id || deviceId,
      temperature: data.temperature,
      timestamp: data.timestamp,
      _source: 'cloud'
    }
  };
};
