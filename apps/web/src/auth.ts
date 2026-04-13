import NextAuth from 'next-auth'
import GitHub from 'next-auth/providers/github'
import Google from 'next-auth/providers/google'
import Credentials from 'next-auth/providers/credentials'

const API_URL = process.env.API_URL ?? 'http://localhost/api'
const INTERNAL_SECRET = process.env.AUTH_SECRET ?? ''

declare module 'next-auth' {
  interface User {
    plan?: string
  }
  interface Session {
    user: {
      id: string
      name?: string | null
      email?: string | null
      image?: string | null
      plan: string
    }
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    id?: string
    plan?: string
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: process.env.AUTH_SECRET,
  session: { strategy: 'jwt' },

  providers: [
    GitHub({
      clientId: process.env.GITHUB_LOGIN_CLIENT_ID,
      clientSecret: process.env.GITHUB_LOGIN_CLIENT_SECRET,
    }),

    Google({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    }),

    Credentials({
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null
        try {
          const res = await fetch(`${API_URL}/v1/auth/email/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: credentials.email,
              password: credentials.password,
            }),
          })
          if (!res.ok) return null
          const data = await res.json()
          if (!data.success || !data.data) return null
          const u = data.data.user
          return { id: u.id, email: u.email, name: u.name, image: u.avatarUrl, plan: u.plan }
        } catch {
          return null
        }
      },
    }),
  ],

  callbacks: {
    async signIn({ user, account }) {
      // OAuth providers: upsert user via API so workspace/subscription are created
      if (account?.provider === 'github' || account?.provider === 'google') {
        try {
          const res = await fetch(`${API_URL}/v1/auth/oauth/upsert`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Internal-Secret': INTERNAL_SECRET,
            },
            body: JSON.stringify({
              provider: account.provider,
              providerId: account.providerAccountId,
              email: user.email,
              name: user.name,
              avatarUrl: user.image,
            }),
          })
          if (!res.ok) return false
          const data = await res.json()
          if (!data.success) return false
          // Attach resolved user data (id, plan) for jwt callback
          user.id = data.data.user.id
          user.plan = data.data.user.plan
        } catch {
          return false
        }
      }
      return true
    },

    jwt({ token, user }) {
      if (user) {
        token.id = user.id
        token.plan = user.plan ?? 'free'
        token.picture = user.image
      }
      return token
    },

    session({ session, token }) {
      session.user.id = token.id as string
      session.user.plan = (token.plan as string) ?? 'free'
      return session
    },
  },

  pages: {
    signIn: '/login',
    error: '/login',
  },
})
