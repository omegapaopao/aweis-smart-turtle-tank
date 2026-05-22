const CloudBase = require('@cloudbase/manager-node');

const ENV_ID = 'turtle-tank-d3gn77kab50dd712a';
const SECRET_ID = process.env.TCB_SECRET_ID || 'your-secret-id';
const SECRET_KEY = process.env.TCB_SECRET_KEY || 'your-secret-key';
const MP_APPID = 'wxe5f53e0f59082608';

const manager = new CloudBase({
  secretId: SECRET_ID,
  secretKey: SECRET_KEY,
  envId: ENV_ID
});

async function main() {
  // 尝试 updateEnvInfo
  console.log('=== updateEnvInfo ===');
  try {
    const result = await manager.env.updateEnvInfo({
      EnvId: ENV_ID,
      WxAppEntrances: [{ AppId: MP_APPID, Status: "ENABLE" }]
    });
    console.log(JSON.stringify(result, null, 2));
    console.log('✓ 成功!');
  } catch (err) {
    console.log('失败:', err.message);
  }

  // 尝试 modifyClient (Client 可能指小程序)
  console.log('\n=== modifyClient ===');
  try {
    const result = await manager.env.modifyClient({
      EnvId: ENV_ID,
      Clients: [{ AppId: MP_APPID, Status: "ENABLE" }]
    });
    console.log(JSON.stringify(result, null, 2));
    console.log('✓ 成功!');
  } catch (err) {
    console.log('失败:', err.message);
  }

  // 尝试通过 tencentcloud SDK 调用 CreateWxAppEntrance
  console.log('\n=== 查找更多 API ===');
  const tc = require('tencentcloud-sdk-nodejs-tcb').tcb;
  const client = new tc.v20180608.Client({
    credential: { secretId: SECRET_ID, secretKey: SECRET_KEY },
    region: "ap-shanghai"
  });
  const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(client))
    .filter(n => n !== 'constructor');

  // 查找包含 Auth, Wx, Entrance, Source 的方法
  const relevant = methods.filter(m => /Auth|Wx|Entrance|Source|Client|Safe/i.test(m));
  console.log('相关方法:', relevant);

  // DescribeAuthDomains
  console.log('\n=== DescribeAuthDomains ===');
  try {
    const result = await client.DescribeAuthDomains({ EnvId: ENV_ID });
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.log('失败:', err.message);
  }

  // CreateAuthDomain — 试试创建安全域名
  console.log('\n=== CreateAuthDomain (添加小程序域名) ===');
  try {
    const result = await client.CreateAuthDomain({
      EnvId: ENV_ID,
      Domains: ["https://servicewechat.com"]
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.log('失败:', err.message);
  }
}

main();
