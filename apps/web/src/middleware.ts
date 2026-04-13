import { auth } from './auth'
import { NextResponse } from 'next/server'

// Routes that require authentication
const PROTECTED_PREFIXES = ['/dashboard', '/settings', '/templates']
// Routes only for unauthenticated users (redirect to dashboard if signed in)
const AUTH_ONLY_ROUTES = ['/login', '/signup']

export default auth((req) => {
  const { nextUrl, auth: session } = req
  const isAuthenticated = !!session

  // Redirect unauthenticated users away from protected routes
  if (!isAuthenticated && PROTECTED_PREFIXES.some(p => nextUrl.pathname.startsWith(p))) {
    const loginUrl = new URL('/login', req.url)
    loginUrl.searchParams.set('callbackUrl', nextUrl.pathname)
    return NextResponse.redirect(loginUrl)
  }

  // Redirect authenticated users away from auth-only pages
  if (isAuthenticated && AUTH_ONLY_ROUTES.includes(nextUrl.pathname)) {
    return NextResponse.redirect(new URL('/dashboard', req.url))
  }

  return NextResponse.next()
})

export const config = {
  matcher: [
    // Match all routes except static assets, API auth routes, and Next internals
    '/((?!api/auth|_next/static|_next/image|favicon.ico|logo.svg|.*\\.png$|.*\\.svg$).*)',
  ],
}
