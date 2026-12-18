import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createClient } from '../../../../lib/supabase/server';

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function signHs256Jwt(payload: Record<string, unknown>, secret: string): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const sig = crypto.createHmac('sha256', secret).update(data).digest();
  return `${data}.${base64UrlEncode(sig)}`;
}

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: profile, error: profileErr } = await supabase
      .from('users')
      .select('role, is_active')
      .eq('id', user.id)
      .maybeSingle();

    if (profileErr || !profile || profile.is_active === false) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const role = (profile.role ?? '').trim().toLowerCase();
    if (role !== 'admin') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const siteUrl = (process.env.METABASE_SITE_URL ?? '').trim().replace(/\/+$/, '');
    const secretKey = (process.env.METABASE_SECRET_KEY ?? '').trim();
    const dashboardIdRaw = (process.env.METABASE_DASHBOARD_ID ?? '').trim();
    const dashboardId = Number(dashboardIdRaw);

    if (!siteUrl || !secretKey || !Number.isInteger(dashboardId) || dashboardId <= 0) {
      return NextResponse.json(
        { configured: false, online: false },
        { status: 200, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    // Validate METABASE_SITE_URL is a well-formed http(s) URL
    let parsedSiteUrl: URL;
    try {
      parsedSiteUrl = new URL(siteUrl);
      if (parsedSiteUrl.protocol !== 'http:' && parsedSiteUrl.protocol !== 'https:') {
        throw new Error('unsupported_protocol');
      }
    } catch {
      return NextResponse.json(
        { configured: true, online: false, reason: 'invalid_url' },
        { status: 200, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    // Lightweight reachability probe before issuing signed embed URL
    let isOnline = false;
    let offlineReason = 'network_error';
    let statusCode: number | undefined;
    try {
      const healthRes = await fetch(`${parsedSiteUrl.origin}${parsedSiteUrl.pathname.replace(/\/+$/, '')}/api/health`, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      statusCode = healthRes.status;

      if (!healthRes.ok) {
        offlineReason = `http_${healthRes.status}`;
      } else {
        const contentType = (healthRes.headers.get('content-type') ?? '').toLowerCase();
        if (contentType.includes('application/json')) {
          try {
            const body = (await healthRes.json()) as { status?: string };
            if (body?.status === 'ok') {
              isOnline = true;
            } else {
              offlineReason = 'unhealthy_status';
            }
          } catch {
            // Tolerate HTTP 200 OK even if JSON body cannot be parsed
            isOnline = true;
          }
        } else {
          isOnline = true;
        }
      }
    } catch (err: unknown) {
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'TimeoutError' || errName === 'AbortError') {
        offlineReason = 'timeout';
      } else {
        offlineReason = 'network_error';
      }
    }

    if (!isOnline) {
      return NextResponse.json(
        {
          configured: true,
          online: false,
          reason: offlineReason,
          ...(typeof statusCode === 'number' ? { statusCode } : {}),
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const exp = Math.floor(Date.now() / 1000) + 600; // 10 minutes
    const token = signHs256Jwt(
      {
        resource: { dashboard: dashboardId },
        params: {},
        exp,
      },
      secretKey
    );

    const embedUrl = `${siteUrl}/embed/dashboard/${token}#bordered=false&titled=false`;

    return NextResponse.json(
      {
        configured: true,
        online: true,
        embedUrl,
        expiresAt: exp * 1000,
      },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
      }
    );
  } catch {
    return NextResponse.json(
      { configured: false, online: false },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
