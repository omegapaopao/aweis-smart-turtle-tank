/**
 * 部署 queryTemp 云函数 v2
 */
const CloudBase = require('@cloudbase/manager-node');

const ENV_ID = 'turtle-tank-d3gn77kab50dd712a';
const SECRET_ID = process.env.TCB_SECRET_ID || 'your-secret-id';
const SECRET_KEY = process.env.TCB_SECRET_KEY || 'your-secret-key';
const FUNCTION_NAME = 'queryTemp';

const manager = new CloudBase({
  secretId: SECRET_ID,
  secretKey: SECRET_KEY,
  envId: ENV_ID
});

async function main() {
  // 1. 获取可用运行时列表
  console.log('=== 获取函数运行时 ===');
  try {
    const tc = require('tencentcloud-sdk-nodejs-tcb').tcb;
    const client = new tc.v20180608.Client({
      credential: { secretId: SECRET_ID, secretKey: SECRET_KEY },
      region: "ap-shanghai"
    });

    // 尝试 ListFunctionRuntimes 或类似 API
    const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(client))
      .filter(n => n !== 'constructor');
    const funcMethods = methods.filter(m => /function|runtime/i.test(m));
    console.log('函数相关API:', funcMethods);
  } catch (err) {
    console.log('失败:', err.message);
  }

  // 2. 用 tencentcloud SDK 直接创建云函数
  console.log('\n=== 通过 TCB SDK 创建云函数 ===');
  try {
    const tc = require('tencentcloud-sdk-nodejs-tcb').tcb;
    const client = new tc.v20180608.Client({
      credential: { secretId: SECRET_ID, secretKey: SECRET_KEY },
      region: "ap-shanghai"
    });

    // 尝试 CreateCloudBaseRunServerVersion 或直接创建函数
    // 先看看有没有 CreateCloudFunction
    const result = await client.RunCommands({
      EnvId: ENV_ID,
      Commands: JSON.stringify({
        action: 'functions.createFunction',
        data: {
          FunctionName: FUNCTION_NAME,
          Runtime: 'Nodejs18.15',
          Handler: 'index.main',
          Code: {
            ZipFile: Buffer.from('exports.main = async () => ({ code: 0 });').toString('base64')
          }
        }
      })
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.log('失败:', err.message);
  }

  // 3. 使用 manager.functions.createFunction 的正确参数
  console.log('\n=== 尝试不同 Runtime 值创建函数 ===');
  const runtimes = ['Nodejs18.15', 'Nodejs18', 'Nodejs16.13', 'Nodejs16', 'Node18', 'Node16'];

  for (const rt of runtimes) {
    try {
      console.log(`尝试 ${rt}...`);
      // 先清理
      try { await manager.functions.deleteFunction({ FunctionName: FUNCTION_NAME }); } catch {}
      await new Promise(r => setTimeout(r, 2000));

      await manager.functions.createFunction({
        FunctionName: FUNCTION_NAME,
        Runtime: rt,
        Handler: 'index.main',
        Code: {
          ZipFile: Buffer.from('exports.main = async () => ({ code: 0, data: "hello" });').toString('base64')
        }
      });
      console.log(`  ✓ 成功: ${rt}`);
      break;
    } catch (err) {
      console.log(`  ✗ ${rt}: ${err.message}`);
    }
  }
}

main().catch(err => console.error('失败:', err));
