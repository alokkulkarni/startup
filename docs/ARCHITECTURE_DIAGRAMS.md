# Forge AI — Architecture Diagrams

> **Forge AI** is an AI-powered full-stack code editor that enables developers to build, preview, and deploy web applications through natural language conversation. This document provides a comprehensive architectural overview using C4 model diagrams, sequence diagrams, data flow diagrams, and entity-relationship diagrams — all rendered in Mermaid.

---

## Table of Contents

1. [System Context Diagram (C4 Level 1)](#1-system-context-diagram-c4-level-1)
2. [Container Diagram (C4 Level 2)](#2-container-diagram-c4-level-2)
3. [Component Diagram — Frontend](#3-component-diagram--frontend)
4. [Component Diagram — Backend API](#4-component-diagram--backend-api)
5. [Sequence Diagram — AI Chat Flow](#5-sequence-diagram--ai-chat-flow)
6. [Sequence Diagram — Project Creation](#6-sequence-diagram--project-creation)
7. [Sequence Diagram — OAuth Login](#7-sequence-diagram--oauth-login)
8. [Data Flow Diagram — Preview Sync Pipeline](#8-data-flow-diagram--preview-sync-pipeline)
9. [Entity Relationship Diagram](#9-entity-relationship-diagram)
10. [Deployment Diagram](#10-deployment-diagram)
11. [AI Provider Fallback Chain](#11-ai-provider-fallback-chain)
12. [Billing & Plan Enforcement Flow](#12-billing--plan-enforcement-flow)

---

## 1. System Context Diagram (C4 Level 1)

The system context diagram shows Forge AI as a single box and identifies all external actors and systems it interacts with. Users interact through the web interface. Forge AI delegates authentication to GitHub and Google, billing to Stripe, AI code generation to multiple LLM providers, and project previews to Docker-based infrastructure.

```mermaid
graph TB
    subgraph External Actors
        DEV["👤 Developer / User<br/><i>Builds apps via AI chat</i>"]
        ADMIN["👤 Admin<br/><i>Manages plans & users</i>"]
    end

    subgraph Forge AI System
        FORGE["🏗️ Forge AI<br/><i>AI-Powered Full-Stack<br/>Code Editor</i>"]
    end

    subgraph External Services
        GITHUB["🐙 GitHub<br/><i>OAuth Provider</i>"]
        GOOGLE["🔑 Google<br/><i>OAuth Provider</i>"]
        STRIPE["💳 Stripe<br/><i>Billing & Subscriptions</i>"]
    end

    subgraph AI Providers
        BEDROCK["🧠 AWS Bedrock<br/><i>Primary AI Provider</i>"]
        ANTHROPIC["🤖 Anthropic API<br/><i>Fallback #1</i>"]
        GEMINI["💎 Google Gemini<br/><i>Fallback #2</i>"]
        OPENAI["🌐 OpenAI<br/><i>Fallback #3</i>"]
    end

    subgraph Infrastructure
        DOCKER["🐳 Docker Engine<br/><i>Container Runtime</i>"]
        RESEND["📧 Resend<br/><i>Transactional Email</i>"]
    end

    DEV -- "Writes prompts,<br/>edits code,<br/>views previews" --> FORGE
    ADMIN -- "Overrides plans,<br/>manages users" --> FORGE

    FORGE -- "OAuth login" --> GITHUB
    FORGE -- "OAuth login" --> GOOGLE
    FORGE -- "Subscriptions,<br/>payments,<br/>webhooks" --> STRIPE

    FORGE -- "Code generation<br/>requests (primary)" --> BEDROCK
    FORGE -- "Code generation<br/>requests (fallback 1)" --> ANTHROPIC
    FORGE -- "Code generation<br/>requests (fallback 2)" --> GEMINI
    FORGE -- "Code generation<br/>requests (fallback 3)" --> OPENAI

    FORGE -- "Create/destroy<br/>preview containers" --> DOCKER
    FORGE -- "Verification &<br/>notification emails" --> RESEND

    style FORGE fill:#4f46e5,stroke:#3730a3,color:#fff
    style DEV fill:#059669,stroke:#047857,color:#fff
    style ADMIN fill:#d97706,stroke:#b45309,color:#fff
    style BEDROCK fill:#ff9900,stroke:#cc7a00,color:#fff
    style ANTHROPIC fill:#d4a574,stroke:#b8956a,color:#000
    style GEMINI fill:#4285f4,stroke:#3367d6,color:#fff
    style OPENAI fill:#412991,stroke:#2d1a6e,color:#fff
    style STRIPE fill:#635bff,stroke:#4f46cc,color:#fff
```

---

## 2. Container Diagram (C4 Level 2)

The container diagram zooms into Forge AI to show the major deployable units. The frontend is a Next.js 14 application communicating with a Fastify 4 API server. Data is persisted in PostgreSQL (via Drizzle ORM), session and rate-limit state lives in Redis, and project previews run in isolated Docker containers fronted by a Traefik reverse proxy that maps `{projectId}.localhost` to the correct container port.

```mermaid
graph TB
    USER["👤 Developer"]

    subgraph "Forge AI Platform"
        subgraph "Frontend"
            WEB["📱 Web App<br/><i>Next.js 14 App Router</i><br/><i>React + TypeScript</i><br/>Port 3000"]
        end

        subgraph "Backend"
            API["⚡ API Server<br/><i>Fastify 4</i><br/><i>TypeScript + Drizzle ORM</i><br/>Port 3001"]
        end

        subgraph "Data Stores"
            PG["🐘 PostgreSQL 16<br/><i>Primary Database</i><br/><i>Users, Projects, Files,</i><br/><i>Conversations, Billing</i><br/>Port 5432"]
            REDIS["🔴 Redis 7<br/><i>Rate Limiting,</i><br/><i>Session Cache,</i><br/><i>Pub/Sub</i><br/>Port 6379"]
        end

        subgraph "Preview Infrastructure"
            TRAEFIK["🔀 Traefik<br/><i>Reverse Proxy</i><br/><i>Dynamic Routing</i><br/>Port 80 / 8080"]
            CONTAINERS["🐳 Docker Containers<br/><i>node:20-alpine /</i><br/><i>Flutter images</i><br/><i>Per-project isolation</i><br/>Port 5173"]
        end

        subgraph "Shared"
            SHARED["📦 Shared Package<br/><i>@forge/shared</i><br/><i>Types & Interfaces</i>"]
        end
    end

    subgraph "External Services"
        AI_PROVIDERS["🧠 AI Providers<br/><i>Bedrock / Anthropic /</i><br/><i>Gemini / OpenAI</i>"]
        OAUTH["🔑 OAuth Providers<br/><i>GitHub / Google</i>"]
        STRIPE["💳 Stripe"]
        EMAIL["📧 Resend"]
    end

    USER -- "HTTPS requests" --> WEB
    USER -- "Preview via<br/>{id}.localhost" --> TRAEFIK
    WEB -- "REST + SSE<br/>/api/v1/*" --> API
    WEB -. "imports types" .-> SHARED
    API -. "imports types" .-> SHARED
    API -- "SQL queries<br/>(Drizzle ORM)" --> PG
    API -- "Rate limits,<br/>counters, cache" --> REDIS
    API -- "Create/destroy,<br/>putArchive,<br/>file sync" --> CONTAINERS
    TRAEFIK -- "Route by Host header<br/>{projectId}.localhost" --> CONTAINERS
    API -- "SSE streaming<br/>code generation" --> AI_PROVIDERS
    API -- "OAuth handshake" --> OAUTH
    API -- "Subscription<br/>management" --> STRIPE
    API -- "Transactional<br/>emails" --> EMAIL

    style WEB fill:#0ea5e9,stroke:#0284c7,color:#fff
    style API fill:#8b5cf6,stroke:#7c3aed,color:#fff
    style PG fill:#336791,stroke:#264d6e,color:#fff
    style REDIS fill:#dc2626,stroke:#b91c1c,color:#fff
    style TRAEFIK fill:#38bdf8,stroke:#0ea5e9,color:#000
    style CONTAINERS fill:#2563eb,stroke:#1d4ed8,color:#fff
    style SHARED fill:#6b7280,stroke:#4b5563,color:#fff
```

---

## 3. Component Diagram — Frontend

The frontend is a Next.js 14 App Router application with a split-screen 4-panel layout for the project editor. The `ChatPanel` streams AI responses via SSE, the `CodeEditor` wraps Monaco, the `PreviewPanel` embeds the live Docker preview in an iframe, and the `FileTree` reflects the project's file structure. Global state is managed via React hooks (`useAIChat`, `useServerPreview`, `useAuth`, etc.) that encapsulate API communication and side effects.

```mermaid
graph TB
    subgraph "Pages (App Router)"
        LOGIN["/login<br/><i>LoginPage</i>"]
        DASH["/dashboard<br/><i>DashboardPage</i>"]
        PROJ["/dashboard/projects/[id]<br/><i>ProjectEditorPage</i>"]
        TMPL["/templates<br/><i>TemplatesPage</i>"]
        PRICE["/pricing<br/><i>PricingPage</i>"]
        SETTINGS["/settings<br/><i>SettingsPage</i>"]
    end

    subgraph "Layout Components"
        APP_LAYOUT["AppLayout<br/><i>Navigation, Auth Guard</i>"]
        DASH_LAYOUT["DashboardLayout<br/><i>Sidebar, Header</i>"]
        EDITOR_LAYOUT["EditorLayout<br/><i>4-Panel Split Screen</i>"]
    end

    subgraph "Core Editor Components"
        CHAT["ChatPanel<br/><i>AI conversation UI</i><br/><i>SSE message streaming</i><br/><i>Markdown rendering</i>"]
        CODE["CodeEditor<br/><i>Monaco Editor wrapper</i><br/><i>Syntax highlighting</i><br/><i>Multi-file tabs</i>"]
        PREVIEW["PreviewPanel<br/><i>iframe → Docker container</i><br/><i>{projectId}.localhost</i><br/><i>Reload on file change</i>"]
        FTREE["FileTree<br/><i>Recursive directory tree</i><br/><i>Create/rename/delete</i><br/><i>Drag & drop</i>"]
    end

    subgraph "Dashboard Components"
        PROJ_LIST["ProjectList<br/><i>Project cards grid</i>"]
        NEW_PROJ["NewProjectModal<br/><i>Framework selector</i><br/><i>Template picker</i>"]
        TMPL_CARD["TemplateCard<br/><i>Template preview</i><br/><i>Rating, clone action</i>"]
    end

    subgraph "Settings & Billing"
        BILLING["BillingPanel<br/><i>Plan details</i><br/><i>Stripe checkout</i><br/><i>Usage meters</i>"]
        PROFILE["ProfileSettings<br/><i>Name, email, avatar</i>"]
    end

    subgraph "Custom Hooks"
        H_CHAT["useAIChat<br/><i>SSE streaming</i><br/><i>Rate limiting</i><br/><i>Message queue</i>"]
        H_PREVIEW["useServerPreview<br/><i>Container lifecycle</i><br/><i>Health polling</i><br/><i>URL management</i>"]
        H_TMPL["useTemplates<br/><i>Template CRUD</i><br/><i>Clone operations</i>"]
        H_PLAN["usePlanGate<br/><i>Feature gating</i><br/><i>Limit checks</i>"]
        H_SUB["useSubscription<br/><i>Stripe state</i><br/><i>Plan changes</i>"]
        H_AUTH["useAuth<br/><i>JWT management</i><br/><i>Login/logout</i><br/><i>User state</i>"]
    end

    APP_LAYOUT --> DASH_LAYOUT
    APP_LAYOUT --> LOGIN
    DASH_LAYOUT --> DASH
    DASH_LAYOUT --> SETTINGS
    DASH_LAYOUT --> TMPL
    DASH_LAYOUT --> PRICE
    DASH --> PROJ_LIST
    DASH --> NEW_PROJ
    PROJ --> EDITOR_LAYOUT

    EDITOR_LAYOUT --> FTREE
    EDITOR_LAYOUT --> CODE
    EDITOR_LAYOUT --> CHAT
    EDITOR_LAYOUT --> PREVIEW

    CHAT --> H_CHAT
    PREVIEW --> H_PREVIEW
    TMPL --> H_TMPL
    BILLING --> H_SUB
    NEW_PROJ --> H_PLAN
    LOGIN --> H_AUTH
    PROJ_LIST --> H_PLAN

    H_CHAT -. "POST /api/v1/projects/:id/chat<br/>(SSE)" .-> API_CHAT["API: ai.ts"]
    H_PREVIEW -. "POST /api/v1/projects/:id/preview" .-> API_PREVIEW["API: projects.ts"]
    H_AUTH -. "POST /api/v1/auth/*" .-> API_AUTH["API: auth.ts"]
    H_SUB -. "GET/POST /api/v1/billing/*" .-> API_BILLING["API: billing.ts"]
    H_TMPL -. "GET/POST /api/v1/templates/*" .-> API_TMPL["API: templates.ts"]

    style CHAT fill:#f59e0b,stroke:#d97706,color:#000
    style CODE fill:#10b981,stroke:#059669,color:#fff
    style PREVIEW fill:#3b82f6,stroke:#2563eb,color:#fff
    style FTREE fill:#8b5cf6,stroke:#7c3aed,color:#fff
    style EDITOR_LAYOUT fill:#4f46e5,stroke:#3730a3,color:#fff
```

---

## 4. Component Diagram — Backend API

The Fastify 4 backend is organized into route modules, service layers, and middleware. Each route module registers its endpoints as a Fastify plugin. Middleware handles authentication (JWT verification), plan-gating (subscription checks), and rate limiting (Redis counters). The service layer abstracts external integrations: AI providers, Docker management, Stripe, and email.

```mermaid
graph TB
    subgraph "Fastify Application"
        direction TB
        subgraph "Middleware Layer"
            AUTH_MW["🔐 authMiddleware<br/><i>JWT verification</i><br/><i>Cookie extraction</i><br/><i>User hydration</i>"]
            PLAN_MW["📋 planGateMiddleware<br/><i>Subscription validation</i><br/><i>Feature flag checks</i><br/><i>Limit enforcement</i>"]
            RATE_MW["⏱️ rateLimitMiddleware<br/><i>Redis counter</i><br/><i>24h TTL window</i><br/><i>Per-user limits</i>"]
            CORS_MW["🌐 corsPlugin<br/><i>Origin whitelist</i><br/><i>Credential support</i>"]
        end

        subgraph "Route Modules"
            R_AUTH["auth.ts<br/><i>POST /auth/login</i><br/><i>POST /auth/register</i><br/><i>GET /auth/github/callback</i><br/><i>GET /auth/google/callback</i><br/><i>POST /auth/logout</i>"]
            R_PROJ["projects.ts<br/><i>GET /projects</i><br/><i>POST /projects</i><br/><i>GET /projects/:id</i><br/><i>PUT /projects/:id</i><br/><i>DELETE /projects/:id</i><br/><i>GET /projects/:id/files</i><br/><i>PUT /projects/:id/files</i>"]
            R_AI["ai.ts<br/><i>POST /projects/:id/chat (SSE)</i><br/><i>GET /projects/:id/conversations</i><br/><i>GET /conversations/:id/messages</i>"]
            R_TMPL["templates.ts<br/><i>GET /templates</i><br/><i>POST /templates</i><br/><i>POST /templates/:id/clone</i><br/><i>POST /templates/:id/rate</i>"]
            R_BILL["billing.ts<br/><i>GET /billing/subscription</i><br/><i>POST /billing/checkout</i><br/><i>POST /billing/portal</i><br/><i>POST /billing/webhook</i>"]
            R_ADMIN["admin.ts<br/><i>GET /admin/users</i><br/><i>PUT /admin/users/:id/plan</i><br/><i>GET /admin/stats</i>"]
            R_DEPLOY["deployments.ts<br/><i>POST /projects/:id/deploy</i><br/><i>GET /deployments/:id</i><br/><i>DELETE /deployments/:id</i>"]
        end

        subgraph "Service Layer"
            S_AI["ai.ts (Service)<br/><i>Bedrock → Anthropic →</i><br/><i>Gemini → OpenAI</i><br/><i>Fallback chain</i><br/><i>Prompt building</i>"]
            S_PREVIEW["previewManager.ts<br/><i>Container create/start/stop</i><br/><i>File sync (putArchive)</i><br/><i>Health checks</i><br/><i>Cleanup on delete</i>"]
            S_CONTEXT["context.ts<br/><i>System prompt builder</i><br/><i>Project file aggregation</i><br/><i>Framework-specific hints</i>"]
            S_STRIPE["stripe.ts<br/><i>Checkout sessions</i><br/><i>Customer portal</i><br/><i>Webhook processing</i><br/><i>Subscription sync</i>"]
            S_EMAIL["email.ts<br/><i>Resend integration</i><br/><i>Verification emails</i><br/><i>Welcome emails</i>"]
        end

        subgraph "Data Access (Drizzle ORM)"
            DB_SCHEMA["schema.ts<br/><i>Table definitions</i><br/><i>Relations</i><br/><i>Type exports</i>"]
            DB_CONN["db.ts<br/><i>Connection pool</i><br/><i>Drizzle instance</i>"]
        end
    end

    subgraph "External"
        PG_EXT["🐘 PostgreSQL"]
        REDIS_EXT["🔴 Redis"]
        DOCKER_EXT["🐳 Docker Engine"]
        AI_EXT["🧠 AI Providers"]
        STRIPE_EXT["💳 Stripe"]
        RESEND_EXT["📧 Resend"]
    end

    %% Middleware flow
    AUTH_MW --> R_AUTH
    AUTH_MW --> R_PROJ
    AUTH_MW --> R_AI
    AUTH_MW --> R_TMPL
    AUTH_MW --> R_BILL
    AUTH_MW --> R_ADMIN
    AUTH_MW --> R_DEPLOY
    RATE_MW --> R_AI
    PLAN_MW --> R_AI
    PLAN_MW --> R_PROJ

    %% Routes to services
    R_AI --> S_AI
    R_AI --> S_CONTEXT
    R_PROJ --> S_PREVIEW
    R_BILL --> S_STRIPE
    R_AUTH --> S_EMAIL
    R_DEPLOY --> S_PREVIEW

    %% Services to external
    S_AI --> AI_EXT
    S_PREVIEW --> DOCKER_EXT
    S_STRIPE --> STRIPE_EXT
    S_EMAIL --> RESEND_EXT
    RATE_MW --> REDIS_EXT

    %% Data access
    R_PROJ --> DB_CONN
    R_AUTH --> DB_CONN
    R_AI --> DB_CONN
    R_TMPL --> DB_CONN
    R_BILL --> DB_CONN
    R_ADMIN --> DB_CONN
    R_DEPLOY --> DB_CONN
    DB_CONN --> DB_SCHEMA
    DB_CONN --> PG_EXT

    style AUTH_MW fill:#ef4444,stroke:#dc2626,color:#fff
    style PLAN_MW fill:#f97316,stroke:#ea580c,color:#fff
    style RATE_MW fill:#eab308,stroke:#ca8a04,color:#000
    style S_AI fill:#a855f7,stroke:#9333ea,color:#fff
    style S_PREVIEW fill:#3b82f6,stroke:#2563eb,color:#fff
```

---

## 5. Sequence Diagram — AI Chat Flow

This sequence diagram traces the full lifecycle of an AI chat interaction. The user sends a natural-language prompt, which travels through the frontend hook (`useAIChat`) to the backend SSE endpoint. The backend constructs a system prompt from the project's file context, attempts the AI provider fallback chain, and streams back structured events (`text`, `file_written`, `files_changed`, `done`). Written files are persisted to PostgreSQL, synced to the Docker container, and trigger HMR in the live preview.

```mermaid
sequenceDiagram
    actor User
    participant Chat as ChatPanel
    participant Hook as useAIChat
    participant API as Fastify API<br/>/projects/:id/chat
    participant RateLimit as Rate Limiter<br/>(Redis)
    participant PlanGate as Plan Gate
    participant Context as context.ts<br/>Prompt Builder
    participant DB as PostgreSQL
    participant AI as AI Service<br/>(Fallback Chain)
    participant Bedrock as AWS Bedrock
    participant Anthropic as Anthropic API
    participant Preview as previewManager.ts
    participant Docker as Docker Container

    User->>Chat: Types prompt & clicks Send
    Chat->>Hook: sendMessage(prompt)
    Hook->>API: POST /api/v1/projects/:id/chat<br/>Headers: Accept: text/event-stream

    API->>RateLimit: Check rate limit<br/>(user:24h counter)
    alt Rate limit exceeded
        RateLimit-->>API: 429 Too Many Requests
        API-->>Hook: Error: rate limit
        Hook-->>Chat: Show rate limit error
    else Within limits
        RateLimit-->>API: ✅ Allowed (increment counter)
    end

    API->>PlanGate: Check plan AI message quota
    alt Quota exceeded
        PlanGate-->>API: 403 Plan limit reached
        API-->>Hook: Error: upgrade plan
        Hook-->>Chat: Show upgrade prompt
    else Within quota
        PlanGate-->>API: ✅ Allowed
    end

    API->>DB: Fetch project files<br/>(project_files)
    DB-->>API: File list + contents
    API->>DB: Fetch conversation history<br/>(ai_messages)
    DB-->>API: Previous messages

    API->>Context: buildSystemPrompt(files, framework)
    Context-->>API: System prompt with<br/>file context + framework hints

    API->>DB: INSERT ai_message<br/>(role: user, content: prompt)

    API->>AI: streamGeneration(systemPrompt, messages)

    AI->>Bedrock: Stream request
    alt Bedrock succeeds
        Bedrock-->>AI: Stream response chunks
    else Bedrock fails
        Bedrock-->>AI: Error/timeout
        AI->>Anthropic: Fallback stream request
        alt Anthropic succeeds
            Anthropic-->>AI: Stream response chunks
        else Anthropic fails
            Anthropic-->>AI: Error/timeout
            Note over AI: Continue to Gemini → OpenAI
        end
    end

    loop For each streamed chunk
        AI-->>API: Response chunk
        API-->>Hook: SSE event: "text"<br/>data: {content: "..."}
        Hook-->>Chat: Append to message<br/>(streaming render)
    end

    loop For each file operation in response
        API->>DB: UPSERT project_file<br/>(path, content)
        API-->>Hook: SSE event: "file_written"<br/>data: {path: "src/App.tsx"}
    end

    API->>DB: INSERT ai_message<br/>(role: assistant, content: full response)

    API-->>Hook: SSE event: "files_changed"<br/>data: {files: ["src/App.tsx", ...]}

    Hook->>Chat: refreshFiles()
    Chat->>API: GET /projects/:id/files
    API->>DB: SELECT project_files
    DB-->>API: Updated file list
    API-->>Chat: File list response

    Hook->>API: POST /projects/:id/sync
    API->>Preview: syncFiles(projectId, changedFiles)
    Preview->>Docker: putArchive (tar stream)
    Docker-->>Preview: Files written
    Preview->>Docker: exec: touch src/App.tsx<br/>(trigger HMR)
    Docker-->>Preview: ✅ Done

    API-->>Hook: SSE event: "done"
    Hook-->>Chat: Mark streaming complete

    Note over Docker: Vite HMR detects change →<br/>Hot module reload in browser

    Docker-->>User: 🔄 Live preview updates
```

---

## 6. Sequence Diagram — Project Creation

When a user creates a new project, the system detects the chosen framework, generates appropriate starter files (or clones from a template), persists everything to the database, spins up an isolated Docker container with the correct base image, installs dependencies, starts the dev server, and registers the container with Traefik for subdomain-based routing.

```mermaid
sequenceDiagram
    actor User
    participant Modal as NewProjectModal
    participant Hook as usePlanGate
    participant API as Fastify API
    participant DB as PostgreSQL
    participant Preview as previewManager.ts
    participant Docker as Docker Engine
    participant Traefik as Traefik Proxy

    User->>Modal: Click "New Project"
    Modal->>Hook: checkLimit("projects")
    Hook->>API: GET /api/v1/billing/subscription
    API->>DB: SELECT subscription<br/>WHERE user_id = :userId
    DB-->>API: Subscription + plan limits
    API-->>Hook: {plan: "pro", projectLimit: 25, current: 12}

    alt Project limit reached
        Hook-->>Modal: Show upgrade prompt
    else Within limits
        Hook-->>Modal: ✅ Can create
    end

    User->>Modal: Select framework (e.g., React)<br/>Enter project name
    Modal->>API: POST /api/v1/projects<br/>{name, framework: "react", templateId?}

    API->>DB: INSERT INTO projects<br/>(id, name, framework, userId)
    DB-->>API: Project created (projectId)

    alt Using template
        API->>DB: SELECT template_files<br/>WHERE template_id = :templateId
        DB-->>API: Template file list
        API->>DB: INSERT INTO project_files<br/>(bulk copy from template)
    else Fresh project
        Note over API: Generate starter files<br/>based on framework
        API->>API: generateStarterFiles("react")
        Note over API: package.json, index.html,<br/>src/main.tsx, src/App.tsx,<br/>vite.config.ts, etc.
        API->>DB: INSERT INTO project_files<br/>(starter files)
    end

    DB-->>API: Files persisted

    API->>Preview: createContainer(projectId, "react")

    Preview->>Docker: docker.createContainer({<br/>  image: "node:20-alpine",<br/>  name: "forge-{projectId}",<br/>  labels: {<br/>    "traefik.enable": "true",<br/>    "traefik.http.routers.{id}.rule":<br/>      "Host(`{projectId}.localhost`)"<br/>  },<br/>  exposedPorts: { "5173/tcp": {} }<br/>})
    Docker-->>Preview: Container created

    Preview->>Docker: container.start()
    Docker-->>Preview: Container running

    Preview->>Docker: container.putArchive(<br/>  tar(projectFiles),<br/>  {path: "/app"}<br/>)
    Docker-->>Preview: Files synced

    Preview->>Docker: container.exec(<br/>  ["npm", "install"]<br/>)
    Docker-->>Preview: Dependencies installed

    Preview->>Docker: container.exec(<br/>  ["npm", "run", "dev",<br/>   "--", "--host", "0.0.0.0"]<br/>)
    Docker-->>Preview: Dev server starting

    Note over Traefik: Auto-discovers container<br/>via Docker labels

    Traefik->>Traefik: Register route:<br/>{projectId}.localhost → container:5173

    loop Health check (max 30s)
        Preview->>Docker: HTTP GET :5173/
        alt Server ready
            Docker-->>Preview: 200 OK
        else Not ready yet
            Docker-->>Preview: Connection refused
            Note over Preview: Wait 1s, retry
        end
    end

    Preview-->>API: {containerId, previewUrl:<br/>"http://{projectId}.localhost"}
    API-->>Modal: 201 Created<br/>{projectId, previewUrl}
    Modal-->>User: Redirect to /dashboard/projects/{projectId}

    Note over User: 4-panel editor loads with<br/>files, code, chat, and live preview
```

---

## 7. Sequence Diagram — OAuth Login

This diagram shows the OAuth login flow for GitHub and Google providers. The frontend redirects the user to the OAuth provider, which calls back to the API with an authorization code. The API exchanges the code for an access token, fetches user profile data, creates or updates the user in the database, and issues a JWT in an httpOnly cookie. If the user's email matches the `ADMIN_EMAILS` environment variable, their plan is automatically upgraded to enterprise.

```mermaid
sequenceDiagram
    actor User
    participant Browser as Browser
    participant Web as Next.js Frontend
    participant API as Fastify API<br/>/auth
    participant GitHub as GitHub OAuth
    participant Google as Google OAuth
    participant DB as PostgreSQL
    participant Email as Resend

    User->>Web: Click "Sign in with GitHub"
    Web->>Browser: Redirect to GitHub OAuth URL<br/>client_id, redirect_uri, scope

    Browser->>GitHub: GET /login/oauth/authorize
    GitHub-->>Browser: Show consent screen
    User->>GitHub: Authorize Forge AI
    GitHub-->>Browser: Redirect to callback<br/>/api/v1/auth/github/callback?code=abc123

    Browser->>API: GET /auth/github/callback?code=abc123

    API->>GitHub: POST /login/oauth/access_token<br/>{client_id, client_secret, code}
    GitHub-->>API: {access_token: "gho_xxx"}

    API->>GitHub: GET /user<br/>Authorization: Bearer gho_xxx
    GitHub-->>API: {login, email, name, avatar_url}

    API->>GitHub: GET /user/emails<br/>Authorization: Bearer gho_xxx
    GitHub-->>API: [{email, primary, verified}]

    API->>DB: SELECT FROM users<br/>WHERE github_id = :githubId<br/>OR email = :email

    alt New user
        API->>DB: INSERT INTO users<br/>(name, email, avatar, github_id,<br/> plan: "free")
        DB-->>API: User created

        API->>DB: INSERT INTO workspaces<br/>(name: "Personal", owner_id: userId)
        DB-->>API: Default workspace created

        API->>Email: Send welcome email<br/>to user's email
        Email-->>API: Email queued
    else Existing user
        API->>DB: UPDATE users<br/>SET github_id, avatar, last_login
        DB-->>API: User updated
    end

    Note over API: Check ADMIN_EMAILS env var
    alt Email in ADMIN_EMAILS
        API->>DB: UPDATE users<br/>SET plan = 'enterprise'<br/>WHERE id = :userId
        DB-->>API: Plan upgraded ✨
        Note over API: Admin auto-upgrade<br/>on every login
    end

    API->>API: Generate JWT<br/>{userId, email, plan, exp: 30d}

    API-->>Browser: Set-Cookie: token=jwt_xxx<br/>httpOnly, secure, sameSite=lax<br/>maxAge=30 days<br/>302 Redirect → /dashboard

    Browser->>Web: Load /dashboard
    Web->>API: GET /api/v1/auth/me<br/>Cookie: token=jwt_xxx
    API->>API: Verify JWT
    API->>DB: SELECT user, subscription
    DB-->>API: User profile + plan
    API-->>Web: {user, plan, features}
    Web-->>User: Dashboard loaded ✅

    Note over User: Google OAuth follows the<br/>same flow with Google endpoints:<br/>accounts.google.com/o/oauth2
```

---

## 8. Data Flow Diagram — Preview Sync Pipeline

This diagram shows the complete data flow from an AI-generated file change to a live preview update in the user's browser. The pipeline ensures files are persisted to the database first (source of truth), then synced to the Docker container's filesystem, and finally trigger a hot-module reload or full page refresh via the dev server's built-in watch mechanism.

```mermaid
graph LR
    subgraph "1. AI Response Processing"
        AI_STREAM["AI Stream<br/><i>Chunked response</i>"]
        PARSER["Response Parser<br/><i>Extract file operations</i><br/><i>from AI output</i>"]
    end

    subgraph "2. Database Persistence"
        DB_UPSERT["DB Upsert<br/><i>UPSERT project_files</i><br/><i>(path, content, updated_at)</i>"]
        DB_STORE[("PostgreSQL<br/><i>project_files table</i><br/><i>Source of truth</i>")]
    end

    subgraph "3. SSE Event Dispatch"
        SSE_FILE["SSE: file_written<br/><i>{path, size}</i>"]
        SSE_CHANGE["SSE: files_changed<br/><i>{files: [...]}</i>"]
    end

    subgraph "4. Frontend State Update"
        REFRESH["refreshFiles()<br/><i>Fetch updated file list</i>"]
        EDITOR_UPDATE["CodeEditor<br/><i>Update open tabs</i><br/><i>Re-render content</i>"]
        TREE_UPDATE["FileTree<br/><i>Add/update nodes</i>"]
    end

    subgraph "5. Docker File Sync"
        TAR_CREATE["Create TAR Archive<br/><i>In-memory tar stream</i><br/><i>from changed files</i>"]
        PUT_ARCHIVE["container.putArchive()<br/><i>Docker API</i><br/><i>Extract to /app/</i>"]
        TOUCH["container.exec()<br/><i>touch changed files</i><br/><i>Update mtime</i>"]
    end

    subgraph "6. Live Preview Update"
        WATCHER["File Watcher<br/><i>Vite / Next.js / ng</i><br/><i>chokidar / nodemon</i>"]
        HMR["HMR Engine<br/><i>WebSocket push</i><br/><i>Module replacement</i>"]
        IFRAME["PreviewPanel<br/><i>iframe src:</i><br/><i>{projectId}.localhost</i>"]
    end

    AI_STREAM --> PARSER
    PARSER --> DB_UPSERT
    DB_UPSERT --> DB_STORE
    DB_UPSERT --> SSE_FILE
    SSE_FILE --> SSE_CHANGE

    SSE_CHANGE --> REFRESH
    REFRESH --> EDITOR_UPDATE
    REFRESH --> TREE_UPDATE

    DB_UPSERT --> TAR_CREATE
    TAR_CREATE --> PUT_ARCHIVE
    PUT_ARCHIVE --> TOUCH

    TOUCH --> WATCHER
    WATCHER --> HMR
    HMR --> IFRAME

    style AI_STREAM fill:#a855f7,stroke:#9333ea,color:#fff
    style DB_STORE fill:#336791,stroke:#264d6e,color:#fff
    style SSE_FILE fill:#f59e0b,stroke:#d97706,color:#000
    style SSE_CHANGE fill:#f59e0b,stroke:#d97706,color:#000
    style PUT_ARCHIVE fill:#2563eb,stroke:#1d4ed8,color:#fff
    style HMR fill:#10b981,stroke:#059669,color:#fff
    style IFRAME fill:#3b82f6,stroke:#2563eb,color:#fff
```

---

## 9. Entity Relationship Diagram

The database schema captures users, workspaces (multi-tenant), projects with their files, AI conversations and messages, templates with ratings, Stripe-backed subscriptions, deployments, and project snapshots for version history. Drizzle ORM manages all migrations and type-safe queries.

```mermaid
erDiagram
    users {
        uuid id PK
        varchar name
        varchar email UK
        varchar password_hash "nullable (OAuth users)"
        varchar avatar_url
        varchar github_id UK "nullable"
        varchar google_id UK "nullable"
        varchar plan "free | pro | team | enterprise"
        boolean email_verified
        timestamp last_login
        timestamp created_at
        timestamp updated_at
    }

    workspaces {
        uuid id PK
        varchar name
        uuid owner_id FK
        varchar slug UK
        timestamp created_at
        timestamp updated_at
    }

    workspace_members {
        uuid id PK
        uuid workspace_id FK
        uuid user_id FK
        varchar role "owner | admin | member"
        timestamp joined_at
    }

    projects {
        uuid id PK
        varchar name
        varchar framework "react | vue | svelte | angular | nextjs | flutter"
        uuid workspace_id FK
        uuid user_id FK
        varchar container_id "nullable"
        varchar preview_url "nullable"
        varchar status "active | archived | deleted"
        jsonb settings
        timestamp last_opened_at
        timestamp created_at
        timestamp updated_at
    }

    project_files {
        uuid id PK
        uuid project_id FK
        varchar path "e.g. src/App.tsx"
        text content
        varchar mime_type
        integer size_bytes
        boolean is_directory
        timestamp created_at
        timestamp updated_at
    }

    ai_conversations {
        uuid id PK
        uuid project_id FK
        uuid user_id FK
        varchar title
        varchar model_used
        integer message_count
        timestamp created_at
        timestamp updated_at
    }

    ai_messages {
        uuid id PK
        uuid conversation_id FK
        varchar role "user | assistant | system"
        text content
        jsonb metadata "tokens, provider, latency"
        integer token_count
        timestamp created_at
    }

    templates {
        uuid id PK
        varchar name
        varchar description
        varchar framework
        uuid author_id FK
        varchar category
        boolean is_public
        integer clone_count
        float avg_rating
        jsonb tags
        timestamp created_at
        timestamp updated_at
    }

    template_ratings {
        uuid id PK
        uuid template_id FK
        uuid user_id FK
        integer rating "1-5"
        text review "nullable"
        timestamp created_at
    }

    subscriptions {
        uuid id PK
        uuid user_id FK
        varchar stripe_customer_id
        varchar stripe_subscription_id UK
        varchar plan "free | pro | team | enterprise"
        varchar status "active | past_due | canceled | trialing"
        timestamp current_period_start
        timestamp current_period_end
        timestamp canceled_at "nullable"
        timestamp created_at
        timestamp updated_at
    }

    deployments {
        uuid id PK
        uuid project_id FK
        uuid user_id FK
        varchar provider "vercel | netlify | cloudflare"
        varchar status "pending | building | live | failed"
        varchar url "nullable"
        varchar commit_sha "nullable"
        jsonb build_logs
        timestamp deployed_at
        timestamp created_at
    }

    project_snapshots {
        uuid id PK
        uuid project_id FK
        uuid user_id FK
        varchar label
        jsonb file_snapshot "full file tree snapshot"
        timestamp created_at
    }

    %% Relationships
    users ||--o{ workspaces : "owns"
    users ||--o{ workspace_members : "belongs to"
    workspaces ||--o{ workspace_members : "has members"
    workspaces ||--o{ projects : "contains"
    users ||--o{ projects : "creates"
    projects ||--o{ project_files : "contains"
    projects ||--o{ ai_conversations : "has"
    users ||--o{ ai_conversations : "participates in"
    ai_conversations ||--o{ ai_messages : "contains"
    users ||--o{ templates : "authors"
    templates ||--o{ template_ratings : "receives"
    users ||--o{ template_ratings : "gives"
    users ||--|| subscriptions : "has"
    projects ||--o{ deployments : "deployed as"
    users ||--o{ deployments : "triggers"
    projects ||--o{ project_snapshots : "snapshot of"
    users ||--o{ project_snapshots : "creates"
```

---

## 10. Deployment Diagram

The local development environment uses Docker Compose to orchestrate all services. The Next.js frontend and Fastify API run on the host (for fast HMR), while PostgreSQL, Redis, and Traefik run as Docker containers. Project preview containers are created dynamically by the API and join the same Docker network so Traefik can route to them.

```mermaid
graph TB
    subgraph "Developer Machine"
        subgraph "Host Processes"
            NEXT["📱 Next.js Dev Server<br/><i>localhost:3000</i><br/><i>pnpm --filter web dev</i>"]
            FASTIFY["⚡ Fastify Dev Server<br/><i>localhost:3001</i><br/><i>pnpm --filter api dev</i>"]
        end

        subgraph "Docker Compose Stack"
            subgraph "docker-compose.yml"
                PG_C["🐘 PostgreSQL 16<br/><i>Container: forge-postgres</i><br/><i>Port: 5432</i><br/><i>Volume: pgdata</i>"]
                REDIS_C["🔴 Redis 7<br/><i>Container: forge-redis</i><br/><i>Port: 6379</i><br/><i>Volume: redisdata</i>"]
                TRAEFIK_C["🔀 Traefik v3<br/><i>Container: forge-traefik</i><br/><i>Port: 80 (proxy)</i><br/><i>Port: 8080 (dashboard)</i><br/><i>Docker socket mount</i>"]
            end

            subgraph "Dynamic Containers"
                PREV_1["🐳 Preview: proj-abc123<br/><i>node:20-alpine</i><br/><i>Vite on :5173</i><br/><i>abc123.localhost</i>"]
                PREV_2["🐳 Preview: proj-def456<br/><i>node:20-alpine</i><br/><i>Next.js on :3000</i><br/><i>def456.localhost</i>"]
                PREV_3["🐳 Preview: proj-ghi789<br/><i>flutter:latest</i><br/><i>Flutter web on :8080</i><br/><i>ghi789.localhost</i>"]
                PREV_N["🐳 ...<br/><i>More project containers</i>"]
            end

            NETWORK["🌐 Docker Network: forge-network<br/><i>Bridge mode</i><br/><i>All containers connected</i>"]
        end

        subgraph "Volumes"
            VOL_PG["📁 pgdata<br/><i>PostgreSQL data</i>"]
            VOL_REDIS["📁 redisdata<br/><i>Redis persistence</i>"]
        end
    end

    subgraph "External (Internet)"
        STRIPE_EXT["💳 Stripe API"]
        GITHUB_EXT["🐙 GitHub OAuth"]
        GOOGLE_EXT["🔑 Google OAuth"]
        AI_EXT["🧠 AI Providers"]
        RESEND_EXT["📧 Resend"]
    end

    NEXT -- "API calls<br/>localhost:3001" --> FASTIFY
    FASTIFY -- "SQL<br/>localhost:5432" --> PG_C
    FASTIFY -- "Rate limits<br/>localhost:6379" --> REDIS_C
    FASTIFY -- "Docker API<br/>/var/run/docker.sock" --> PREV_1
    FASTIFY -- "Docker API" --> PREV_2
    FASTIFY -- "Docker API" --> PREV_3

    TRAEFIK_C -- "*.localhost" --> PREV_1
    TRAEFIK_C -- "*.localhost" --> PREV_2
    TRAEFIK_C -- "*.localhost" --> PREV_3

    PG_C --- VOL_PG
    REDIS_C --- VOL_REDIS

    PG_C --- NETWORK
    REDIS_C --- NETWORK
    TRAEFIK_C --- NETWORK
    PREV_1 --- NETWORK
    PREV_2 --- NETWORK
    PREV_3 --- NETWORK

    FASTIFY --> STRIPE_EXT
    FASTIFY --> GITHUB_EXT
    FASTIFY --> GOOGLE_EXT
    FASTIFY --> AI_EXT
    FASTIFY --> RESEND_EXT

    style NEXT fill:#0ea5e9,stroke:#0284c7,color:#fff
    style FASTIFY fill:#8b5cf6,stroke:#7c3aed,color:#fff
    style PG_C fill:#336791,stroke:#264d6e,color:#fff
    style REDIS_C fill:#dc2626,stroke:#b91c1c,color:#fff
    style TRAEFIK_C fill:#38bdf8,stroke:#0ea5e9,color:#000
    style PREV_1 fill:#2563eb,stroke:#1d4ed8,color:#fff
    style PREV_2 fill:#2563eb,stroke:#1d4ed8,color:#fff
    style PREV_3 fill:#2563eb,stroke:#1d4ed8,color:#fff
    style NETWORK fill:#6b7280,stroke:#4b5563,color:#fff
```

---

## 11. AI Provider Fallback Chain

The AI service implements a resilient fallback chain to ensure high availability of code generation. Each provider is attempted in priority order with configurable timeouts and retry logic. If a provider fails (network error, rate limit, timeout), the system automatically falls through to the next provider. The chain order is: **AWS Bedrock** (lowest latency, cost-effective) → **Anthropic Direct API** (highest quality) → **Google Gemini** (large context window) → **OpenAI** (broad model availability).

```mermaid
graph TD
    START["📩 Incoming AI Request<br/><i>System prompt + user message</i>"]

    START --> CHECK_MODEL["Check Requested Model<br/><i>User or system preference?</i>"]

    CHECK_MODEL -->|"No preference"| BEDROCK_TRY
    CHECK_MODEL -->|"Specific model"| ROUTE_DIRECT["Route to<br/>Specific Provider"]

    subgraph "Provider 1: AWS Bedrock (Primary)"
        BEDROCK_TRY["🟠 Try AWS Bedrock<br/><i>Claude via Bedrock</i><br/><i>Timeout: 60s</i>"]
        BEDROCK_OK{Success?}
        BEDROCK_TRY --> BEDROCK_OK
    end

    subgraph "Provider 2: Anthropic (Fallback #1)"
        ANTHROPIC_TRY["🟤 Try Anthropic Direct<br/><i>Claude API</i><br/><i>Timeout: 60s</i>"]
        ANTHROPIC_OK{Success?}
        ANTHROPIC_TRY --> ANTHROPIC_OK
    end

    subgraph "Provider 3: Google Gemini (Fallback #2)"
        GEMINI_TRY["🔵 Try Google Gemini<br/><i>Gemini Pro</i><br/><i>Timeout: 60s</i>"]
        GEMINI_OK{Success?}
        GEMINI_TRY --> GEMINI_OK
    end

    subgraph "Provider 4: OpenAI (Fallback #3)"
        OPENAI_TRY["🟢 Try OpenAI<br/><i>GPT-4o</i><br/><i>Timeout: 90s</i>"]
        OPENAI_OK{Success?}
        OPENAI_TRY --> OPENAI_OK
    end

    BEDROCK_OK -->|"✅ Yes"| STREAM["📡 Stream Response<br/><i>SSE events to client</i>"]
    BEDROCK_OK -->|"❌ No"| LOG_B["Log Error<br/><i>Bedrock failure reason</i>"]
    LOG_B --> ANTHROPIC_TRY

    ANTHROPIC_OK -->|"✅ Yes"| STREAM
    ANTHROPIC_OK -->|"❌ No"| LOG_A["Log Error<br/><i>Anthropic failure reason</i>"]
    LOG_A --> GEMINI_TRY

    GEMINI_OK -->|"✅ Yes"| STREAM
    GEMINI_OK -->|"❌ No"| LOG_G["Log Error<br/><i>Gemini failure reason</i>"]
    LOG_G --> OPENAI_TRY

    OPENAI_OK -->|"✅ Yes"| STREAM
    OPENAI_OK -->|"❌ No"| ALL_FAIL["❌ All Providers Failed<br/><i>Return 503 Service Unavailable</i>"]

    ROUTE_DIRECT --> BEDROCK_TRY
    ROUTE_DIRECT --> ANTHROPIC_TRY
    ROUTE_DIRECT --> GEMINI_TRY
    ROUTE_DIRECT --> OPENAI_TRY

    STREAM --> RECORD["📊 Record Usage<br/><i>Provider, tokens, latency</i><br/><i>Store in ai_messages.metadata</i>"]

    ALL_FAIL --> NOTIFY["🔔 Alert<br/><i>Notify ops team</i><br/><i>Log to error tracker</i>"]

    style START fill:#4f46e5,stroke:#3730a3,color:#fff
    style STREAM fill:#10b981,stroke:#059669,color:#fff
    style ALL_FAIL fill:#ef4444,stroke:#dc2626,color:#fff
    style BEDROCK_TRY fill:#ff9900,stroke:#cc7a00,color:#000
    style ANTHROPIC_TRY fill:#d4a574,stroke:#b8956a,color:#000
    style GEMINI_TRY fill:#4285f4,stroke:#3367d6,color:#fff
    style OPENAI_TRY fill:#412991,stroke:#2d1a6e,color:#fff
    style RECORD fill:#6b7280,stroke:#4b5563,color:#fff
```

---

## 12. Billing & Plan Enforcement Flow

Plan enforcement is applied at multiple checkpoints throughout the application. Every significant action — creating a project, sending an AI message, uploading a file, adding a team member — passes through the plan gate middleware, which checks the user's current subscription against predefined tier limits. The frontend uses the `usePlanGate` hook to proactively hide or disable features the user can't access, reducing friction.

```mermaid
graph TD
    subgraph "Plan Tiers"
        FREE["🆓 Free Tier<br/><i>3 projects</i><br/><i>50 AI msgs/day</i><br/><i>10 files/project</i><br/><i>No team members</i>"]
        PRO["⭐ Pro Tier<br/><i>25 projects</i><br/><i>500 AI msgs/day</i><br/><i>100 files/project</i><br/><i>No team members</i>"]
        TEAM["👥 Team Tier<br/><i>100 projects</i><br/><i>2000 AI msgs/day</i><br/><i>500 files/project</i><br/><i>10 team members</i>"]
        ENTERPRISE["🏢 Enterprise Tier<br/><i>Unlimited projects</i><br/><i>Unlimited AI msgs</i><br/><i>Unlimited files</i><br/><i>Unlimited members</i>"]
    end

    subgraph "Enforcement Points"
        ACTION["User Action<br/><i>Any gated operation</i>"]

        ACTION --> EP_PROJ["📁 Create Project"]
        ACTION --> EP_AI["🤖 Send AI Message"]
        ACTION --> EP_FILE["📄 Create/Upload File"]
        ACTION --> EP_MEMBER["👤 Add Team Member"]
        ACTION --> EP_TMPL["📋 Clone Template"]
        ACTION --> EP_DEPLOY["🚀 Deploy Project"]
    end

    subgraph "Frontend Check (usePlanGate)"
        FE_CHECK["usePlanGate Hook<br/><i>Check cached plan limits</i><br/><i>Show/hide UI elements</i>"]
        FE_ALLOW["✅ Action Allowed<br/><i>Proceed to API call</i>"]
        FE_BLOCK["🚫 Show Upgrade Modal<br/><i>Display plan comparison</i><br/><i>Link to /pricing</i>"]
    end

    subgraph "Backend Check (planGateMiddleware)"
        BE_CHECK["planGateMiddleware<br/><i>Verify subscription in DB</i><br/><i>Count current usage</i>"]
        BE_SUB["Fetch Subscription<br/><i>SELECT FROM subscriptions</i><br/><i>WHERE user_id = :userId</i>"]
        BE_COUNT["Count Usage<br/><i>SELECT COUNT(*)</i><br/><i>FROM projects/files/messages</i>"]
        BE_COMPARE["Compare Against Limits<br/><i>usage < planLimit?</i>"]
        BE_ALLOW["✅ 200 OK<br/><i>Proceed with action</i>"]
        BE_DENY["❌ 403 Forbidden<br/><i>{error: 'plan_limit_exceeded',</i><br/><i> limit: 3, current: 3,</i><br/><i> upgrade_url: '/pricing'}</i>"]
    end

    subgraph "Rate Limiting (Redis)"
        RATE_KEY["Redis Key<br/><i>rate:{userId}:{date}</i>"]
        RATE_CHECK["Check Counter<br/><i>GET rate:{userId}:{date}</i>"]
        RATE_INC["Increment<br/><i>INCR + EXPIRE 24h</i>"]
        RATE_ALLOW["✅ Within Limit"]
        RATE_DENY["❌ 429 Too Many Requests<br/><i>Retry-After header</i>"]
    end

    subgraph "Stripe Integration"
        STRIPE_CHECK["Stripe Webhook<br/><i>subscription.updated</i><br/><i>subscription.deleted</i><br/><i>invoice.paid</i>"]
        STRIPE_SYNC["Sync to DB<br/><i>UPDATE subscriptions</i><br/><i>SET plan, status, period</i>"]
        STRIPE_DOWNGRADE["Handle Downgrade<br/><i>Check if over new limits</i><br/><i>Graceful degradation</i>"]
    end

    subgraph "Admin Bypass"
        ADMIN_CHECK["Check ADMIN_EMAILS<br/><i>process.env.ADMIN_EMAILS</i>"]
        ADMIN_BYPASS["⚡ Skip All Limits<br/><i>Enterprise features</i>"]
    end

    EP_PROJ --> FE_CHECK
    EP_AI --> FE_CHECK
    EP_FILE --> FE_CHECK
    EP_MEMBER --> FE_CHECK
    EP_TMPL --> FE_CHECK
    EP_DEPLOY --> FE_CHECK

    FE_CHECK -->|"Within limits"| FE_ALLOW
    FE_CHECK -->|"Over limits"| FE_BLOCK
    FE_ALLOW --> BE_CHECK

    BE_CHECK --> ADMIN_CHECK
    ADMIN_CHECK -->|"Is admin"| ADMIN_BYPASS
    ADMIN_CHECK -->|"Not admin"| BE_SUB

    BE_SUB --> BE_COUNT
    BE_COUNT --> BE_COMPARE
    BE_COMPARE -->|"Under limit"| BE_ALLOW
    BE_COMPARE -->|"At or over limit"| BE_DENY

    EP_AI --> RATE_KEY
    RATE_KEY --> RATE_CHECK
    RATE_CHECK -->|"Under daily limit"| RATE_INC
    RATE_INC --> RATE_ALLOW
    RATE_CHECK -->|"Over daily limit"| RATE_DENY

    STRIPE_CHECK --> STRIPE_SYNC
    STRIPE_SYNC --> STRIPE_DOWNGRADE

    style FREE fill:#9ca3af,stroke:#6b7280,color:#000
    style PRO fill:#f59e0b,stroke:#d97706,color:#000
    style TEAM fill:#3b82f6,stroke:#2563eb,color:#fff
    style ENTERPRISE fill:#8b5cf6,stroke:#7c3aed,color:#fff
    style FE_BLOCK fill:#ef4444,stroke:#dc2626,color:#fff
    style BE_DENY fill:#ef4444,stroke:#dc2626,color:#fff
    style RATE_DENY fill:#ef4444,stroke:#dc2626,color:#fff
    style ADMIN_BYPASS fill:#10b981,stroke:#059669,color:#fff
```

---

## Appendix: Technology Stack Summary

| Layer | Technology | Purpose |
|-------|-----------|---------|
| **Monorepo** | Turborepo + pnpm | Build orchestration, workspace management |
| **Frontend** | Next.js 14 (App Router) | Server/client rendering, routing |
| **UI** | React + TypeScript | Component-based UI |
| **Code Editor** | Monaco Editor | In-browser code editing |
| **Backend** | Fastify 4 | HTTP server, route plugins, SSE |
| **ORM** | Drizzle ORM | Type-safe SQL, migrations |
| **Database** | PostgreSQL 16 | Primary data store |
| **Cache** | Redis 7 | Rate limiting, session cache |
| **AI** | Bedrock, Anthropic, Gemini, OpenAI | LLM code generation |
| **Containers** | Docker Engine API | Isolated project previews |
| **Proxy** | Traefik v3 | Dynamic container routing |
| **Auth** | JWT (httpOnly cookies) | Session management |
| **OAuth** | GitHub, Google | Social login |
| **Billing** | Stripe | Subscriptions, payments |
| **Email** | Resend | Transactional email |
| **Shared Types** | `@forge/shared` | Cross-package type safety |

---

*Generated for the Forge AI codebase. All diagrams use [Mermaid](https://mermaid.js.org/) syntax and render natively in GitHub, VS Code, and most Markdown viewers.*
