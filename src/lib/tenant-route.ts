import { NextResponse, type NextRequest } from 'next/server';
import {
  GUEST_FORBIDDEN_MESSAGE,
  isCurrentTenantOwner,
  runWithTenantFromRequest,
} from './tenant-context';

type RouteHandler = (req: NextRequest) => Response | Promise<Response>;

/**
 * 为 API 路由绑定多租户上下文：主机本机 → data/，访客 → data/users/<qr_uid>/。
 * `ownerOnly: true` 用于会影响全服或主机共享文件的写操作，访客直接 403。
 */
export function withTenantRoute(
  handler: RouteHandler,
  options?: { ownerOnly?: boolean }
): (req: NextRequest) => Promise<Response> {
  return (req: NextRequest) =>
    runWithTenantFromRequest(req, async () => {
      if (options?.ownerOnly && !isCurrentTenantOwner()) {
        return NextResponse.json(
          { error: GUEST_FORBIDDEN_MESSAGE, tenantMode: 'GUEST_SANDBOX' },
          { status: 403 }
        );
      }
      const res = await handler(req);
      if (req.method === 'GET' && !res.headers.has('Cache-Control')) {
        try {
          res.headers.set('Cache-Control', 'no-store, max-age=0');
        } catch {
          // immutable headers on some edge responses
        }
      }
      return res;
    });
}
