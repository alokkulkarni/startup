import fp from 'fastify-plugin'
import { decode } from '@auth/core/jwt'
import type { FastifyRequest, FastifyReply } from 'fastify'

// Auth.js v5 uses AUTH_SECRET for JWT encryption. The API shares this secret
// to decode sessions without requiring a DB lookup on every request.
const AUTH_SECRET = process.env.AUTH_SECRET ?? process.env.JWT_SECRET ?? 'forge-dev-secret-change-in-production'

// Cookie names used by Auth.js v5 (varies by HTTPS vs HTTP)
const SESSION_COOKIE_NAMES = [
  '__Secure-authjs.session-token', // HTTPS
  'authjs.session-token',           // HTTP / dev
]

export interface AuthUser {
  id: string
  email: string
  name: string
  plan: string
  roles: string[]
}

declare module 'fastify' {
  interface FastifyInstance {
    verifyAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>
  }
  interface FastifyRequest {
    user?: AuthUser
  }
}

export const authPlugin = fp(async app => {
  app.decorate('verifyAuth', async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    // 1. Try Bearer header first (service-to-service or mobile clients)
    let rawToken: string | undefined
    const authHeader = request.headers.authorization
    if (authHeader?.startsWith('Bearer ')) {
      rawToken = authHeader.slice(7)
    }

    // 2. Fall back to Auth.js session cookies
    if (!rawToken) {
      const cookies = (request.cookies as Record<string, string | undefined>) ?? {}
      for (const name of SESSION_COOKIE_NAMES) {
        if (cookies[name]) { rawToken = cookies[name]; break }
      }
    }

    if (!rawToken) {
      return reply.code(401).send({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Missing authentication token' },
      })
    }

    try {
      // Auth.js v5 encrypts JWTs using the AUTH_SECRET as a JWE key.
      // The salt is the cookie name (prefixed version for HTTPS, plain for HTTP).
      // We try both salts to support dev (HTTP) and production (HTTPS) environments.
      let payload: Record<string, unknown> | null = null

      for (const salt of SESSION_COOKIE_NAMES) {
        try {
          payload = await decode({
            token: rawToken,
            secret: AUTH_SECRET,
            salt,
          }) as Record<string, unknown> | null
          if (payload) break
        } catch {
          // Try next salt
        }
      }

      if (!payload || !payload.id) {
        return reply.code(401).send({
          success: false,
          error: { code: 'INVALID_TOKEN', message: 'Invalid or expired session' },
        })
      }

      request.user = {
        id: payload.id as string,
        email: (payload.email as string) ?? '',
        name: (payload.name as string) ?? '',
        plan: (payload.plan as string) ?? 'free',
        roles: (payload.roles as string[]) ?? [],
      }
    } catch (err: any) {
      return reply.code(401).send({
        success: false,
        error: { code: 'INVALID_TOKEN', message: 'Session verification failed' },
      })
    }
  })

  app.log.info('Auth.js JWT verification plugin ready')
})
