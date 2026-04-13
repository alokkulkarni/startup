import { signIn, signOut } from 'next-auth/react'

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost/api'

/**
 * Sign in with a provider (github, google) or redirect to sign-in page.
 * For email/password, use signIn('credentials', { email, password }).
 */
export function login(provider: 'github' | 'google' = 'github', next = '/dashboard') {
  return signIn(provider, { callbackUrl: next })
}

export async function logout(): Promise<void> {
  await signOut({ callbackUrl: '/logged-out' })
}

/**
 * Check authentication status via the API (used server-side or for initial
 * hydration in places where the session hook is not available).
 */
export async function initAuth(): Promise<{ authenticated: boolean }> {
  try {
    const res = await fetch(`${API}/v1/users/me`, { credentials: 'include' })
    return { authenticated: res.ok }
  } catch {
    return { authenticated: false }
  }
}

/** Sign up a new email user via the API, then sign in with credentials. */
export async function signUpEmail(opts: { email: string; password: string; name: string; captchaToken: string }) {
  const res = await fetch(`${API}/v1/auth/email/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data?.error?.message ?? 'Signup failed')
  }
  const data = await res.json()
  if (!data.success) throw new Error(data?.error?.message ?? 'Signup failed')
  // Now sign in with Auth.js credentials provider
  return signIn('credentials', { email: opts.email, password: opts.password, callbackUrl: '/verify-email' })
}

/** Request a password reset email */
export async function requestPasswordReset(email: string): Promise<void> {
  const res = await fetch(`${API}/v1/auth/password/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  if (!res.ok) throw new Error('Password reset request failed')
}

/** Confirm a password reset with token */
export async function confirmPasswordReset(token: string, password: string): Promise<void> {
  const res = await fetch(`${API}/v1/auth/password/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password }),
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data?.error?.message ?? 'Password reset failed')
  }
}

// Legacy export — cookies are managed by Auth.js; no manual token handling needed
export function getToken(): string | undefined {
  return undefined
}
