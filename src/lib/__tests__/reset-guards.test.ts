import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  RESET_PROTECTED_DIRS,
  RESET_PROTECTED_FILES,
  isProtectedResetPath,
  resetAllPersistedData,
} from '@/lib/full-reset';

let sandbox: string;
let dataRoot: string;
let docsRoot: string;

beforeEach(() => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'qr-reset-'));
  dataRoot = path.join(sandbox, 'data');
  docsRoot = path.join(sandbox, 'docs');
  fs.mkdirSync(dataRoot, { recursive: true });
  fs.mkdirSync(docsRoot, { recursive: true });
});

afterEach(() => {
  fs.rmSync(sandbox, { recursive: true, force: true });
});

describe('全盘初始化的保护清单', () => {
  it('config.json 与跨进程锁目录（任意层级）都在白名单内', () => {
    expect(isProtectedResetPath('config.json')).toBe(true);
    expect(isProtectedResetPath('.locks/paper-account.lock')).toBe(true);
    expect(isProtectedResetPath('users/u_1/.locks/paper-account.lock')).toBe(true);
    expect(isProtectedResetPath('paper-account.json')).toBe(false);
    expect(isProtectedResetPath('users/u_1/paper-account.json')).toBe(false);
    expect(RESET_PROTECTED_FILES).toContain('config.json');
    expect(RESET_PROTECTED_DIRS).toContain('.locks');
  });

  it('初始化保留 config.json 与持有中的锁文件，删除账本', () => {
    fs.writeFileSync(path.join(dataRoot, 'config.json'), '{"tushareToken":"x"}');
    fs.writeFileSync(path.join(dataRoot, 'paper-account.json'), '{"cash":1}');
    fs.mkdirSync(path.join(dataRoot, '.locks'), { recursive: true });
    fs.writeFileSync(path.join(dataRoot, '.locks', 'paper-account.lock'), 'pid:token');

    const report = resetAllPersistedData({ dataRoot, docsRoot });

    expect(fs.existsSync(path.join(dataRoot, 'config.json'))).toBe(true);
    expect(fs.existsSync(path.join(dataRoot, '.locks', 'paper-account.lock'))).toBe(true);
    expect(fs.existsSync(path.join(dataRoot, 'paper-account.json'))).toBe(false);
    expect(report.keptFiles).toContain('config.json');
    expect(report.keptFiles).toContain('.locks/paper-account.lock');
  });
});
