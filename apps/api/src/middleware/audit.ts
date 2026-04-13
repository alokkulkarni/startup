import type { FastifyRequest, FastifyReply } from 'fastify'

// Skip audit logging for these paths (high-frequency, low-value)
const SKIP_PATHS = new Set(['/api/v1/health', '/api/docs'])

/**
 * onResponse hook that writes a row to audit_logs for every API request.
 * Runs after the response is sent — does not block the client.
 */
export async function auditMiddleware(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const url = request.url.split('?')[0] // strip query params
  if (SKIP_PATHS.has(url)) return

  const db = (request.server as any).db
  if (!db) return

  const userId = (request as any).user?.id ?? null
  const durationMs = Math.round(reply.elapsedTime ?? 0)

  try {
    await db.execute(
      `INSERT INTO audit_logs (user_id, action, method, route, status_code, ip, request_id, duration_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        userId,
        `${request.method} ${url}`,
        request.method,
        url,
        reply.statusCode,
        request.ip,
        request.id as string,
        durationMs,
      ]
    )
  } catch {
    // Audit logging must never break the request path — silently ignore errors
  }
}
