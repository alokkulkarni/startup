'use client'

import { createContext, useContext, useCallback, type ReactNode } from 'react'
import { useSession, signOut as nextAuthSignOut } from 'next-auth/react'

interface AuthUser {
  id: string
  email: string
  name: string
  image: string | null
  plan: string
}

interface AuthContextValue {
  user: AuthUser | null
  loading: boolean
  authenticated: boolean
  logout: () => void
}

const AuthContext = createContext<AuthContextValue>({
  user: null, loading: true, authenticated: false, logout: () => {},
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const { data: session, status } = useSession()

  const logout = useCallback(async () => {
    await nextAuthSignOut({ callbackUrl: '/logged-out' })
  }, [])

  const user: AuthUser | null = session?.user
    ? {
        id: session.user.id,
        email: session.user.email ?? '',
        name: session.user.name ?? '',
        image: session.user.image ?? null,
        plan: (session.user as any).plan ?? 'free',
      }
    : null

  return (
    <AuthContext.Provider value={{
      user,
      loading: status === 'loading',
      authenticated: status === 'authenticated',
      logout,
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
