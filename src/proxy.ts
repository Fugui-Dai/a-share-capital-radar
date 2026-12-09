import { NextResponse, type NextRequest } from 'next/server';

const TENANT_COOKIE_NAME = 'qr_uid';
const TENANT_HEADER_NAME = 'x-qr-tenant';
const GUEST_ID_RE = /^u_[a-f0-9]{16}$/;

function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  const bare = h.startsWith('[') ? h.slice(1, Math.max(1, h.indexOf(']'))) : h.split(':')[0];
  return bare === 'localhost' || bare === '::1' || /^127\./.test(bare);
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
    const pathWithQuery = request.nextUrl.pathname + (request.nextUrl.search || '');
    console.log(` [${hh}:${mm}:${ss}] ${request.method} ${pathWithQuery}`);
  }

  const headers = new Headers(request.headers);
  headers.delete(TENANT_HEADER_NAME);

  const host = request.headers.get('host') ?? '';
  const existing = request.cookies.get(TENANT_COOKIE_NAME)?.value ?? '';
  let issuedId: string | null = null;
  if (!isLoopbackHost(host) && !GUEST_ID_RE.test(existing)) {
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
