/**
 * 为 uploadTemp 云函数创建 HTTP 触发器
 */
const CloudBase = require('@cloudbase/manager-node');

const ENV_ID = 'turtle-tank-3giyel2kd7e4d4e5';
const SECRET_ID = process.env.TCB_SECRET_ID || 'your-secret-id';
const SECRET_KEY = process.env.TCB_SECRET_KEY || 'your-secret-key';

const manager = new CloudBase({
  secretId: SECRET_ID,
  secretKey: SECRET_KEY,
  envId: ENV_ID
});

async function main() {
  // 尝试 createAccess 创建 HTTP 访问路径
  console.log('=== 创建 HTTP 访问路径 ===');
  try {
    const result = await manager.access.createAccess({
      Name: 'uploadTemp',
      Type: 'HTTP',
      Path: '/uploadTemp'
    });
    console.log('成功:', JSON.stringify(result, null, 2));
    console.log('\n✓ HTTP 触发器已创建!');
  } catch (err) {
    console.log('createAccess 失败:', err.message);

    // 尝试 createFunctionTriggers
    console.log('\n=== 尝试 createFunctionTriggers ===');
    try {
      const result = await manager.functions.createFunctionTriggers({
        FunctionName: 'uploadTemp',
        Triggers: [{
          Type: 'http',
          TriggerDesc: JSON.stringify({
            Path: '/uploadTemp'
          })
        }]
      });
      console.log('成功:', JSON.stringify(result, null, 2));
    } catch (err2) {
      console.log('createFunctionTriggers 失败:', err2.message);
    }

    // 尝试通过 TCB SDK
    console.log('\n=== 尝试 TCB SDK ===');
    try {
      const tc = require('./node_modules/tencentcloud-sdk-nodejs-tcb').tcb;
      const client = new tc.v20180608.Client({
        credential: { secretId: SECRET_ID, secretKey: SECRET_KEY },
        region: 'ap-shanghai'
      });

      const result = await client.CreateHTTPServiceRoute({
        EnvId: ENV_ID,
        Path: '/uploadTemp',
        ServiceId: 'uploadTemp',
        ServiceType: 'function'
      });
      console.log('TCB SDK 成功:', JSON.stringify(result, null, 2));
    } catch (err3) {
      console.log('TCB SDK 失败:', err3.message);
    }
  }

  // 列出已有访问
  console.log('\n=== 当前访问列表 ===');
  try {
    const list = await manager.access.getAccessList();
    console.log(JSON.stringify(list, null, 2));
  } catch (err) {
    console.log('获取失败:', err.message);
  }
}

main().catch(err => console.error('失败:', err));
