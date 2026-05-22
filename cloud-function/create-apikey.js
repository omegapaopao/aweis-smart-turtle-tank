/**
 * 为 CloudBase 环境创建 API 密钥，供小程序 HTTP 调用
 */
const CloudBase = require('@cloudbase/manager-node');

const ENV_ID = 'turtle-tank-d3gn77kab50dd712a';
const SECRET_ID = process.env.TCB_SECRET_ID || 'your-secret-id';
const SECRET_KEY = process.env.TCB_SECRET_KEY || 'your-secret-key';

const manager = new CloudBase({
  secretId: SECRET_ID,
  secretKey: SECRET_KEY,
  envId: ENV_ID
});

async function main() {
  // 1. 先查看已有 API 密钥
  console.log('=== 已有 API 密钥 ===');
  try {
    const list = await manager.env.describeApiKeyList({ EnvId: ENV_ID });
    console.log(JSON.stringify(list, null, 2));
  } catch (err) {
    console.log('查询失败:', err.message);
  }

  // 2. 创建新的 API 密钥
  console.log('\n=== 创建 API 密钥 ===');
  try {
    const result = await manager.env.createApiKey({
      EnvId: ENV_ID,
      Name: 'miniprogram-access'
    });
    console.log('创建成功!');
    console.log(JSON.stringify(result, null, 2));

    // 保存密钥到文件
    if (result.ApiKey) {
      const fs = require('fs');
      fs.writeFileSync(
        __dirname + '/api-key.json',
        JSON.stringify(result, null, 2)
      );
      console.log('\n✓ API 密钥已保存到 api-key.json');
      console.log('密钥:', result.ApiKey);
    }
  } catch (err) {
    console.log('创建失败:', err.message);

    // 用 TCB SDK 重试
    console.log('\n=== 用 TCB SDK 重试 ===');
    try {
      const tc = require('./node_modules/tencentcloud-sdk-nodejs-tcb').tcb;
      const client = new tc.v20180608.Client({
        credential: { secretId: SECRET_ID, secretKey: SECRET_KEY },
        region: 'ap-shanghai'
      });

      const result = await client.CreateApiKey({
        EnvId: ENV_ID,
        Name: 'miniprogram-access'
      });
      console.log('TCB SDK 成功:', JSON.stringify(result, null, 2));
    } catch (err2) {
      console.log('TCB SDK 也失败:', err2.message);
    }
  }
}

main().catch(err => console.error('失败:', err));
