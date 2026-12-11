import { NextResponse, type NextRequest } from 'next/server';

const TENANT_COOKIE_NAME = 'qr_uid';
const TENANT_HEADER_NAME = 'x-qr-tenant';
const GUEST_ID_RE = /^u_[a-f0-9]{16}$/;
const OWNER_KEY_COOKIE_NAME = 'qr_owner';
const OWNER_KEY_QUERY = 'ownerKey';

/** 与 tenant-context.getConfiguredOwnerKey 保持一致：未配置（或不足 16 位）时不启用主机密钥校验。 */
function getConfiguredOwnerKey(): string | null {
  const k = (process.env.QR_OWNER_KEY ?? '').trim();
  return k.length >= 16 ? k : null;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  const bare = h.startsWith('[') ? h.slice(1, Math.max(1, h.indexOf(']'))) : h.split(':')[0];
  return bare === 'localhost' || bare === '::1' || bare === '::ffff:127.0.0.1' || /^127\./.test(bare);
}

function isRequestFromLoopback(request: NextRequest): boolean {
  const host = request.headers.get('host') ?? '';
  if (!isLoopbackHost(host)) return false;
  const xff = (request.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() ?? '';
  if (xff && !isLoopbackHost(xff)) return false;
  const xRealIp = (request.headers.get('x-real-ip') ?? '').trim();
  if (xRealIp && !isLoopbackHost(xRealIp)) return false;
  const ownerKey = getConfiguredOwnerKey();
  if (ownerKey) {
    const presented = request.cookies.get(OWNER_KEY_COOKIE_NAME)?.value ?? '';
    if (!constantTimeEqual(presented, ownerKey)) return false;
  }
  return true;
}

function newGuestId(): string {
  return `u_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

/**
 * 1) 生产模式请求日志（dev 模式 Next 自带日志）。
 * 2) 访客沙箱：非本机访问自动分配 `qr_uid` Cookie，路由层据此隔离到 data/users/<qr_uid>/。
 *    客户端自带的 x-qr-tenant 头一律删除，防止伪造他人租户。
 */
export function proxy(request: NextRequest) {
  if (process.env.NODE_ENV === 'production') {
    const now = new Date();
    const hh = String((now.getUTCHours() + 8) % 24).padStart(2, '0');
    const mm = String(now.getUTCMinutes()).padStart(2, '0');
    const ss = String(now.getUTCSeconds()).padStart(2, '0');
    // 主机密钥绝不写入日志
    const search = request.nextUrl.searchParams.has(OWNER_KEY_QUERY) ? '' : request.nextUrl.search || '';
    const pathWithQuery = request.nextUrl.pathname + search;
    console.log(` [${hh}:${mm}:${ss}] ${request.method} ${pathWithQuery}`);
  }

  // 主机密钥认领：本机浏览器访问 /?ownerKey=<QR_OWNER_KEY> 一次，写入 HttpOnly Cookie 后去掉 URL 中的密钥
  const ownerKey = getConfiguredOwnerKey();
  const presentedKey = request.nextUrl.searchParams.get(OWNER_KEY_QUERY);
  if (ownerKey && presentedKey !== null) {
    const clean = request.nextUrl.clone();
    clean.searchParams.delete(OWNER_KEY_QUERY);
    const redirect = NextResponse.redirect(clean);
    if (constantTimeEqual(presentedKey, ownerKey)) {
      redirect.cookies.set({
        name: OWNER_KEY_COOKIE_NAME,
        value: ownerKey,
        httpOnly: true,
        sameSite: 'strict',
        path: '/',
        maxAge: 31_536_000,
      });
    }
    return redirect;
  }

  const headers = new Headers(request.headers);
  headers.delete(TENANT_HEADER_NAME);

  const existing = request.cookies.get(TENANT_COOKIE_NAME)?.value ?? '';
  let issuedId: string | null = null;
  if (!isRequestFromLoopback(request) && !GUEST_ID_RE.test(existing)) {
    issuedId = newGuestId();
    headers.set(TENANT_HEADER_NAME, issuedId);
  }

  const response = NextResponse.next({ request: { headers } });
  if (issuedId) {
    response.cookies.set({
      name: TENANT_COOKIE_NAME,
      value: issuedId,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 31_536_000,
    });
  }
  return response;
}

export const config = {
  matcher: ['/', '/api/:path*'],
};
