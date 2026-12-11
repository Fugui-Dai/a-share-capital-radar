import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Vitest 全局前置：把数据根重定向到临时目录。
 *
 * 为什么需要：`npm test` 里有大量真实的下单/审计路径（`executePaperOrder` →
 * `appendTradeAuditLog`）。不隔离的话，每跑一次测试都会往仓库 `data/` 里追加
 * 假成交与审计行，既污染「不可篡改流水」，也会让 `verify=1` 的链校验混入测试数据。
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qr-vitest-data-'));
process.env.QR_DATA_DIR = dir;

process.on('exit', () => {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup failure
  }
});
