import type { FastifyInstance } from 'fastify'
import type Stripe from 'stripe'
import { z } from 'zod'
import { subscriptions, workspaceMembers, stripeWebhookEvents } from '../db/schema.js'
import { requireAuth } from '../middleware/auth.js'
import {
  getStripeClient,
  getOrCreateCustomer,
  createCheckoutSession,
  createPortalSession,
  processWebhookEvent,
  PLAN_LIMITS,
} from '../services/stripe.js'

const checkoutBodySchema = z.object({
  priceId: z.string().min(1, 'priceId is required'),
  successUrl: z.string().min(1, 'successUrl is required'),
  cancelUrl: z.string().min(1, 'cancelUrl is required'),
})

const portalBodySchema = z.object({
  returnUrl: z.string().optional(),
})

async function getDbUser(app: FastifyInstance, userId: string) {
  return app.db.query.users.findFirst({
    where: (u, { eq }) => eq(u.id, userId),
  })
}

/** Resolve the primary workspace ID for a user from the DB (JWT does not carry workspaceId). */
async function getPrimaryWorkspaceId(app: FastifyInstance, userId: string): Promise<string | null> {
  const membership = await app.db.query.workspaceMembers.findFirst({
    where: (m, { eq }) => eq(m.userId, userId),
    orderBy: (m, { asc }) => asc(m.joinedAt),
  })
  return membership?.workspaceId ?? null
}

