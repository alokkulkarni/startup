import type { FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import { users, workspaces, workspaceMembers, subscriptions, passwordResetTokens } from '../db/schema.js'
import bcrypt from 'bcryptjs'
import { createHash, randomBytes } from 'crypto'
import { sendOtpEmail } from '../services/email.js'
import { sendPasswordResetEmail } from '../services/email.js'

// ── Helpers ───────────────────────────────────────────────────────────────────

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50)
}

async function uniqueSlug(db: any, base: string): Promise<string> {
  let slug = base, attempt = 0
  while (true) {
    const existing = await db.query.workspaces.findFirst({ where: (w: any, { eq }: any) => eq(w.slug, slug) })
    if (!existing) return slug
    slug = `${base}-${++attempt}`
  }
}

/** Verify a Cloudflare Turnstile captcha token. Returns true if valid. */
async function verifyCaptcha(token: string): Promise<boolean> {
  const secretKey = process.env.TURNSTILE_SECRET_KEY
  if (!secretKey) return false
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: secretKey, response: token }),
    })
    const data = await res.json() as { success: boolean }
    return data.success === true
  } catch {
    return false
  }
}

/** Generate a 6-digit OTP code */
function generateOtp(): string {
  return String(Math.floor(100000 + Math.random() * 900000))
}

/** Shared user provisioning — creates workspace, subscription, and members */
async function provisionNewUser(db: any, user: { id: string; email: string; name: string; plan: string }) {
  const slug = await uniqueSlug(db, slugify(user.name || user.email.split('@')[0]))
  const [workspace] = await db.insert(workspaces)
    .values({ name: `${user.name}'s Workspace`, slug, ownerId: user.id, plan: user.plan })
    .returning()
  await db.insert(workspaceMembers).values({ workspaceId: workspace.id, userId: user.id, role: 'owner' })
  if (user.plan !== 'free') {
    await db.insert(subscriptions)
      .values({ workspaceId: workspace.id, plan: user.plan, planTier: user.plan, status: 'active' })
      .onConflictDoNothing()
  }
  return workspace
}

function getAdminTier(email: string): string {
  const adminEmails = (process.env.ADMIN_EMAILS ?? '')
    .split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
  return adminEmails.includes(email.toLowerCase()) ? 'enterprise' : 'free'
}

async function ensureAdminTier(db: any, user: { id: string; email: string; plan: string }) {
  const tier = getAdminTier(user.email)
  if (tier === 'free' || user.plan === tier) return
  await db.update(users).set({ plan: tier, updatedAt: new Date() }).where(eq(users.id, user.id))
  ;(user as any).plan = tier
  const memberships = await db.query.workspaceMembers.findMany({
    where: (m: any, { eq }: any) => eq(m.userId, user.id),
  })
  for (const m of memberships) {
    await db.update(workspaces).set({ plan: tier, updatedAt: new Date() }).where(eq(workspaces.id, m.workspaceId))
    await db.insert(subscriptions)
      .values({ workspaceId: m.workspaceId, plan: tier, planTier: tier, status: 'active' })
      .onConflictDoUpdate({ target: subscriptions.workspaceId, set: { plan: tier, planTier: tier, status: 'active' } })
  }
}

// ── Routes ────────────────────────────────────────────────────────────────────

