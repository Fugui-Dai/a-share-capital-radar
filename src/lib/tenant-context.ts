/**
 * 多租户隔离上下文（访客沙箱）
 *
 * - 主机本机访问（Host 为 localhost / 127.0.0.1 / [::1]，且转发来源为回环或本机网卡）→ 租户 `owner`，读写 `data/`。
 * - 其他任何来源（局域网 / 手机 / 他人电脑）→ 依据 Cookie `qr_uid` 分配独立租户，读写 `data/users/<qr_uid>/`，
 *   初始为全新 ¥100 万模拟账户，永远不会读取或修改主机主账户。
 * - 非请求上下文（服务端常驻自动驾驶、单元测试）默认 `owner`。
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const OWNER_TENANT_ID = 'owner' as const;
export const TENANT_COOKIE_NAME = 'qr_uid' as const;
export const TENANT_HEADER_NAME = 'x-qr-tenant' as const;
export const TENANT_COOKIE_MAX_AGE_SEC = 31_536_000;

const GUEST_ID_RE = /^u_[a-f0-9]{16}$/;

type TenantStore = { tenantId: string };

const globalForTenant = globalThis as unknown as {
  __qrTenantStorage__?: AsyncLocalStorage<TenantStore>;
};
const tenantStorage: AsyncLocalStorage<TenantStore> =
  globalForTenant.__qrTenantStorage__ ?? new AsyncLocalStorage<TenantStore>();
globalForTenant.__qrTenantStorage__ = tenantStorage;

export function sanitizeGuestTenantId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  return GUEST_ID_RE.test(v) ? v : null;
}

export function generateGuestTenantId(): string {
  return `u_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function stripPort(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    return end > 0 ? h.slice(1, end) : h;
  }
  const colonCount = (h.match(/:/g) ?? []).length;
  if (colonCount === 1) return h.split(':')[0];
  return h;
}

function isLoopbackAddress(addr: string): boolean {
  const a = stripPort(addr).replace(/^::ffff:/, '');
  return a === 'localhost' || a === '::1' || a === '0:0:0:0:0:0:0:1' || /^127\./.test(a);
}

function localInterfaceAddresses(): Set<string> {
  const set = new Set<string>();
  try {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const info of list ?? []) set.add(info.address.toLowerCase());
    }
  } catch {
    /* ignore */
  }
  return set;
}

function isOwnerSourceAddress(addr: string, locals: Set<string>): boolean {
  const a = stripPort(addr).replace(/^::ffff:/, '');
  return isLoopbackAddress(a) || locals.has(a);
}

export const OWNER_KEY_COOKIE_NAME = 'qr_owner' as const;

/** 可选主机密钥（.env.local 中 QR_OWNER_KEY，≥16 位）。未配置时保持原有回环判定行为。 */
export function getConfiguredOwnerKey(): string | null {
  const k = (process.env.QR_OWNER_KEY ?? '').trim();
  return k.length >= 16 ? k : null;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * 主机本机访问判定：Host 必须为回环；若存在转发来源头，其每一跳都必须是回环或本机网卡地址。
 * 注意 Host / X-Forwarded-For 均可被局域网客户端伪造；配置 QR_OWNER_KEY 后额外要求
 * HttpOnly Cookie `qr_owner` 与密钥一致，伪造请求头无法再冒充主机。
 */
export function isLoopbackOwnerRequest(req: Request): boolean {
  const host = req.headers.get('host') ?? '';
  if (!host || !isLoopbackAddress(host)) return false;
  const ownerKey = getConfiguredOwnerKey();
  if (ownerKey) {
    const presented = readCookie(req, OWNER_KEY_COOKIE_NAME) ?? '';
    if (!constantTimeEqual(presented, ownerKey)) return false;
  }
  const forwarded = [req.headers.get('x-forwarded-for'), req.headers.get('x-real-ip')]
    .filter((v): v is string => Boolean(v))
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter(Boolean);
  if (forwarded.length === 0) return true;
  const locals = localInterfaceAddresses();
  return forwarded.every((ip) => isOwnerSourceAddress(ip, locals));
}

function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get('cookie');
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** 从请求解析租户：不信任客户端自带的 owner 声明，只认回环判定或合法访客 ID。 */
export function resolveTenantIdFromRequest(req: Request): string {
  if (isLoopbackOwnerRequest(req)) return OWNER_TENANT_ID;
  const fromCookie = sanitizeGuestTenantId(readCookie(req, TENANT_COOKIE_NAME));
  if (fromCookie) return fromCookie;
  // 首次访问：proxy 已生成新 ID 写入请求头（客户端自带的同名头会被 proxy 删除）
  const fromHeader = sanitizeGuestTenantId(req.headers.get(TENANT_HEADER_NAME));
  if (fromHeader) return fromHeader;
  // 兜底：一次性临时沙箱，绝不回落到主机账户
  return generateGuestTenantId();
}

export function runWithTenant<T>(tenantId: string, fn: () => T): T {
  const id = tenantId === OWNER_TENANT_ID ? OWNER_TENANT_ID : sanitizeGuestTenantId(tenantId);
  if (!id) throw new Error(`非法租户 ID: ${tenantId}`);
  return tenantStorage.run({ tenantId: id }, fn);
}

export function runWithTenantFromRequest<T>(req: Request, fn: () => T): T {
  return runWithTenant(resolveTenantIdFromRequest(req), fn);
}

export function getCurrentTenantId(): string {
  return tenantStorage.getStore()?.tenantId ?? OWNER_TENANT_ID;
}

export function isCurrentTenantOwner(): boolean {
  return getCurrentTenantId() === OWNER_TENANT_ID;
}

/**
 * 数据根目录。默认 `<cwd>/data`；`QR_DATA_DIR` 可整体重定向（测试 / 只读副本）。
 * 所有「主机共享状态」文件都应经此解析，不要各自 `path.join(process.cwd(), 'data')`。
 */
export function getDataRoot(): string {
  const override = process.env.QR_DATA_DIR?.trim();
  const base = override ? path.resolve(override) : path.join(process.cwd(), 'data');
  if (!fs.existsSync(base)) fs.mkdirSync(base, { recursive: true });
  return base;
}

/** 当前租户的数据目录：owner → data/；访客 → data/users/<id>/（自动创建）。 */
export function getTenantDataDir(): string {
  const base = getDataRoot();
  const tenantId = getCurrentTenantId();
  const dir = tenantId === OWNER_TENANT_ID ? base : path.join(base, 'users', tenantId);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 用于进程内锁 / 缓存键的租户后缀。 */
export function tenantScopedKey(baseKey: string): string {
  return `${baseKey}:${getCurrentTenantId()}`;
}

export const GUEST_FORBIDDEN_MESSAGE = '访客沙箱无权修改主机全局设置（仅可操作自己的独立模拟账户）';