export async function billingRoutes(app: FastifyInstance) {
  // POST /billing/checkout — Create Stripe checkout session
  app.post<{ Body: { priceId: string; successUrl: string; cancelUrl: string } }>(
    '/billing/checkout',
    async (request, reply) => {
      if (!(await requireAuth(request, reply))) return

      const parsed = checkoutBodySchema.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({
          error: parsed.error.errors[0].message,
        })
      }
      const { priceId, successUrl, cancelUrl } = parsed.data
      const userId = request.user!.id
      const email = request.user!.email

      const workspaceId = await getPrimaryWorkspaceId(app, userId)
      if (!workspaceId) {
        return reply.code(400).send({ error: 'No workspace found. Create a workspace first.' })
      }

      let stripe: ReturnType<typeof getStripeClient>
      try {
        stripe = getStripeClient()
      } catch {
        return reply.code(503).send({
          error: 'Payments are not configured yet. Please contact support to upgrade your plan.',
        })
      }

      const customerId = await getOrCreateCustomer(stripe, userId, email)

      // Upsert subscription with the Stripe customer ID
      await (app.db as any)
        .insert(subscriptions)
        .values({ workspaceId, stripeCustomerId: customerId, plan: 'free', status: 'active' })
        .onConflictDoUpdate({
          target: subscriptions.workspaceId,
          set: { stripeCustomerId: customerId },
        })

      const session = await createCheckoutSession(stripe, {
        customerId,
        priceId,
        userId,
        workspaceId,
        successUrl,
        cancelUrl,
      })

      return reply.code(200).send({ url: session.url })
    },
  )

  // POST /billing/portal — Create Stripe billing portal session
  app.post<{ Body: { returnUrl?: string } }>(
    '/billing/portal',
    async (request, reply) => {
      if (!(await requireAuth(request, reply))) return

      const workspaceId = await getPrimaryWorkspaceId(app, request.user!.id)
      const returnUrl = (request.body as any)?.returnUrl ?? (process.env.APP_URL ?? 'http://localhost')

      const sub = workspaceId
        ? await app.db.query.subscriptions.findFirst({
            where: (s, { eq }) => eq(s.workspaceId, workspaceId),
          })
        : null

      if (!sub?.stripeCustomerId) {
        return reply.code(400).send({
          error: 'No Stripe customer found. Start a subscription first.',
        })
      }

      let stripe: ReturnType<typeof getStripeClient>
      try {
        stripe = getStripeClient()
      } catch {
        return reply.code(503).send({
          error: 'Payments are not configured yet. Please contact support.',
        })
      }
      const session = await createPortalSession(stripe, sub.stripeCustomerId, returnUrl)

      return reply.code(200).send({ url: session.url })
    },
  )

  // POST /billing/webhook — Stripe webhook (no auth, raw body, always verified)
  app.post('/billing/webhook', async (request, reply) => {
    const sig = request.headers['stripe-signature']
    if (!sig) {
      return reply.code(400).send({ error: 'Missing Stripe-Signature header' })
    }

    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET
    if (!webhookSecret) {
      app.log.error('[billing/webhook] STRIPE_WEBHOOK_SECRET is not set — rejecting webhook')
      return reply.code(503).send({ error: 'Webhook secret not configured' })
    }

    let stripe: ReturnType<typeof getStripeClient>
    try {
      stripe = getStripeClient()
    } catch {
      return reply.code(503).send({ error: 'Stripe not configured' })
    }

    // rawBody is captured by the addContentTypeParser in server.ts
    const rawBody = (request as any).rawBody
    if (!rawBody) {
      app.log.error('[billing/webhook] rawBody missing — cannot verify Stripe signature')
      return reply.code(400).send({ error: 'Raw body unavailable — signature cannot be verified' })
    }

    let event: Stripe.Event
    try {
      event = stripe.webhooks.constructEvent(rawBody, sig as string, webhookSecret)
    } catch (err: any) {
      app.log.warn({ msg: '[billing/webhook] Signature verification failed', error: err.message })
      return reply.code(400).send({ error: 'Invalid webhook signature' })
    }

    // ── Idempotency check ──────────────────────────────────────────────────
    const existing = await app.db.query.stripeWebhookEvents.findFirst({
      where: (e: any, { eq }: any) => eq(e.stripeEventId, event.id),
    })
    if (existing) {
      app.log.info({ msg: '[billing/webhook] Duplicate event — skipping', eventId: event.id })
      return reply.code(200).send({ received: true, duplicate: true })
    }

    try {
      await processWebhookEvent(app.db, event)
      await app.db.insert(stripeWebhookEvents).values({
        stripeEventId: event.id,
        eventType: event.type,
        status: 'processed',
      })
    } catch (err: any) {
      app.log.error({ msg: '[billing/webhook] Processing failed', eventId: event.id, error: err.message })
      await app.db.insert(stripeWebhookEvents).values({
        stripeEventId: event.id,
        eventType: event.type,
        status: 'failed',
        errorMessage: err.message,
      }).onConflictDoNothing()
      return reply.code(500).send({ error: 'Webhook processing failed' })
    }

    return reply.code(200).send({ received: true })
  })

  // GET /billing/subscription — Current subscription info
  app.get('/billing/subscription', async (request, reply) => {
    if (!(await requireAuth(request, reply))) return

    const workspaceId = await getPrimaryWorkspaceId(app, request.user!.id)

    const sub = workspaceId
      ? await app.db.query.subscriptions.findFirst({
          where: (s, { eq }) => eq(s.workspaceId, workspaceId),
        })
      : null

    const tier = ((sub?.planTier ?? sub?.plan ?? 'free') as string) as keyof typeof PLAN_LIMITS
    const limits = PLAN_LIMITS[tier] ?? PLAN_LIMITS.free
    const periodEnd = sub?.periodEnd?.toISOString() ?? sub?.currentPeriodEnd?.toISOString() ?? null

    return reply.code(200).send({
      tier,
      status: sub?.status ?? 'active',
      periodEnd,
      cancelAtPeriodEnd: sub?.cancelAtPeriodEnd ?? false,
      limits,
    })
  })

  // GET /billing/usage — Current AI usage today
  app.get('/billing/usage', async (request, reply) => {
    if (!(await requireAuth(request, reply))) return

    const dbUser = await getDbUser(app, request.user!.id)
    if (!dbUser) {
      return reply.code(404).send({ error: 'User not found. Call /auth/sync first.' })
    }

    const rateLimitKey = `ratelimit:ai:${dbUser.id}`
    const [usedStr, ttl] = await Promise.all([
      app.redis.get(rateLimitKey),
      app.redis.ttl(rateLimitKey),
    ])
    const used = usedStr ? parseInt(usedStr, 10) : 0

    const workspaceId = await getPrimaryWorkspaceId(app, request.user!.id)
    const sub = workspaceId
      ? await app.db.query.subscriptions.findFirst({
          where: (s, { eq }) => eq(s.workspaceId, workspaceId),
        })
      : null

    const tier = ((sub?.planTier ?? sub?.plan ?? 'free') as string) as keyof typeof PLAN_LIMITS
    const limit = (PLAN_LIMITS[tier] ?? PLAN_LIMITS.free).aiRequestsPerDay

    const resetAt =
      typeof ttl === 'number' && ttl > 0
        ? new Date(Date.now() + ttl * 1000).toISOString()
        : new Date(Date.now() + 86400 * 1000).toISOString()

    return reply.code(200).send({ used, limit, tier, resetAt })
  })
}