export async function authRoutes(app: FastifyInstance) {

  // ── OAuth Upsert (called by Auth.js signIn callback) ──────────────────────
  // This is an INTERNAL endpoint — called server-to-server from Auth.js callbacks.
  // Protected by X-Internal-Secret header matching AUTH_SECRET.
  app.post('/oauth/upsert', {
    schema: { tags: ['auth'], body: { type: 'object', required: ['provider', 'providerId', 'email'], properties: {
      provider: { type: 'string' }, providerId: { type: 'string' },
      email: { type: 'string' }, name: { type: 'string' }, avatarUrl: { type: 'string' },
    } } },
  }, async (request, reply) => {
    const secret = request.headers['x-internal-secret']
    const expected = process.env.AUTH_SECRET ?? process.env.JWT_SECRET
    if (!expected || secret !== expected) {
      return reply.code(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Invalid internal secret' } })
    }

    const { provider, providerId, email, name, avatarUrl } = request.body as {
      provider: string; providerId: string; email: string; name?: string; avatarUrl?: string
    }

    let isNew = false
    let user = await app.db.query.users.findFirst({
      where: (u: any, { and, eq }: any) => and(eq(u.authProvider, provider), eq(u.authProviderId, providerId)),
    })

    if (!user) {
      user = await app.db.query.users.findFirst({ where: (u: any, { eq }: any) => eq(u.email, email) })
      if (user) {
        const [updated] = await app.db.update(users)
          .set({ authProvider: provider, authProviderId: providerId, avatarUrl: avatarUrl ?? user.avatarUrl, emailVerified: true, updatedAt: new Date() })
          .where(eq(users.id, user.id))
          .returning()
        user = updated
        await ensureAdminTier(app.db, user)
      }
    }

    if (!user) {
      isNew = true
      const adminTier = getAdminTier(email)
      const [newUser] = await app.db.insert(users)
        .values({ email, name: name ?? email.split('@')[0], avatarUrl, authProvider: provider, authProviderId: providerId, plan: adminTier, emailVerified: true })
        .returning()
      user = newUser
      await provisionNewUser(app.db, user)
    } else {
      await ensureAdminTier(app.db, user)
    }

    return reply.send({ success: true, data: { user: { id: user.id, email: user.email, name: user.name, plan: user.plan }, isNew } })
  })

  // ── Credentials Verify (called by Auth.js Credentials authorize) ──────────
  // Verifies email + password without issuing a JWT — Auth.js handles the session.
  app.post('/email/verify', {
    schema: { tags: ['auth'], body: { type: 'object', required: ['email', 'password'], properties: {
      email: { type: 'string', format: 'email' }, password: { type: 'string' },
    } } },
  }, async (request, reply) => {
    const { email, password } = request.body as { email: string; password: string }

    const user = await app.db.query.users.findFirst({ where: (u: any, { eq }: any) => eq(u.email, email) })
    if (!user?.passwordHash) {
      return reply.code(401).send({ success: false, error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } })
    }
    const valid = await bcrypt.compare(password, user.passwordHash)
    if (!valid) {
      return reply.code(401).send({ success: false, error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } })
    }

    await ensureAdminTier(app.db, user)
    return reply.send({ success: true, data: { user: { id: user.id, email: user.email, name: user.name, avatarUrl: user.avatarUrl, plan: user.plan } } })
  })

  // ── Email Signup (provisions user so Auth.js can then sign in) ────────────
  app.post('/email/signup', {
    schema: { tags: ['auth'], body: { type: 'object', required: ['email', 'password', 'name'], properties: {
      email: { type: 'string', format: 'email' }, password: { type: 'string', minLength: 8 },
      name: { type: 'string', minLength: 1 }, captchaToken: { type: 'string' },
    } } },
  }, async (request, reply) => {
    const { email, password, name, captchaToken } = request.body as { email: string; password: string; name: string; captchaToken?: string }

    if (!captchaToken) {
      return reply.code(400).send({ success: false, error: { code: 'CAPTCHA_REQUIRED', message: 'Captcha verification is required' } })
    }
    const captchaOk = await verifyCaptcha(captchaToken)
    if (!captchaOk) {
      return reply.code(400).send({ success: false, error: { code: 'CAPTCHA_FAILED', message: 'Captcha verification failed. Please try again.' } })
    }

    const existing = await app.db.query.users.findFirst({ where: (u: any, { eq }: any) => eq(u.email, email) })
    if (existing) return reply.code(409).send({ success: false, error: { code: 'EMAIL_TAKEN', message: 'Email already registered' } })

    const passwordHash = await bcrypt.hash(password, 12)
    const adminTier = getAdminTier(email)

    const [user] = await app.db.insert(users)
      .values({ email, name, passwordHash, authProvider: 'email', plan: adminTier, emailVerified: false })
      .returning()
    await provisionNewUser(app.db, user)
    await sendOtpToUser(app, user)

    return reply.send({ success: true, data: { user: { id: user.id, email: user.email, name: user.name, plan: user.plan }, requiresVerification: true } })
  })

  // ── OTP send / verify ───────────────────────────────────────────────────────

  app.post('/otp/send', { schema: { tags: ['auth'], security: [{ bearerAuth: [] }] } }, async (request, reply) => {
    await (app as any).verifyAuth(request, reply)
    if (!request.user) return

    const user = await app.db.query.users.findFirst({ where: (u: any, { eq }: any) => eq(u.id, request.user!.id) })
    if (!user) return reply.code(404).send({ success: false, error: { code: 'USER_NOT_FOUND', message: 'User not found' } })
    if (user.emailVerified) return reply.send({ success: true, data: { message: 'Email already verified' } })

    // Rate limit OTP resends: max 3 per hour
    const attemptsKey = `otp_attempts:${user.id}`
    const attempts = await (app as any).redis.incr(attemptsKey)
    if (attempts === 1) await (app as any).redis.expire(attemptsKey, 3600)
    if (attempts > 3) {
      return reply.code(429).send({ success: false, error: { code: 'OTP_RATE_LIMIT', message: 'Too many verification attempts. Try again in an hour.' } })
    }

    await sendOtpToUser(app, user)
    return reply.send({ success: true, data: { message: 'Verification code sent' } })
  })

  app.post('/otp/verify', {
    schema: { tags: ['auth'], security: [{ bearerAuth: [] }], body: { type: 'object', required: ['code'], properties: { code: { type: 'string', minLength: 6, maxLength: 6 } } } },
  }, async (request, reply) => {
    await (app as any).verifyAuth(request, reply)
    if (!request.user) return

    const { code } = request.body as { code: string }
    const userId = request.user.id
    const stored = await (app as any).redis.get(`otp:${userId}`)

    if (!stored || stored !== code) {
      return reply.code(400).send({ success: false, error: { code: 'INVALID_OTP', message: 'Invalid or expired verification code' } })
    }

    await app.db.update(users).set({ emailVerified: true, updatedAt: new Date() }).where(eq(users.id, userId))
    await (app as any).redis.del(`otp:${userId}`)
    await (app as any).redis.del(`otp_attempts:${userId}`)

    return reply.send({ success: true, data: { message: 'Email verified successfully' } })
  })

  // ── Password Reset ─────────────────────────────────────────────────────────

  app.post('/password/reset', {
    schema: { tags: ['auth'], body: { type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email' } } } },
  }, async (request, reply) => {
    const { email } = request.body as { email: string }

    // Always return 200 to avoid email enumeration
    const user = await app.db.query.users.findFirst({ where: (u: any, { eq }: any) => eq(u.email, email) })
    if (user && user.authProvider === 'email') {
      const rawToken = randomBytes(32).toString('hex')
      const tokenHash = createHash('sha256').update(rawToken).digest('hex')
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000) // 24 hours

      // Invalidate any existing reset tokens for this user
      await app.db.update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(eq(passwordResetTokens.userId, user.id))

      await app.db.insert(passwordResetTokens).values({ userId: user.id, tokenHash, expiresAt })

      const resetUrl = `${process.env.APP_URL ?? 'http://localhost'}/reset-password?token=${rawToken}`
      await sendPasswordResetEmail(user.email, user.name, resetUrl)
    }

    return reply.send({ success: true, data: { message: 'If this email exists, a reset link has been sent.' } })
  })

  app.post('/password/confirm', {
    schema: { tags: ['auth'], body: { type: 'object', required: ['token', 'password'], properties: {
      token: { type: 'string' }, password: { type: 'string', minLength: 8 },
    } } },
  }, async (request, reply) => {
    const { token, password } = request.body as { token: string; password: string }

    const tokenHash = createHash('sha256').update(token).digest('hex')
    const resetToken = await app.db.query.passwordResetTokens.findFirst({
      where: (t: any, { eq, and, isNull }: any) => and(eq(t.tokenHash, tokenHash), isNull(t.usedAt)),
    })

    if (!resetToken || resetToken.expiresAt < new Date()) {
      return reply.code(400).send({ success: false, error: { code: 'INVALID_TOKEN', message: 'Invalid or expired reset token' } })
    }

    const passwordHash = await bcrypt.hash(password, 12)
    await app.db.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, resetToken.userId))
    await app.db.update(passwordResetTokens).set({ usedAt: new Date() }).where(eq(passwordResetTokens.id, resetToken.id))

    return reply.send({ success: true, data: { message: 'Password updated successfully. You can now sign in.' } })
  })

  // ── Session Me & Sync ───────────────────────────────────────────────────────

  app.get('/me', { schema: { tags: ['auth'], security: [{ bearerAuth: [] }] } }, async (request, reply) => {
    await (app as any).verifyAuth(request, reply)
    if (!request.user) return

    const user = await app.db.query.users.findFirst({ where: (u: any, { eq }: any) => eq(u.id, request.user!.id) })
    if (!user) return reply.code(404).send({ success: false, error: { code: 'USER_NOT_FOUND', message: 'User not found' } })

    return reply.send({ success: true, data: {
      id: user.id, email: user.email, name: user.name, avatarUrl: user.avatarUrl,
      plan: user.plan, emailVerified: user.emailVerified,
    } })
  })

  app.post('/sync', { schema: { tags: ['auth'], security: [{ bearerAuth: [] }] } }, async (request, reply) => {
    await (app as any).verifyAuth(request, reply)
    if (!request.user) return
    return reply.send({ success: true, data: { user: request.user } })
  })
}

// ── Shared helper ─────────────────────────────────────────────────────────────

async function sendOtpToUser(app: FastifyInstance, user: { id: string; email: string; name: string }) {
  const key = `otp:${user.id}`
  const ttl = await (app as any).redis.ttl(key)
  if (ttl > 9 * 60) return  // Already sent within last 60s — skip

  const code = generateOtp()
  await (app as any).redis.set(key, code, 'EX', 10 * 60)  // 10-minute TTL
  await sendOtpEmail(user.email, user.name, code)
}
