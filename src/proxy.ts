import { NextResponse, type NextRequest } from 'next/server';

/**
 * Lightweight production access logger for `next start` so the local Windows
 * terminal displays real-time page & API request telemetry (dev mode already logs natively).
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
  return NextResponse.next();
}

export const config = {
  matcher: ['/', '/api/:path*'],
};
