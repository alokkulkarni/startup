import { withSentryConfig } from '@sentry/nextjs'

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // Next.js 15: promoted from experimental.serverComponentsExternalPackages
  serverExternalPackages: ['@forge/shared'],
  // Next.js 15: opt into React 19 concurrent features
  experimental: {
    reactCompiler: false,
  },
}

export default withSentryConfig(nextConfig, {
  // Sentry build-time config
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  // Silence Sentry CLI output during build unless debugging
  silent: process.env.CI !== 'true',
  // Upload source maps only in production builds
  widenClientFileUpload: true,
  reactComponentAnnotation: { enabled: true },
  // Disable telemetry
  telemetry: false,
  // Suppress auto-instrumentation warnings when SENTRY_DSN is not set (local dev)
  ...(process.env.SENTRY_DSN
    ? {}
    : { autoInstrumentServerFunctions: false, autoInstrumentMiddleware: false }),
})
