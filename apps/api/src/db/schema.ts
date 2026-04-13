import {
  pgTable, uuid, text, varchar, timestamp, boolean, integer, jsonb, index, uniqueIndex, unique, numeric
} from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'

// ── Users ────────────────────────────────────────────────────────────────────
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  avatarUrl: text('avatar_url'),
  plan: text('plan').notNull().default('free'),
  authProvider: text('auth_provider'), // 'github' | 'google' | 'email'
  authProviderId: text('auth_provider_id'), // OAuth user ID or null for email
  passwordHash: text('password_hash'), // bcrypt hash, only for email accounts
  emailVerified: boolean('email_verified').notNull().default(false),
  onboardingCompleted: boolean('onboarding_completed').notNull().default(false),
  onboardingStep: integer('onboarding_step').notNull().default(0),
  // AI usage budget tracking
  aiTokensUsedThisMonth: integer('ai_tokens_used_this_month').notNull().default(0),
  aiTokensResetAt: timestamp('ai_tokens_reset_at'),
  deletedAt: timestamp('deleted_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, t => ({
  emailIdx: uniqueIndex('users_email_idx').on(t.email),
}))

// ── Workspaces ───────────────────────────────────────────────────────────────
export const workspaces = pgTable('workspaces', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  plan: text('plan').notNull().default('free'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, t => ({
  slugIdx: uniqueIndex('workspaces_slug_idx').on(t.slug),
  ownerIdx: index('workspaces_owner_idx').on(t.ownerId),
}))

// ── Workspace Members ────────────────────────────────────────────────────────
export const workspaceMembers = pgTable('workspace_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: text('role').notNull().default('member'),
  joinedAt: timestamp('joined_at').notNull().defaultNow(),
}, t => ({
  memberIdx: uniqueIndex('workspace_members_idx').on(t.workspaceId, t.userId),
}))

