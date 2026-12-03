import { database } from '../server/db.js';

if (!process.env.DATABASE_URL) {
  console.error('请先设置 DATABASE_URL。');
  process.exitCode = 1;
} else {
  try {
    await database();
    console.log('bcards 数据库迁移完成。');
  } catch (error) {
    const state = /^[A-Z0-9]{5}$/.test(error?.code ?? '') ? `（SQLSTATE ${error.code}）` : '';
    console.error(`bcards 数据库迁移失败${state}。请检查连接配置与 bcards schema 权限。`);
    process.exitCode = 1;
  }
}
