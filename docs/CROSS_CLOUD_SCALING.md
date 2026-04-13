# Forge AI — Cross-Cloud Scaling Architecture

> **Version:** 1.0  
> **Last Updated:** 2025-07-15  
> **Status:** Living Document  
> **Audience:** Platform Engineering, SRE, Leadership

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Cross-Cloud Architecture](#2-cross-cloud-architecture)
3. [Networking Layer](#3-networking-layer)
4. [Data Layer — Cross-Cloud Sync](#4-data-layer--cross-cloud-sync)
5. [Application Layer](#5-application-layer)
6. [Preview Container Orchestration](#6-preview-container-orchestration)
7. [AI Provider Distribution](#7-ai-provider-distribution)
8. [Observability Across Clouds](#8-observability-across-clouds)
9. [Failover & Disaster Recovery](#9-failover--disaster-recovery)
10. [Cost Optimization](#10-cost-optimization)
11. [Security in Multi-Cloud](#11-security-in-multi-cloud)
12. [Implementation Roadmap](#12-implementation-roadmap)
13. [Decision Matrix](#13-decision-matrix)

---

## 1. Executive Summary

Forge AI is a cloud-agnostic, AI-powered code editor platform built on a Docker-first architecture (ADR-008). Our stateless Fastify API, Next.js frontend, and S3-compatible object storage are designed to run identically across any cloud provider — the same `docker compose up` that powers local development also defines our production topology.

### Why Multi-Cloud?

| Driver | Single-Cloud Risk | Multi-Cloud Benefit |
|--------|-------------------|---------------------|
| **Availability** | Single provider outage = total downtime | Active-active across providers; 99.99% composite SLA |
| **AI Model Access** | Bedrock-only limits fallback options | Native Bedrock (AWS), Gemini (GCP), OpenAI (Azure) |
| **Latency** | Limited PoP coverage per provider | Best-of-breed regional presence |
| **Cost** | No pricing leverage | Spot/preemptible arbitrage; egress optimization |
| **Compliance** | Single data residency story | Meet GDPR, SOC 2 with regional flexibility |
| **Vendor Lock-in** | Negotiation weakness; migration risk | Portability preserves optionality |

Forge AI's existing circuit-breaker AI routing (Bedrock → Anthropic → Gemini → OpenAI) already embraces multi-provider thinking. This document extends that philosophy to the entire platform.

### Target State

- **Primary:** AWS (us-east-1, eu-west-1) — full production stack
- **Secondary:** GCP (us-central1, europe-west1) — AI workloads, geographic coverage
- **Failover:** Azure (eastus, westeurope) — cold standby, OpenAI-native access
- **Edge:** Cloudflare — global CDN, DDoS, Workers for edge logic

---

## 2. Cross-Cloud Architecture

### 2.1 Global Topology

```mermaid
graph TB
    subgraph Edge["☁️ Cloudflare Edge Network"]
        CF_DNS[Cloudflare DNS<br/>GeoDNS + Health Checks]
        CF_CDN[CDN / Cache<br/>Static Assets + SSG Pages]
        CF_WAF[WAF + DDoS<br/>Rate Limiting]
        CF_Workers[Cloudflare Workers<br/>Edge Auth + Routing]
    end

    subgraph AWS["🟠 AWS — Primary"]
        subgraph AWS_USE1["us-east-1"]
            AWS_EKS1[EKS Cluster<br/>API + Web]
            AWS_RDS1[(RDS PostgreSQL 16<br/>Primary)]
            AWS_REDIS1[(ElastiCache Redis 7<br/>Primary)]
            AWS_S3_1[S3<br/>Object Storage]
            AWS_BEDROCK1[Bedrock<br/>Claude 3.5 Sonnet]
        end
        subgraph AWS_EUW1["eu-west-1"]
            AWS_EKS2[EKS Cluster<br/>API + Web]
            AWS_RDS2[(RDS PostgreSQL 16<br/>Read Replica)]
            AWS_REDIS2[(ElastiCache Redis 7<br/>Replica)]
            AWS_S3_2[S3<br/>Replicated Bucket]
            AWS_BEDROCK2[Bedrock<br/>Claude 3.5 Sonnet]
        end
    end

    subgraph GCP["🔵 GCP — Secondary"]
        subgraph GCP_USC1["us-central1"]
            GCP_GKE1[GKE Cluster<br/>API + Web]
            GCP_SQL1[(Cloud SQL PostgreSQL<br/>Cross-Cloud Replica)]
            GCP_MEM1[(Memorystore Redis<br/>Active-Active)]
            GCP_GCS1[GCS<br/>Object Storage]
            GCP_GEMINI1[Vertex AI<br/>Gemini 2.0 Flash]
        end
        subgraph GCP_EUW1["europe-west1"]
            GCP_GKE2[GKE Cluster<br/>API + Web]
            GCP_SQL2[(Cloud SQL PostgreSQL<br/>Read Replica)]
            GCP_GCS2[GCS<br/>Replicated Bucket]
            GCP_GEMINI2[Vertex AI<br/>Gemini 2.0 Flash]
        end
    end

    subgraph Azure["🟢 Azure — Failover"]
        subgraph AZ_EUS["eastus"]
            AZ_AKS1[AKS Cluster<br/>API + Web — Standby]
            AZ_PG1[(Azure Database<br/>PostgreSQL — Standby)]
            AZ_REDIS1[(Azure Cache<br/>Redis — Standby)]
            AZ_BLOB1[Blob Storage<br/>Object Storage]
            AZ_OPENAI1[Azure OpenAI<br/>GPT-4o]
        end
        subgraph AZ_WEU["westeurope"]
            AZ_AKS2[AKS Cluster<br/>Standby]
            AZ_BLOB2[Blob Storage<br/>Replicated]
            AZ_OPENAI2[Azure OpenAI<br/>GPT-4o]
        end
    end

    CF_DNS --> AWS_EKS1
    CF_DNS --> AWS_EKS2
    CF_DNS --> GCP_GKE1
    CF_DNS --> GCP_GKE2
    CF_DNS -.->|failover| AZ_AKS1
    CF_DNS -.->|failover| AZ_AKS2

    AWS_RDS1 -->|Streaming Replication| AWS_RDS2
    AWS_RDS1 -->|pg_logical| GCP_SQL1
    GCP_SQL1 -->|Replication| GCP_SQL2
    AWS_RDS1 -.->|async sync| AZ_PG1

    CF_CDN --> CF_DNS
    CF_WAF --> CF_CDN
    CF_Workers --> CF_WAF
```

### 2.2 Request Flow

```mermaid
sequenceDiagram
    participant User
    participant CF as Cloudflare Edge
    participant Primary as AWS (us-east-1)
    participant Secondary as GCP (us-central1)
    participant Failover as Azure (eastus)

    User->>CF: HTTPS Request
    CF->>CF: GeoDNS Resolution<br/>+ WAF Check

    alt Primary Healthy
        CF->>Primary: Route to nearest AWS region
        Primary-->>CF: Response (p99 < 200ms)
    else Primary Degraded
        CF->>Secondary: Failover to GCP
        Secondary-->>CF: Response
    else Both Degraded
        CF->>Failover: Emergency failover to Azure
        Failover-->>CF: Response
    end

    CF-->>User: Response + Edge Cache
```

### 2.3 Cloud Service Mapping

| Component | AWS | GCP | Azure | Cloud-Agnostic |
|-----------|-----|-----|-------|----------------|
| **Kubernetes** | EKS | GKE | AKS | — |
| **Container Registry** | ECR | Artifact Registry | ACR | GHCR (primary) |
| **PostgreSQL** | RDS PostgreSQL 16 | Cloud SQL | Azure Database | — |
| **Redis** | ElastiCache | Memorystore | Azure Cache | Redis Enterprise |
| **Object Storage** | S3 | GCS | Blob Storage | MinIO gateway |
| **Load Balancer** | ALB / NLB | Cloud Load Balancing | Azure LB | Cloudflare |
| **DNS** | Route 53 | Cloud DNS | Azure DNS | Cloudflare DNS |
| **Identity** | Cognito / IAM | Firebase Auth / IAM | Azure AD | Keycloak |
| **Secrets** | Secrets Manager | Secret Manager | Key Vault | HashiCorp Vault |
| **AI / LLM** | Bedrock (Claude) | Vertex AI (Gemini) | Azure OpenAI (GPT-4o) | — |
| **Monitoring** | CloudWatch | Cloud Monitoring | Azure Monitor | Datadog / Grafana |
| **VPN / Interconnect** | Transit Gateway | Cloud Interconnect | ExpressRoute | WireGuard mesh |

---

## 3. Networking Layer

### 3.1 Cross-Cloud Network Topology

```mermaid
graph LR
    subgraph Cloudflare["Cloudflare Edge"]
        CF_LB[Global Load Balancer<br/>Anycast IPs]
        CF_ARGO[Argo Smart Routing]
    end

    subgraph AWS_VPC["AWS VPC (10.0.0.0/8)"]
        AWS_TGW[Transit Gateway]
        AWS_K8S[EKS Pod Network<br/>10.0.0.0/16]
        AWS_RDS_NET[RDS Subnet<br/>10.1.0.0/16]
    end

    subgraph GCP_VPC["GCP VPC (172.16.0.0/12)"]
        GCP_ROUTER[Cloud Router]
        GCP_K8S[GKE Pod Network<br/>172.16.0.0/16]
        GCP_SQL_NET[Cloud SQL<br/>172.17.0.0/16]
    end

    subgraph AZ_VNET["Azure VNet (192.168.0.0/16)"]
        AZ_GW[VPN Gateway]
        AZ_K8S[AKS Pod Network<br/>192.168.0.0/16]
    end

    CF_LB --> AWS_TGW
    CF_LB --> GCP_ROUTER
    CF_LB -.-> AZ_GW

    AWS_TGW <-->|IPsec VPN<br/>1 Gbps| GCP_ROUTER
    AWS_TGW <-.->|IPsec VPN<br/>Standby| AZ_GW
    GCP_ROUTER <-.->|IPsec VPN<br/>Standby| AZ_GW

    AWS_TGW --- AWS_K8S
    AWS_TGW --- AWS_RDS_NET
    GCP_ROUTER --- GCP_K8S
    GCP_ROUTER --- GCP_SQL_NET
    AZ_GW --- AZ_K8S
```

### 3.2 Global Load Balancing Strategy

Cloudflare acts as the unified edge layer across all clouds:

| Layer | Technology | Purpose |
|-------|-----------|---------|
| **L7 (HTTP/S)** | Cloudflare Load Balancing | GeoDNS, health checks, weighted routing |
| **L4 (TCP)** | Cloudflare Spectrum | WebSocket connections (Liveblocks, previews) |
| **Edge Compute** | Cloudflare Workers | Auth token validation, A/B routing, edge caching |
| **Smart Routing** | Cloudflare Argo | Optimized path selection across Cloudflare backbone |

**Health Check Configuration:**

```hcl
# Terraform: Cloudflare health checks
resource "cloudflare_healthcheck" "aws_primary" {
  zone_id     = var.zone_id
  name        = "aws-us-east-1-health"
  address     = "api-aws-use1.forge.ai"
  type        = "HTTPS"
  port        = 443
  method      = "GET"
  path        = "/health"
  interval    = 15
  timeout     = 5
  retries     = 2
  consecutive_successes = 2
  consecutive_fails     = 3

  header {
    header = "Host"
    values = ["api.forge.ai"]
  }
}

resource "cloudflare_load_balancer" "api" {
  zone_id          = var.zone_id
  name             = "api.forge.ai"
  fallback_pool_id = cloudflare_load_balancer_pool.azure_failover.id
  default_pool_ids = [
    cloudflare_load_balancer_pool.aws_primary.id,
    cloudflare_load_balancer_pool.gcp_secondary.id,
  ]
  steering_policy = "geo"

  pop_pools {
    pop  = "IAD"  # Washington DC
    pool_ids = [cloudflare_load_balancer_pool.aws_primary.id]
  }
  pop_pools {
    pop  = "ORD"  # Chicago
    pool_ids = [cloudflare_load_balancer_pool.gcp_secondary.id]
  }
  pop_pools {
    pop  = "FRA"  # Frankfurt
    pool_ids = [cloudflare_load_balancer_pool.aws_eu.id]
  }
}
```

### 3.3 DNS-Based Failover

```
api.forge.ai
├── Priority 1: AWS us-east-1 (weight: 60%)
├── Priority 1: AWS eu-west-1 (weight: 40%)
├── Priority 2: GCP us-central1 (weight: 50%)
├── Priority 2: GCP europe-west1 (weight: 50%)
└── Priority 3: Azure eastus (failover only)
```

Failover triggers when health checks fail for **3 consecutive intervals** (45 seconds). Cloudflare automatically drains traffic over 30 seconds to avoid connection drops.

### 3.4 Cross-Cloud VPN

We use IPsec VPN tunnels between cloud providers (upgrading to dedicated interconnects at scale):

| Link | Bandwidth | Latency | Monthly Cost |
|------|-----------|---------|--------------|
| AWS ↔ GCP (VPN) | 1.25 Gbps per tunnel | ~15ms | ~$75/tunnel |
| AWS ↔ Azure (VPN) | 1.25 Gbps per tunnel | ~20ms | ~$75/tunnel |
| AWS ↔ GCP (Interconnect) | 10 Gbps | ~5ms | ~$1,700/mo |
| AWS ↔ Azure (ExpressRoute) | 10 Gbps | ~8ms | ~$2,000/mo |

**Non-overlapping CIDR ranges** prevent routing conflicts across clouds.

---

## 4. Data Layer — Cross-Cloud Sync

### 4.1 PostgreSQL Replication Strategy

Forge AI uses PostgreSQL 16 with Drizzle ORM and pgBouncer connection pooling. Our cross-cloud database strategy uses a tiered approach:

```mermaid
graph TB
    subgraph AWS["AWS — Primary Database"]
        RDS_PRIMARY[(RDS PostgreSQL 16<br/>Primary Writer<br/>us-east-1)]
        RDS_READ_EU[(RDS Read Replica<br/>eu-west-1)]
        PGBOUNCER_AWS[pgBouncer<br/>Connection Pooling]
    end

    subgraph GCP["GCP — Cross-Cloud Replica"]
        CLOUDSQL[(Cloud SQL PostgreSQL<br/>Logical Replica<br/>us-central1)]
        CLOUDSQL_EU[(Cloud SQL<br/>Read Replica<br/>europe-west1)]
        PGBOUNCER_GCP[pgBouncer<br/>Connection Pooling]
    end

    subgraph Azure["Azure — Standby"]
        AZ_PG[(Azure Database<br/>PostgreSQL Flexible<br/>Async Replica)]
    end

    RDS_PRIMARY -->|Streaming Replication<br/>sync, RPO=0| RDS_READ_EU
    RDS_PRIMARY -->|pg_logical_replication<br/>async, RPO<5s| CLOUDSQL
    CLOUDSQL -->|Native Replication<br/>sync| CLOUDSQL_EU
    RDS_PRIMARY -.->|pg_basebackup + WAL shipping<br/>async, RPO<60s| AZ_PG

    PGBOUNCER_AWS --> RDS_PRIMARY
    PGBOUNCER_AWS --> RDS_READ_EU
    PGBOUNCER_GCP --> CLOUDSQL
    PGBOUNCER_GCP --> CLOUDSQL_EU
```

**Replication Tiers:**

| Tier | Source → Target | Method | RPO | Latency Impact |
|------|----------------|--------|-----|----------------|
| **Intra-AWS** | us-east-1 → eu-west-1 | Streaming (sync) | 0 | +5-10ms writes |
| **AWS → GCP** | RDS → Cloud SQL | `pglogical` | < 5s | None (async) |
| **AWS → Azure** | RDS → Azure DB | WAL shipping + pg_basebackup | < 60s | None (async) |

**pglogical Configuration:**

```sql
-- On AWS RDS Primary (publisher)
CREATE EXTENSION pglogical;
SELECT pglogical.create_node(
    node_name := 'aws_primary',
    dsn := 'host=forge-primary.xxxxx.us-east-1.rds.amazonaws.com dbname=forgeai'
);
SELECT pglogical.replication_set_add_all_tables('default', ARRAY['public']);

-- On GCP Cloud SQL (subscriber)
CREATE EXTENSION pglogical;
SELECT pglogical.create_node(
    node_name := 'gcp_replica',
    dsn := 'host=/cloudsql/forge-ai:us-central1:forge-db dbname=forgeai'
);
SELECT pglogical.create_subscription(
    subscription_name := 'aws_to_gcp',
    provider_dsn := 'host=forge-primary.xxxxx.us-east-1.rds.amazonaws.com
                     dbname=forgeai user=replication_user password=...',
    replication_sets := ARRAY['default']
);
```

**CockroachDB Alternative (Phase 4):**  
For true multi-cloud active-active writes, we evaluate CockroachDB as a PostgreSQL-compatible distributed database. It provides automatic geo-partitioning and conflict-free multi-region writes, eliminating the need for manual replication. Trade-off: higher per-node cost and slightly increased write latency (~10-20ms for cross-region consensus).

### 4.2 Redis — Active-Active Geo-Distribution

```mermaid
graph LR
    subgraph AWS_Redis["AWS ElastiCache"]
        RE_AWS_1[Redis Node<br/>us-east-1<br/>Read/Write]
        RE_AWS_2[Redis Node<br/>eu-west-1<br/>Read/Write]
    end

    subgraph GCP_Redis["GCP Memorystore"]
        RE_GCP_1[Redis Node<br/>us-central1<br/>Read/Write]
    end

    subgraph Redis_Enterprise["Redis Enterprise Cloud"]
        RE_CTRL[Active-Active Controller<br/>CRDT-based Sync]
    end

    RE_AWS_1 <-->|CRDT Sync| RE_CTRL
    RE_AWS_2 <-->|CRDT Sync| RE_CTRL
    RE_GCP_1 <-->|CRDT Sync| RE_CTRL
```

We use **Redis Enterprise** with Active-Active Geo-Distribution for cross-cloud Redis. This is critical for:

- **BullMQ job queues** — jobs must be visible across regions
- **Session state** — user sessions roaming between regions
- **Rate limiting** — AI request quotas (Free: 50/day, Pro: 500/day) must be globally consistent
- **Real-time presence** — Liveblocks collaboration state caching

**Conflict Resolution:** Redis Enterprise uses CRDTs (Conflict-free Replicated Data Types). Counters merge additively; strings use last-writer-wins with vector clocks; sets use add-wins semantics.

### 4.3 Object Storage — Cross-Cloud Replication

Forge AI stores user avatars, project snapshots, and generated assets in S3-compatible storage (MinIO locally, S3/GCS/Blob in production).

**Replication Strategy:**

```hcl
# Terraform: S3 cross-region replication
resource "aws_s3_bucket_replication_configuration" "forge_assets" {
  bucket = aws_s3_bucket.forge_assets_primary.id
  role   = aws_iam_role.replication.arn

  rule {
    id     = "replicate-to-eu"
    status = "Enabled"
    destination {
      bucket        = aws_s3_bucket.forge_assets_eu.arn
      storage_class = "STANDARD_IA"
    }
  }
}

# Cross-cloud replication via rclone CronJob
# Runs every 5 minutes, syncs S3 → GCS
resource "kubernetes_cron_job_v1" "s3_to_gcs_sync" {
  metadata {
    name      = "s3-to-gcs-sync"
    namespace = "forge-system"
  }
  spec {
    schedule = "*/5 * * * *"
    job_template {
      spec {
        template {
          spec {
            container {
              name    = "rclone"
              image   = "rclone/rclone:latest"
              command = ["rclone", "sync", "s3:forge-assets", "gcs:forge-assets-gcp",
                         "--transfers=32", "--checkers=16", "--fast-list"]
            }
          }
        }
      }
    }
  }
}
```

| Storage Tier | Source | Destination | Method | Frequency |
|-------------|--------|-------------|--------|-----------|
| **Intra-AWS** | S3 us-east-1 | S3 eu-west-1 | S3 Cross-Region Replication | Real-time |
| **AWS → GCP** | S3 | GCS | rclone sync CronJob | Every 5 min |
| **AWS → Azure** | S3 | Blob Storage | rclone sync CronJob | Every 15 min |

### 4.4 Conflict Resolution Strategies

| Data Type | Strategy | Rationale |
|-----------|----------|-----------|
| **User records** | Last-writer-wins (timestamp) | Low conflict probability; single-user writes |
| **Workspace data** | Application-level merge via Liveblocks CRDT | Real-time collaboration already handles this |
| **AI rate counters** | CRDT counters (additive merge) | Monotonic; no conflicts possible |
| **BullMQ jobs** | Idempotent job IDs + deduplication | Jobs carry UUIDs; duplicate processing is safe |
| **File assets** | Content-addressable storage (SHA-256 keys) | Immutable blobs; no conflict by design |

---

## 5. Application Layer

### 5.1 Stateless Service Deployment

Forge AI's services are stateless by design (ADR-008). Session state lives in Redis, database state in PostgreSQL, and file state in S3-compatible storage. This makes multi-cloud deployment straightforward:

```mermaid
graph TB
    subgraph GHCR["GitHub Container Registry"]
        IMG_WEB[forge-ai/web:sha-abc123]
        IMG_API[forge-ai/api:sha-abc123]
    end

    subgraph AWS["AWS EKS"]
        AWS_WEB[web Deployment<br/>3 replicas]
        AWS_API[api Deployment<br/>5 replicas]
    end

    subgraph GCP["GCP GKE"]
        GCP_WEB[web Deployment<br/>2 replicas]
        GCP_API[api Deployment<br/>3 replicas]
    end

    subgraph Azure["Azure AKS"]
        AZ_WEB[web Deployment<br/>1 replica — standby]
        AZ_API[api Deployment<br/>1 replica — standby]
    end

    IMG_WEB --> AWS_WEB
    IMG_WEB --> GCP_WEB
    IMG_WEB --> AZ_WEB
    IMG_API --> AWS_API
    IMG_API --> GCP_API
    IMG_API --> AZ_API
```

### 5.2 Shared Container Registry

**GHCR (GitHub Container Registry)** serves as the single source of truth for container images:

1. GitHub Actions builds images on every merge to `main`
2. Images are tagged with commit SHA and `latest`
3. Each cloud pulls from GHCR (or mirrors to cloud-native registries for faster pulls)

```yaml
# GitHub Actions: Build and push to GHCR + cloud registries
- name: Build and push
  uses: docker/build-push-action@v5
  with:
    push: true
    tags: |
      ghcr.io/forge-ai/api:${{ github.sha }}
      ghcr.io/forge-ai/api:latest
      ${{ secrets.AWS_ECR_REGISTRY }}/forge-ai/api:${{ github.sha }}
      ${{ secrets.GCP_AR_REGISTRY }}/forge-ai/api:${{ github.sha }}
```

### 5.3 Configuration Management

**HashiCorp Vault** provides unified secret management across clouds:

```mermaid
graph LR
    VAULT[HashiCorp Vault<br/>Primary: AWS<br/>Replica: GCP]

    subgraph AWS
        AWS_APP[API Pods] -->|Vault Agent Sidecar| VAULT
    end

    subgraph GCP
        GCP_APP[API Pods] -->|Vault Agent Sidecar| VAULT
    end

    subgraph Azure
        AZ_APP[API Pods] -->|Vault Agent Sidecar| VAULT
    end

    VAULT --> AWS_SECRETS[AWS Secrets Engine]
    VAULT --> GCP_SECRETS[GCP Secrets Engine]
    VAULT --> AZ_SECRETS[Azure Secrets Engine]
```

**Cloud-specific environment variables** are injected at deploy time via External Secrets Operator:

```yaml
# Kubernetes ExternalSecret pulling from Vault
apiVersion: external-secrets.io/v1beta1
kind: ExternalSecret
metadata:
  name: forge-api-secrets
spec:
  refreshInterval: 5m
  secretStoreRef:
    name: vault-backend
    kind: ClusterSecretStore
  target:
    name: forge-api-env
  data:
    - secretKey: DATABASE_URL
      remoteRef:
        key: forge/data/database
        property: url
    - secretKey: REDIS_URL
      remoteRef:
        key: forge/data/redis
        property: url
    - secretKey: BEDROCK_ACCESS_KEY
      remoteRef:
        key: forge/data/ai-providers
        property: bedrock_key
```

### 5.4 Service Mesh — Multi-Cluster

**Consul Connect** (preferred over Istio for simplicity) provides:

- **mTLS** between all services across clouds
- **Service discovery** across Kubernetes clusters
- **Traffic splitting** for canary deployments
- **Intentions** (authorization policies) that span clouds

```hcl
# Consul mesh gateway for cross-cloud traffic
resource "consul_config_entry" "mesh_gateway" {
  kind = "mesh"
  name = "mesh"

  config_json = jsonencode({
    Peering = {
      PeerThroughMeshGateways = true
    }
  })
}

resource "consul_peering" "aws_to_gcp" {
  peer_name     = "gcp-us-central1"
  peering_token = consul_peering_token.gcp_token.peering_token
}
```

---

## 6. Preview Container Orchestration

Forge AI runs Docker containers for per-project previews (live app previews in the editor). In a multi-cloud setup, previews must be routed to the region closest to the user.

### 6.1 Region-Aware Preview Routing

```mermaid
sequenceDiagram
    participant User
    participant CF as Cloudflare Worker
    participant Scheduler as Preview Scheduler
    participant AWS_Preview as AWS Preview Pool
    participant GCP_Preview as GCP Preview Pool

    User->>CF: Start Preview (project-id: abc)
    CF->>CF: Detect user region<br/>(CF-IPCountry header)

    alt User in Americas
        CF->>Scheduler: Schedule in AWS us-east-1
        Scheduler->>AWS_Preview: Spin up container
        AWS_Preview-->>User: wss://preview-use1.forge.ai/abc
    else User in Europe
        CF->>Scheduler: Schedule in AWS eu-west-1
        Scheduler->>AWS_Preview: Spin up container
        AWS_Preview-->>User: wss://preview-euw1.forge.ai/abc
    else User in Asia-Pacific
        CF->>Scheduler: Schedule in GCP asia-east1
        Scheduler->>GCP_Preview: Spin up container
        GCP_Preview-->>User: wss://preview-ae1.forge.ai/abc
    end
```

### 6.2 Cross-Cloud Container Scheduling

| Decision Factor | Weight | Criteria |
|----------------|--------|----------|
| **User proximity** | 40% | Lowest latency region to user's IP |
| **Capacity** | 30% | Available container slots in region |
| **Cost** | 20% | Spot/preemptible pricing in region |
| **Affinity** | 10% | Keep user's containers in same region |

The preview scheduler is a BullMQ worker that evaluates these factors and dispatches container creation to the optimal region via the Kubernetes API of that cluster.

### 6.3 Preview Resource Limits

Each preview container is constrained to prevent noisy-neighbor issues:

```yaml
resources:
  requests:
    cpu: "250m"
    memory: "256Mi"
  limits:
    cpu: "1000m"
    memory: "512Mi"
```

Preview containers are evicted after **30 minutes of inactivity** (Free tier) or **2 hours** (Pro tier).

---

## 7. AI Provider Distribution

Forge AI's AI routing engine already supports a multi-provider fallback chain. In a multi-cloud deployment, we colocate AI calls with the native provider in each cloud:

### 7.1 Provider-to-Cloud Mapping

```mermaid
graph TB
    subgraph Router["AI Router Service"]
        ROUTER[Intelligent Router<br/>Latency + Cost + Availability]
    end

    subgraph AWS_AI["AWS Regions"]
        BEDROCK_USE1[Bedrock us-east-1<br/>Claude 3.5 Sonnet v2<br/>Primary]
        BEDROCK_EUW1[Bedrock eu-west-1<br/>Claude 3.5 Sonnet v2]
    end

    subgraph GCP_AI["GCP Regions"]
        GEMINI_USC1[Vertex AI us-central1<br/>Gemini 2.0 Flash<br/>1M context]
        GEMINI_EUW1[Vertex AI europe-west1<br/>Gemini 2.0 Flash]
    end

    subgraph Azure_AI["Azure Regions"]
        OPENAI_EUS[Azure OpenAI eastus<br/>GPT-4o<br/>Last resort]
        OPENAI_WEU[Azure OpenAI westeurope<br/>GPT-4o]
    end

    subgraph Direct["Direct API"]
        ANTHROPIC[Anthropic API<br/>Claude 3.5 Sonnet<br/>Fallback for Bedrock outage]
    end

    ROUTER -->|Priority 1| BEDROCK_USE1
    ROUTER -->|Priority 1| BEDROCK_EUW1
    ROUTER -->|Priority 2| ANTHROPIC
    ROUTER -->|Priority 3| GEMINI_USC1
    ROUTER -->|Priority 3| GEMINI_EUW1
    ROUTER -->|Priority 4| OPENAI_EUS
    ROUTER -->|Priority 4| OPENAI_WEU
```

### 7.2 Routing Logic

```
FUNCTION routeAIRequest(request, userRegion):
    # Step 1: Prefer colocated provider
    IF userRegion in AWS_REGIONS:
        candidates = [Bedrock(region), Anthropic, Gemini, OpenAI]
    ELIF userRegion in GCP_REGIONS:
        candidates = [Gemini(region), Bedrock(nearest_aws), Anthropic, OpenAI]
    ELIF userRegion in AZURE_REGIONS:
        candidates = [OpenAI(region), Bedrock(nearest_aws), Anthropic, Gemini]

    # Step 2: Filter by task capability
    IF request.task == "screenshot_to_code":
        candidates = candidates.filter(supports_vision)

    IF request.task == "inline_suggestion":
        candidates = candidates.filter(p50_latency < 300ms)

    # Step 3: Circuit breaker check
    FOR provider IN candidates:
        IF circuitBreaker(provider).isOpen:
            CONTINUE
        TRY:
            RETURN provider.complete(request)
        CATCH timeout, rateLimit, serverError:
            circuitBreaker(provider).recordFailure()

    THROW AllProvidersUnavailable
```

### 7.3 AI Cost Comparison

| Provider | Model | Input (per 1M tokens) | Output (per 1M tokens) | Latency (p50) | Context |
|----------|-------|----------------------|------------------------|---------------|---------|
| **Bedrock** | Claude 3.5 Sonnet v2 | $3.00 | $15.00 | ~800ms | 200K |
| **Anthropic** | Claude 3.5 Sonnet | $3.00 | $15.00 | ~900ms | 200K |
| **Vertex AI** | Gemini 2.0 Flash | $0.10 | $0.40 | ~500ms | 1M |
| **Azure OpenAI** | GPT-4o | $2.50 | $10.00 | ~700ms | 128K |
| **Bedrock** | Claude 3.5 Haiku | $0.80 | $4.00 | ~250ms | 200K |

**Cost Optimization:** Route non-critical tasks (code review, summarization) to Gemini 2.0 Flash (40× cheaper than Claude). Reserve Claude for high-fidelity code generation.

---

## 8. Observability Across Clouds

### 8.1 Centralized Observability Stack

```mermaid
graph TB
    subgraph Sources["Data Sources"]
        AWS_LOGS[AWS CloudWatch<br/>EKS + RDS Logs]
        GCP_LOGS[GCP Cloud Logging<br/>GKE + Cloud SQL Logs]
        AZ_LOGS[Azure Monitor<br/>AKS Logs]
        APP_METRICS[Application Metrics<br/>Prometheus / OpenTelemetry]
        TRACES[Distributed Traces<br/>OpenTelemetry SDK]
    end

    subgraph Platform["Observability Platform"]
        DATADOG[Datadog<br/>or Grafana Cloud]
        DD_LOGS[Log Management]
        DD_APM[APM / Traces]
        DD_METRICS[Infrastructure Metrics]
        DD_DASH[Unified Dashboards]
    end

    subgraph Alerting["Alert Management"]
        PAGERDUTY[PagerDuty]
        SLACK[Slack #forge-alerts]
        RUNBOOK[Automated Runbooks]
    end

    AWS_LOGS --> DD_LOGS
    GCP_LOGS --> DD_LOGS
    AZ_LOGS --> DD_LOGS
    APP_METRICS --> DD_METRICS
    TRACES --> DD_APM

    DD_LOGS --> DD_DASH
    DD_APM --> DD_DASH
    DD_METRICS --> DD_DASH

    DD_DASH --> PAGERDUTY
    DD_DASH --> SLACK
    PAGERDUTY --> RUNBOOK
```

### 8.2 OpenTelemetry Integration

All Forge AI services emit traces via the OpenTelemetry SDK, ensuring correlation across cloud boundaries:

```typescript
// apps/api/src/telemetry.ts
import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';

const sdk = new NodeSDK({
  traceExporter: new OTLPTraceExporter({
    url: process.env.OTEL_EXPORTER_OTLP_ENDPOINT, // Datadog or Grafana agent
  }),
  serviceName: 'forge-api',
  serviceVersion: process.env.GIT_SHA,
  resource: {
    'cloud.provider': process.env.CLOUD_PROVIDER, // aws | gcp | azure
    'cloud.region': process.env.CLOUD_REGION,
    'deployment.environment': process.env.NODE_ENV,
  },
});
```

### 8.3 Key Dashboards

| Dashboard | Metrics | Alert Threshold |
|-----------|---------|-----------------|
| **API Health** | p99 latency, error rate, RPS | p99 > 500ms, error rate > 1% |
| **AI Provider** | Latency per provider, fallback rate, cost | Fallback rate > 10%, cost spike > 2× |
| **Cross-Cloud Replication** | Replication lag, sync failures | pg_logical lag > 30s, rclone failure |
| **Preview Containers** | Active containers, startup time, OOM kills | Startup > 10s, OOM > 5/hr |
| **Database** | Connection pool usage, query latency, WAL lag | Pool > 80%, query p99 > 100ms |
| **Edge (Cloudflare)** | Cache hit ratio, WAF blocks, origin health | Cache < 80%, health check fails |

### 8.4 Alert Correlation

Cross-cloud incidents often cascade. We use Datadog's alert correlation to group related alerts:

- **Database replication lag** (AWS → GCP) + **increased error rate** (GCP API) = single incident
- **Bedrock throttling** + **AI fallback spike** + **latency increase** = AI provider incident
- **Cloudflare health check failure** (region) + **pod crash loop** = regional outage

---

## 9. Failover & Disaster Recovery

### 9.1 Strategy Selection

| Component | Strategy | Rationale |
|-----------|----------|-----------|
| **Frontend (Next.js)** | Active-Active | Stateless, CDN-cached; all regions serve traffic |
| **API (Fastify)** | Active-Active (AWS+GCP), Active-Passive (Azure) | Stateless; Azure is cold standby |
| **PostgreSQL** | Active-Passive (write primary in AWS) | Single writer avoids conflicts; reads distributed |
| **Redis** | Active-Active (via Redis Enterprise CRDT) | Session + rate-limit data must be available everywhere |
| **Object Storage** | Active-Active (reads), Active-Passive (writes) | Writes go to primary S3; reads from nearest replica |
| **AI Providers** | Active-Active with circuit breaker | Each cloud uses its native AI provider |

### 9.2 Automated Failover Procedure

```mermaid
stateDiagram-v2
    [*] --> Healthy: All systems nominal

    Healthy --> Degraded: Health check failures<br/>(3 consecutive, 45s)
    Degraded --> Failover: Sustained failures > 2min<br/>OR manual trigger

    Failover --> DNS_Update: Cloudflare removes<br/>unhealthy origin
    DNS_Update --> Traffic_Drain: 30s graceful drain
    Traffic_Drain --> DB_Promote: If primary DB affected:<br/>promote replica
    DB_Promote --> Verify: Run integration tests<br/>against new primary
    Verify --> Recovered: All checks pass

    Recovered --> Healthy: Original region restored<br/>+ data reconciled

    Degraded --> Healthy: Self-healing<br/>(health checks recover)
```

**Failover Runbook (Automated):**

1. **Detection** (T+0s): Cloudflare health checks fail for origin pool
2. **Routing** (T+45s): Cloudflare removes unhealthy pool; traffic shifts to next priority
3. **DB Promotion** (T+2min): If DB primary is affected, promote GCP Cloud SQL replica
   - `SELECT pglogical.alter_subscription_disable('aws_to_gcp');`
   - Application config switches `DATABASE_URL` to GCP endpoint (via Vault)
4. **Validation** (T+3min): Synthetic tests confirm new primary is serving correctly
5. **Notification** (T+3min): PagerDuty alert + Slack notification to #forge-incidents

### 9.3 RTO and RPO Targets

| Scenario | RTO | RPO | Strategy |
|----------|-----|-----|----------|
| **Single region failure** | < 60 seconds | 0 (within AWS) | Automatic DNS failover |
| **AWS region failure** | < 5 minutes | < 5 seconds | GCP promotion + pglogical |
| **Full AWS outage** | < 15 minutes | < 30 seconds | GCP + Azure activation |
| **Database corruption** | < 30 minutes | < 1 minute | Point-in-time recovery (PITR) |
| **Complete multi-cloud failure** | < 4 hours | < 5 minutes | Restore from S3 backups |

### 9.4 Chaos Engineering

We validate multi-cloud resilience with scheduled chaos experiments:

| Experiment | Tool | Frequency | Expected Behavior |
|-----------|------|-----------|-------------------|
| Kill random API pods | Chaos Mesh | Daily | Zero user impact; K8s restarts pods |
| Simulate Bedrock outage | Custom (block endpoint) | Weekly | Automatic fallback to Anthropic → Gemini |
| Fail AWS region | Cloudflare API (remove pool) | Monthly | Traffic shifts to GCP in < 60s |
| Database failover drill | Manual trigger | Quarterly | GCP replica promoted in < 5 min |
| Full cloud evacuation | Orchestrated | Semi-annually | All traffic served from secondary cloud |

---

## 10. Cost Optimization

### 10.1 Compute Cost Strategy

| Strategy | AWS | GCP | Azure | Savings |
|----------|-----|-----|-------|---------|
| **Spot/Preemptible** (stateless workloads) | Spot Instances | Preemptible VMs | Spot VMs | 60-90% |
| **Reserved Instances** (databases, baseline) | RDS Reserved | Committed Use | Reserved | 30-60% |
| **Autoscaling** | Karpenter | GKE Autopilot | AKS KEDA | Variable |
| **Right-sizing** | Compute Optimizer | Recommender | Advisor | 15-30% |

**Karpenter Configuration (AWS EKS):**

```yaml
apiVersion: karpenter.sh/v1beta1
kind: NodePool
metadata:
  name: forge-api-spot
spec:
  template:
    spec:
      requirements:
        - key: karpenter.sh/capacity-type
          operator: In
          values: ["spot"]
        - key: node.kubernetes.io/instance-type
          operator: In
          values: ["m6i.xlarge", "m6a.xlarge", "m5.xlarge", "c6i.xlarge"]
      nodeClassRef:
        name: default
  disruption:
    consolidationPolicy: WhenUnderutilized
    expireAfter: 720h
  limits:
    cpu: "100"
    memory: "400Gi"
```

### 10.2 Egress Cost Management

Cross-cloud data transfer (egress) is the hidden cost of multi-cloud:

| Path | Cost per GB | Mitigation |
|------|------------|------------|
| AWS → Internet | $0.09 | Cloudflare caching; S3 CloudFront |
| AWS → GCP (via internet) | $0.09 | Use VPN/Interconnect ($0.02/GB) |
| GCP → Internet | $0.08-$0.12 | GCP Premium Tier CDN |
| Cross-region (same cloud) | $0.01-$0.02 | Acceptable; minimize unnecessary sync |

**Mitigation Strategies:**

1. **Cloudflare as egress proxy** — Cache API responses at edge; reduce origin hits by 60-80%
2. **Compress replication traffic** — Enable gzip for pg_logical WAL streams
3. **Selective replication** — Only replicate tables needed for reads in secondary clouds
4. **Egress budgets** — Datadog monitors with alerts at $X/day thresholds

### 10.3 Monthly Cost Estimate (Steady State)

| Component | AWS (Primary) | GCP (Secondary) | Azure (Standby) | Total |
|-----------|--------------|-----------------|-----------------|-------|
| **Compute (EKS/GKE/AKS)** | $3,200 | $1,800 | $400 | $5,400 |
| **Database (PostgreSQL)** | $1,500 | $800 | $200 | $2,500 |
| **Redis** | $600 | $300 | $100 | $1,000 |
| **Object Storage** | $200 | $100 | $50 | $350 |
| **Networking / Egress** | $500 | $300 | $50 | $850 |
| **AI Providers** | $2,000 | $800 | $200 | $3,000 |
| **Observability** | — | — | — | $1,500 |
| **VPN / Interconnect** | $150 | $150 | $75 | $375 |
| **Total** | **$8,150** | **$4,250** | **$1,075** | **$15,000** |

*Estimates based on moderate traffic (10K DAU). Spot instances and reserved capacity can reduce compute costs by 40-60%.*

### 10.4 FinOps Dashboard

Track multi-cloud spend with a unified FinOps view:

- **Infracost** for Terraform cost estimation pre-deploy
- **Kubecost** for Kubernetes cost allocation per service/namespace
- **Cloud billing APIs** aggregated into a Grafana dashboard
- **Budget alerts** at 80% and 100% of monthly targets per cloud

---

## 11. Security in Multi-Cloud

### 11.1 Unified Identity — OIDC Federation

```mermaid
graph TB
    subgraph IdP["Identity Provider"]
        KEYCLOAK[Keycloak<br/>OIDC / SAML]
    end

    subgraph Workload_Identity["Workload Identity Federation"]
        AWS_ROLES[AWS IAM Roles<br/>via OIDC Trust]
        GCP_WIF[GCP Workload Identity<br/>Federation]
        AZ_MI[Azure Managed Identity<br/>via Federated Credentials]
    end

    subgraph Services["Forge AI Services"]
        API_PODS[API Pods<br/>All Clouds]
    end

    KEYCLOAK -->|OIDC Tokens| API_PODS
    API_PODS -->|Assume Role via OIDC| AWS_ROLES
    API_PODS -->|Exchange Token| GCP_WIF
    API_PODS -->|Federated Login| AZ_MI
```

**No long-lived cloud credentials** are stored in application code or Kubernetes secrets. Each cloud's workload identity system exchanges short-lived tokens from our Keycloak OIDC provider.

### 11.2 Cross-Cloud Secret Management

| Capability | Implementation |
|-----------|---------------|
| **Secret Store** | HashiCorp Vault (HA cluster in AWS, replica in GCP) |
| **K8s Integration** | External Secrets Operator syncs Vault → K8s Secrets |
| **Rotation** | Vault auto-rotates database credentials every 24h |
| **Encryption** | Vault transit engine for application-level encryption |
| **Audit** | All secret access logged to Datadog |

### 11.3 Network Security — Zero Trust

```
┌─────────────────────────────────────────────────────────┐
│                    Zero Trust Layers                     │
├─────────────────────────────────────────────────────────┤
│ L1: Cloudflare WAF          → DDoS, bot protection     │
│ L2: Cloudflare Access       → User authentication      │
│ L3: Consul Connect mTLS     → Service-to-service auth  │
│ L4: K8s Network Policies    → Pod-level isolation       │
│ L5: PostgreSQL RLS          → Row-level data isolation  │
│ L6: Vault Policies          → Secret access control     │
└─────────────────────────────────────────────────────────┘
```

**Key Policies:**

- All cross-cloud traffic encrypted in transit (IPsec VPN + mTLS)
- No public IPs on database or Redis instances
- Kubernetes Network Policies deny all ingress by default; explicit allow-lists per service
- PostgreSQL Row-Level Security (RLS) enforces workspace isolation at the database layer
- Container images scanned for CVEs before deployment (Trivy in CI/CD)

### 11.4 Compliance Considerations

| Requirement | Implementation |
|------------|---------------|
| **GDPR** | EU user data stays in eu-west-1 / europe-west1; data residency enforced at routing layer |
| **SOC 2 Type II** | Centralized audit logs; access controls; encrypted at rest and in transit |
| **HIPAA** | Not currently targeted; architecture supports it with BAA-eligible services |
| **Data Sovereignty** | Cloudflare Geo-Key Manager restricts TLS key storage to specific regions |

---

## 12. Implementation Roadmap

### Phase 1: Single-Cloud Production (AWS) — Months 1-3

**Goal:** Production-ready on AWS with solid foundations for multi-cloud.

| Task | Details | Status |
|------|---------|--------|
| EKS cluster in us-east-1 | Karpenter, spot instances, Traefik ingress | 🔲 |
| RDS PostgreSQL 16 | Multi-AZ, pgBouncer sidecar, automated backups | 🔲 |
| ElastiCache Redis 7 | Cluster mode, encryption at rest | 🔲 |
| S3 + CloudFront | Object storage with CDN for assets | 🔲 |
| Bedrock integration | Claude 3.5 Sonnet as primary AI | 🔲 |
| Cloudflare DNS + CDN | Edge caching, WAF, DDoS protection | 🔲 |
| GitHub Actions CI/CD | Build → GHCR → EKS deploy | 🔲 |
| Datadog integration | Logs, metrics, APM | 🔲 |
| Vault deployment | Secrets management, database credential rotation | 🔲 |

### Phase 2: Multi-Region within AWS — Months 3-6

**Goal:** High availability within AWS; eliminate single-region risk.

| Task | Details |
|------|---------|
| EKS cluster in eu-west-1 | Mirror us-east-1 topology |
| RDS read replica in eu-west-1 | Streaming replication, sync mode |
| S3 Cross-Region Replication | Real-time replication us-east-1 → eu-west-1 |
| Cloudflare GeoDNS | Route EU users to eu-west-1 |
| Multi-region Redis | ElastiCache Global Datastore |
| Preview containers in eu-west-1 | Region-aware scheduling |
| DR drills | Quarterly failover testing |

### Phase 3: Add GCP — Months 6-9

**Goal:** Multi-cloud presence; native Gemini access; geographic expansion.

| Task | Details |
|------|---------|
| GKE cluster in us-central1 | Same Helm charts, different values |
| Cloud SQL PostgreSQL | pglogical replication from AWS RDS |
| Cross-cloud VPN (AWS ↔ GCP) | IPsec tunnels via Transit Gateway + Cloud Router |
| Vertex AI / Gemini integration | Native Gemini as Tier 3 AI provider |
| Redis Enterprise | Active-Active across AWS + GCP |
| rclone S3 → GCS sync | CronJob for object storage replication |
| Consul Connect mesh | Service mesh spanning AWS + GCP |
| Cross-cloud observability | Unified Datadog dashboards |

### Phase 4: Full Multi-Cloud + Automated Failover — Months 9-12

**Goal:** Automated failover across clouds; Azure as emergency standby; chaos engineering.

| Task | Details |
|------|---------|
| Azure AKS standby cluster | Minimal footprint, scale-from-zero |
| Azure OpenAI integration | GPT-4o as Tier 4 AI provider |
| Automated failover runbooks | Cloudflare API + Vault config switching |
| CockroachDB evaluation | Potential replacement for pglogical setup |
| Chaos engineering program | Chaos Mesh experiments across all clouds |
| FinOps dashboard | Unified cost tracking and optimization |
| Compliance audit | SOC 2 Type II covering multi-cloud setup |
| GCP europe-west1 expansion | Full EU presence on GCP |

```mermaid
gantt
    title Forge AI Multi-Cloud Implementation Roadmap
    dateFormat YYYY-MM
    axisFormat %b %Y

    section Phase 1 — AWS Single Region
    EKS + RDS + Redis in us-east-1    :p1a, 2025-07, 2M
    Bedrock + Cloudflare + CI/CD       :p1b, 2025-08, 2M
    Vault + Observability              :p1c, 2025-09, 1M

    section Phase 2 — AWS Multi-Region
    eu-west-1 EKS + RDS replica        :p2a, 2025-10, 2M
    GeoDNS + S3 CRR + Preview routing  :p2b, 2025-11, 1M
    DR drills                          :p2c, 2025-12, 1M

    section Phase 3 — Add GCP
    GKE + Cloud SQL + VPN              :p3a, 2026-01, 2M
    Gemini + Redis Enterprise          :p3b, 2026-02, 2M
    Consul mesh + observability        :p3c, 2026-03, 1M

    section Phase 4 — Full Multi-Cloud
    Azure standby + OpenAI             :p4a, 2026-04, 2M
    Automated failover + chaos         :p4b, 2026-05, 2M
    FinOps + compliance                :p4c, 2026-06, 1M
```

---

## 13. Decision Matrix

### 13.1 When to Use Which Cloud

| Component | AWS | GCP | Azure | Decision Criteria |
|-----------|-----|-----|-------|-------------------|
| **Primary compute** | ✅ Primary | ✅ Secondary | ⚠️ Standby | AWS has deepest K8s ecosystem; GCP GKE is excellent alternative |
| **PostgreSQL** | ✅ Writer | ✅ Read replica | ⚠️ Cold standby | RDS maturity; pglogical for cross-cloud |
| **Redis** | ✅ Active | ✅ Active | ⚠️ Passive | Redis Enterprise bridges AWS ↔ GCP natively |
| **Object Storage** | ✅ Primary | ✅ Replica | ⚠️ Backup | S3 is the standard; GCS for regional reads |
| **AI — Code Gen** | ✅ Bedrock Claude | ⚠️ Fallback | ❌ | Claude 3.5 Sonnet is best for code |
| **AI — Vision** | ✅ Bedrock Claude | ✅ Gemini | ❌ | Both excel; Gemini cheaper |
| **AI — Inline Suggest** | ✅ Bedrock Haiku | ❌ | ❌ | Haiku < 300ms; nothing else competes |
| **AI — Summarization** | ⚠️ | ✅ Gemini Flash | ❌ | Gemini Flash 40× cheaper than Claude |
| **AI — Last Resort** | ❌ | ❌ | ✅ Azure OpenAI | GPT-4o when all else fails |
| **EU Data Residency** | ✅ eu-west-1 | ✅ europe-west1 | ⚠️ westeurope | AWS + GCP cover EU; Azure for redundancy |
| **APAC Coverage** | ⚠️ ap-southeast-1 | ✅ asia-east1 | ⚠️ | GCP has better APAC PoPs |
| **Cost-optimized batch** | ⚠️ Spot | ✅ Preemptible | ⚠️ Spot | GCP preemptible often cheapest |

### 13.2 Active-Active vs Active-Passive Decision Criteria

| Factor | Active-Active | Active-Passive |
|--------|--------------|----------------|
| **RTO requirement** | < 60 seconds | < 15 minutes acceptable |
| **Data consistency** | Eventual consistency acceptable | Strong consistency required |
| **Cost tolerance** | 2× infrastructure cost | 1.3-1.5× infrastructure cost |
| **Traffic volume** | High enough to justify multi-region | Moderate; single region sufficient |
| **Regulatory** | Data must be served from multiple regions | Single region meets compliance |

**Forge AI Recommendation:**

| Component | Mode | Justification |
|-----------|------|---------------|
| Frontend + API | **Active-Active** (AWS + GCP) | Stateless; user-facing latency matters |
| Database writes | **Active-Passive** (AWS primary) | Write conflicts too complex; reads distributed |
| Redis | **Active-Active** (CRDT) | Session + rate limiting must be global |
| Object Storage | **Active-Active reads**, passive writes | Reads are 95% of operations |
| AI Providers | **Active-Active** | Each cloud uses its native provider |
| Azure | **Active-Passive** (cold standby) | Emergency only; keeps costs minimal |

### 13.3 Terraform Multi-Provider Setup

```hcl
# providers.tf — Multi-cloud Terraform configuration
terraform {
  required_version = ">= 1.5"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    google = {
      source  = "hashicorp/google"
      version = "~> 5.0"
    }
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 3.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 4.0"
    }
    helm = {
      source  = "hashicorp/helm"
      version = "~> 2.0"
    }
    vault = {
      source  = "hashicorp/vault"
      version = "~> 3.0"
    }
  }

  backend "s3" {
    bucket         = "forge-ai-terraform-state"
    key            = "multi-cloud/terraform.tfstate"
    region         = "us-east-1"
    dynamodb_table = "terraform-locks"
    encrypt        = true
  }
}

# AWS — Primary
provider "aws" {
  region = "us-east-1"
  alias  = "us_east_1"
}

provider "aws" {
  region = "eu-west-1"
  alias  = "eu_west_1"
}

# GCP — Secondary
provider "google" {
  project = "forge-ai-production"
  region  = "us-central1"
  alias   = "us_central1"
}

provider "google" {
  project = "forge-ai-production"
  region  = "europe-west1"
  alias   = "europe_west1"
}

# Azure — Failover
provider "azurerm" {
  features {}
  alias           = "eastus"
  subscription_id = var.azure_subscription_id
}

# Cloudflare — Edge
provider "cloudflare" {
  api_token = var.cloudflare_api_token
}

# Vault — Secrets
provider "vault" {
  address = "https://vault.forge.ai:8200"
}
```

```hcl
# modules/kubernetes-cluster/main.tf — Cloud-agnostic K8s module
variable "cloud" {
  type = string
  validation {
    condition     = contains(["aws", "gcp", "azure"], var.cloud)
    error_message = "Cloud must be one of: aws, gcp, azure"
  }
}

variable "region" { type = string }
variable "cluster_name" { type = string }
variable "node_count" { type = number }
variable "node_type" { type = string }

# AWS EKS
module "eks" {
  count   = var.cloud == "aws" ? 1 : 0
  source  = "terraform-aws-modules/eks/aws"
  version = "~> 19.0"

  cluster_name    = var.cluster_name
  cluster_version = "1.29"

  vpc_id     = module.vpc[0].vpc_id
  subnet_ids = module.vpc[0].private_subnets

  eks_managed_node_groups = {
    forge_workers = {
      instance_types = [var.node_type]
      capacity_type  = "SPOT"
      min_size       = 1
      max_size       = var.node_count * 3
      desired_size   = var.node_count
    }
  }
}

# GCP GKE
module "gke" {
  count   = var.cloud == "gcp" ? 1 : 0
  source  = "terraform-google-modules/kubernetes-engine/google"
  version = "~> 30.0"

  project_id = var.gcp_project_id
  name       = var.cluster_name
  region     = var.region

  node_pools = [
    {
      name               = "forge-workers"
      machine_type       = var.node_type
      preemptible        = true
      min_count          = 1
      max_count          = var.node_count * 3
      initial_node_count = var.node_count
    }
  ]
}

# Azure AKS
module "aks" {
  count   = var.cloud == "azure" ? 1 : 0
  source  = "Azure/aks/azurerm"
  version = "~> 7.0"

  resource_group_name = var.azure_resource_group
  cluster_name        = var.cluster_name
  location            = var.region

  default_node_pool = {
    name                = "forgeworkers"
    vm_size             = var.node_type
    enable_auto_scaling = true
    min_count           = 1
    max_count           = var.node_count * 3
    node_count          = var.node_count
    priority            = "Spot"
  }
}
```

---

## Appendix A: Glossary

| Term | Definition |
|------|-----------|
| **Active-Active** | All regions serve live traffic simultaneously |
| **Active-Passive** | One region serves traffic; others are standby replicas |
| **CRDT** | Conflict-free Replicated Data Type; enables eventual consistency without coordination |
| **GeoDNS** | DNS resolution that returns different IPs based on the requester's geographic location |
| **pglogical** | PostgreSQL extension for logical replication across independent PostgreSQL instances |
| **RTO** | Recovery Time Objective; maximum acceptable downtime |
| **RPO** | Recovery Point Objective; maximum acceptable data loss (measured in time) |
| **WAL** | Write-Ahead Log; PostgreSQL's mechanism for durability and replication |

## Appendix B: Key Decisions Log

| Decision | Choice | Alternatives Considered | Rationale |
|----------|--------|------------------------|-----------|
| Cross-cloud DB replication | pglogical | CockroachDB, Citus, manual WAL shipping | Lowest complexity; standard PostgreSQL; CockroachDB evaluated for Phase 4 |
| Service mesh | Consul Connect | Istio, Linkerd, Cilium | Simpler operations; HashiCorp ecosystem alignment (Vault + Consul) |
| Edge layer | Cloudflare | AWS CloudFront + Route 53, Fastly | Cloud-agnostic; best DDoS; Workers for edge logic; unified across all clouds |
| Secret management | HashiCorp Vault | AWS Secrets Manager, GCP Secret Manager | Cloud-agnostic; dynamic secrets; audit trail; single pane of glass |
| Container registry | GHCR (primary) | ECR, Artifact Registry, ACR | Aligned with GitHub Actions CI/CD; pull from any cloud |
| Redis cross-cloud | Redis Enterprise Active-Active | Self-managed Redis Cluster, Dragonfly | CRDT-based; managed service; avoids split-brain |
| Observability | Datadog | Grafana Cloud, New Relic, native per-cloud | Best multi-cloud support; single dashboard; APM + logs + metrics unified |
| IaC | Terraform (multi-provider) | Pulumi, Crossplane, per-cloud IaC | Industry standard; mature providers for all three clouds |

---

*This document is maintained by the Forge AI Platform Engineering team. For questions or proposed changes, open a PR against `docs/CROSS_CLOUD_SCALING.md`.*
