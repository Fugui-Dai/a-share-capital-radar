import { afterEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';

const KEY = 'k'.repeat(32);
const prev = process.env.QR_OWNER_KEY;

afterEach(() => {
  if (prev === undefined) delete process.env.QR_OWNER_KEY;
  else process.env.QR_OWNER_KEY = prev;
});

describe('主机密钥认领链路', () => {
  it('正确的 ownerKey 会写入 HttpOnly Cookie 并从 URL 剥离密钥', () => {
    process.env.QR_OWNER_KEY = KEY;
    const res = proxy(new NextRequest(`http://localhost:3000/?ownerKey=${KEY}`));
    const cookie = res.cookies.get('qr_owner');
    expect(cookie?.value).toBe(KEY);
    expect(cookie?.httpOnly).toBe(true);
    expect(res.headers.get('location')).toBe('http://localhost:3000/');
  });

  it('错误的 ownerKey 只剥离 URL，不签发 Cookie', () => {
    process.env.QR_OWNER_KEY = KEY;
    const res = proxy(new NextRequest('http://localhost:3000/?ownerKey=wrong-key-wrong-key'));
    expect(res.cookies.get('qr_owner')).toBeUndefined();
    expect(res.headers.get('location')).toBe('http://localhost:3000/');
  });

  it('未配置密钥时不进入认领分支', () => {
    delete process.env.QR_OWNER_KEY;
    const res = proxy(new NextRequest('http://localhost:3000/?ownerKey=whatever'));
    expect(res.cookies.get('qr_owner')).toBeUndefined();
    expect(res.headers.get('location')).toBeNull();
  });
});
