import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

const PUBLIC_AUTH_PATHS = new Set([
  '/',
  '/login',
  '/daftar',
  '/lupa-kata-laluan',
  '/reset-password',
  '/auth/callback',
]);

function redirectWithCookies(request: NextRequest, targetPath: string, response: NextResponse) {
  const url = request.nextUrl.clone();
  url.pathname = targetPath;
  url.search = '';
  const redirectRes = NextResponse.redirect(url);
  response.cookies.getAll().forEach((cookie) => {
    redirectRes.cookies.set(cookie.name, cookie.value, cookie);
  });
  return redirectRes;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Always allow API routes and static assets through untouched
  if (
    pathname.startsWith('/api/') ||
    pathname.startsWith('/_next/') ||
    pathname === '/favicon.ico' ||
    /\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map|woff2?)$/i.test(pathname)
  ) {
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return response;
  }

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        // Official @supabase/ssr pattern: pass `request` directly so mutated cookies
        // are forwarded to downstream Server Components and Route Handlers.
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isPublicAuthRoute = PUBLIC_AUTH_PATHS.has(pathname);
  const isProtectedRoute =
    pathname.startsWith('/admin') ||
    pathname.startsWith('/dashboard') ||
    pathname.startsWith('/staf') ||
    pathname.startsWith('/officer') ||
    pathname.startsWith('/user');

  // Unauthenticated visitor
  if (!user) {
    if (isProtectedRoute) {
      return redirectWithCookies(request, '/', response);
    }
    return response;
  }

  // Authenticated user: resolve role once for routing/RBAC
  const { data: profile, error: profileError } = await supabase
    .from('users')
    .select('role, is_active')
    .eq('id', user.id)
    .maybeSingle();

  // Never falsely kick out an authenticated user on a transient DB/network error
  if (profileError) {
    return response;
  }

  // Inactive or missing profile: allow public auth routes, block protected routes
  if (!profile || profile.is_active === false) {
    if (isProtectedRoute) {
      return redirectWithCookies(request, '/', response);
    }
    return response;
  }

  const role = (profile.role ?? '').trim().toLowerCase();
  const homeForRole =
    role === 'admin' ? '/admin' : role === 'officer' ? '/dashboard' : '/staf';

  // Authenticated user visiting login/public auth page -> send to their matching portal
  if (isPublicAuthRoute) {
    return redirectWithCookies(request, homeForRole, response);
  }

  // Alias routes /officer/* and /user/*
  if (pathname.startsWith('/officer')) {
    return redirectWithCookies(request, role === 'officer' ? '/dashboard' : homeForRole, response);
  }
  if (pathname.startsWith('/user')) {
    return redirectWithCookies(request, role === 'user' ? '/staf' : homeForRole, response);
  }

  // KEW.PS-8 routes are strictly Admin-only
  if (pathname.includes('/kewps8')) {
    if (role !== 'admin') {
      return redirectWithCookies(request, homeForRole, response);
    }
    return response;
  }

  // Strict 1-to-1 role-to-portal isolation:
  // Admin -> /admin/* only
  // Officer -> /dashboard/* only
  // User -> /staf/* only
  if (pathname.startsWith('/admin') && role !== 'admin') {
    return redirectWithCookies(request, homeForRole, response);
  }

  if (pathname.startsWith('/dashboard') && role !== 'officer') {
    return redirectWithCookies(request, homeForRole, response);
  }

  if (pathname.startsWith('/staf') && (role === 'admin' || role === 'officer')) {
    return redirectWithCookies(request, homeForRole, response);
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