// ── Projects ─────────────────────────────────────────────────────────────────
export const projects = pgTable('projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  framework: text('framework').notNull().default('react'),
  status: text('status').notNull().default('active'),
  thumbnail: text('thumbnail'),
  githubRepoUrl: text('github_repo_url'),
  githubRepoOwner: text('github_repo_owner'),
  githubRepoName: text('github_repo_name'),
  githubDefaultBranch: text('github_default_branch').default('main'),
  githubLastPushedSha: text('github_last_pushed_sha'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, t => ({
  workspaceIdx: index('projects_workspace_idx').on(t.workspaceId),
}))

// ── Project Files ─────────────────────────────────────────────────────────────
export const projectFiles = pgTable('project_files', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  path: text('path').notNull(),
  content: text('content').notNull().default(''),
  mimeType: text('mime_type').notNull().default('text/plain'),
  sizeBytes: integer('size_bytes').notNull().default(0),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, t => ({
  projectFileIdx: uniqueIndex('project_files_idx').on(t.projectId, t.path),
}))

// ── AI Conversations ──────────────────────────────────────────────────────────
export const aiConversations = pgTable('ai_conversations', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

// ── AI Messages ───────────────────────────────────────────────────────────────
export const aiMessages = pgTable('ai_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id').notNull().references(() => aiConversations.id, { onDelete: 'cascade' }),
  role: text('role').notNull(),
  content: text('content').notNull(),
  tokensUsed: integer('tokens_used'),
  model: text('model'),
  costUsd: text('cost_usd'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, t => ({
  convIdx: index('ai_messages_conv_idx').on(t.conversationId),
}))

// ── Relations ────────────────────────────────────────────────────────────────
export const usersRelations = relations(users, ({ many }) => ({
  workspaces: many(workspaces),
  memberships: many(workspaceMembers),
  githubConnections: many(githubConnections),
}))

export const workspacesRelations = relations(workspaces, ({ one, many }) => ({
  owner: one(users, { fields: [workspaces.ownerId], references: [users.id] }),
  members: many(workspaceMembers),
  projects: many(projects),
  invitations: many(workspaceInvitations),
}))

export const projectsRelations = relations(projects, ({ one, many }) => ({
  workspace: one(workspaces, { fields: [projects.workspaceId], references: [workspaces.id] }),
  files: many(projectFiles),
  conversations: many(aiConversations),
  snapshots: many(projectSnapshots),
  deployments: many(deployments),
  envVars: many(projectEnvVars),
}))

export const aiConversationsRelations = relations(aiConversations, ({ one, many }) => ({
  project: one(projects, { fields: [aiConversations.projectId], references: [projects.id] }),
  messages: many(aiMessages),
}))

export const workspaceMembersRelations = relations(workspaceMembers, ({ one }) => ({
  workspace: one(workspaces, { fields: [workspaceMembers.workspaceId], references: [workspaces.id] }),
  user: one(users, { fields: [workspaceMembers.userId], references: [users.id] }),
}))

// ── Subscriptions ─────────────────────────────────────────────────────────────
export const subscriptions = pgTable('subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }).unique(),
  plan: text('plan').notNull().default('free'),
  status: text('status').notNull().default('active'),
  stripeCustomerId: text('stripe_customer_id'),
  stripeSubscriptionId: text('stripe_subscription_id'),
  stripePriceId: varchar('stripe_price_id', { length: 255 }),
  planTier: varchar('plan_tier', { length: 50 }).default('free').notNull(),
  currentPeriodEnd: timestamp('current_period_end'),
  periodStart: timestamp('period_start'),
  periodEnd: timestamp('period_end'),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, t => ({
  workspaceIdx: uniqueIndex('subscriptions_workspace_idx').on(t.workspaceId),
}))

export const subscriptionsRelations = relations(subscriptions, ({ one }) => ({
  workspace: one(workspaces, { fields: [subscriptions.workspaceId], references: [workspaces.id] }),
}))

export const aiMessagesRelations = relations(aiMessages, ({ one }) => ({
  conversation: one(aiConversations, { fields: [aiMessages.conversationId], references: [aiConversations.id] }),
}))

// ── Project Snapshots ─────────────────────────────────────────────────────────
export const projectSnapshots = pgTable('project_snapshots', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  filesJson: jsonb('files_json').notNull().default([]),
  triggeredBy: text('triggered_by').notNull().default('ai'),
  description: text('description'),
  label: text('label'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const projectSnapshotsRelations = relations(projectSnapshots, ({ one }) => ({
  project: one(projects, { fields: [projectSnapshots.projectId], references: [projects.id] }),
}))

// ── Deployments ───────────────────────────────────────────────────────────────
export const deployments = pgTable('deployments', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull().default('vercel'),
  status: text('status').notNull().default('pending'),
  providerId: text('provider_id'),
  deployUrl: text('deploy_url'),
  errorMessage: text('error_message'),
  snapshotId: uuid('snapshot_id').references(() => projectSnapshots.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const projectEnvVars = pgTable('project_env_vars', {
  id: uuid('id').primaryKey().defaultRandom(),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  valueEnc: text('value_enc').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  uniqueKey: uniqueIndex('env_vars_project_key_idx').on(t.projectId, t.key),
}))

export const deploymentsRelations = relations(deployments, ({ one }) => ({
  project: one(projects, { fields: [deployments.projectId], references: [projects.id] }),
}))

export const projectEnvVarsRelations = relations(projectEnvVars, ({ one }) => ({
  project: one(projects, { fields: [projectEnvVars.projectId], references: [projects.id] }),
}))

// ── GitHub Connections ────────────────────────────────────────────────────────
export const githubConnections = pgTable('github_connections', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  githubUserId: integer('github_user_id').notNull(),
  githubLogin: text('github_login').notNull(),
  githubName: text('github_name'),
  githubAvatarUrl: text('github_avatar_url'),
  encryptedToken: text('encrypted_token').notNull(),
  tokenScope: text('token_scope').notNull().default('repo,read:user'),
  connectedAt: timestamp('connected_at').defaultNow().notNull(),
}, (t) => ({
  userIdUnique: unique().on(t.userId),
}))

export const githubConnectionsRelations = relations(githubConnections, ({ one }) => ({
  user: one(users, { fields: [githubConnections.userId], references: [users.id] }),
}))

// ── Templates ─────────────────────────────────────────────────────────────────
export const templates = pgTable('templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  description: text('description').notNull(),
  category: text('category').notNull().default('other'),
  framework: text('framework').notNull().default('react'),
  filesJson: jsonb('files_json').notNull().default([]),
  thumbnailUrl: text('thumbnail_url'),
  useCount: integer('use_count').notNull().default(0),
  avgRating: text('avg_rating').notNull().default('0'),
  ratingCount: integer('rating_count').notNull().default(0),
  isOfficial: boolean('is_official').notNull().default(false),
  isPublic: boolean('is_public').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

export const templateRatings = pgTable('template_ratings', {
  id: uuid('id').primaryKey().defaultRandom(),
  templateId: uuid('template_id').notNull().references(() => templates.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  rating: integer('rating').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => ({
  userTemplateUniq: unique().on(t.templateId, t.userId),
}))

export const templatesRelations = relations(templates, ({ many }) => ({
  ratings: many(templateRatings),
}))

export const templateRatingsRelations = relations(templateRatings, ({ one }) => ({
  template: one(templates, { fields: [templateRatings.templateId], references: [templates.id] }),
  user: one(users, { fields: [templateRatings.userId], references: [users.id] }),
}))

// ── Workspace Invitations ─────────────────────────────────────────────────────
export const workspaceInvitations = pgTable('workspace_invitations', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  invitedBy: uuid('invited_by').notNull().references(() => users.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  role: text('role').notNull().default('viewer'),
  token: text('token').notNull().unique(),
  status: text('status').notNull().default('pending'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, t => ({
  workspaceIdx: index('workspace_invitations_workspace_idx').on(t.workspaceId),
  tokenIdx: uniqueIndex('workspace_invitations_token_idx').on(t.token),
  emailIdx: index('workspace_invitations_email_idx').on(t.email),
}))

// ── Presence Sessions ─────────────────────────────────────────────────────────
export const presenceSessions = pgTable('presence_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  status: text('status').notNull().default('online'),
}, t => ({
  uniqueIdx: uniqueIndex('presence_sessions_unique_idx').on(t.workspaceId, t.userId),
}))

export const workspaceInvitationsRelations = relations(workspaceInvitations, ({ one }) => ({
  workspace: one(workspaces, { fields: [workspaceInvitations.workspaceId], references: [workspaces.id] }),
  invitedByUser: one(users, { fields: [workspaceInvitations.invitedBy], references: [users.id] }),
}))

export const presenceSessionsRelations = relations(presenceSessions, ({ one }) => ({
  workspace: one(workspaces, { fields: [presenceSessions.workspaceId], references: [workspaces.id] }),
  user: one(users, { fields: [presenceSessions.userId], references: [users.id] }),
}))

// ── Analytics Events ──────────────────────────────────────────────────────────
export const analyticsEvents = pgTable('analytics_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  eventType: text('event_type').notNull(),
  metadata: jsonb('metadata').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => ({
  workspaceIdx: index('analytics_events_workspace_idx').on(t.workspaceId),
  typeIdx: index('analytics_events_type_idx').on(t.eventType),
  createdIdx: index('analytics_events_created_idx').on(t.createdAt),
  projectIdx: index('analytics_events_project_idx').on(t.projectId),
}))

export const analyticsEventsRelations = relations(analyticsEvents, ({ one }) => ({
  workspace: one(workspaces, { fields: [analyticsEvents.workspaceId], references: [workspaces.id] }),
  project: one(projects, { fields: [analyticsEvents.projectId], references: [projects.id] }),
  user: one(users, { fields: [analyticsEvents.userId], references: [users.id] }),
}))

// ── Audit Logs ────────────────────────────────────────────────────────────────
export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  action: text('action').notNull(),       // e.g. 'GET /api/v1/projects'
  method: text('method').notNull(),
  route: text('route').notNull(),
  statusCode: integer('status_code').notNull(),
  ip: text('ip'),
  requestId: text('request_id'),
  durationMs: integer('duration_ms'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => ({
  userIdx: index('audit_logs_user_idx').on(t.userId),
  createdIdx: index('audit_logs_created_idx').on(t.createdAt),
}))

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  user: one(users, { fields: [auditLogs.userId], references: [users.id] }),
}))

// ── Stripe Webhook Events (idempotency) ───────────────────────────────────────
export const stripeWebhookEvents = pgTable('stripe_webhook_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  stripeEventId: text('stripe_event_id').notNull().unique(),
  eventType: text('event_type').notNull(),
  status: text('status').notNull().default('processed'), // 'processed' | 'failed'
  errorMessage: text('error_message'),
  processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
}, t => ({
  eventIdIdx: uniqueIndex('stripe_webhook_events_event_id_idx').on(t.stripeEventId),
}))

// ── Password Reset Tokens ─────────────────────────────────────────────────────
export const passwordResetTokens = pgTable('password_reset_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(), // SHA-256 of the raw token
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => ({
  tokenHashIdx: uniqueIndex('password_reset_tokens_hash_idx').on(t.tokenHash),
  userIdx: index('password_reset_tokens_user_idx').on(t.userId),
}))
