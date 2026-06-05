# SuccessAI Backend

SuccessAI is a cold email outreach and sales automation platform. This repository contains the Node.js backend that powers the API, background job workers, and integrations with email infrastructure, billing, AI, and third-party services.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Runtime | Node.js 18 (ES Modules) |
| Framework | Express 4 |
| Database | MongoDB 7 via Mongoose 7 |
| Cache / Queues | Redis 7 + BullMQ v5 |
| Email Infrastructure | PostalSys EmailEngine v2.46 (self-hosted IMAP/SMTP) |
| AI | OpenAI 3.3 |
| Billing | Stripe 17 |
| LinkedIn Outreach | Unipile SDK |
| Search | Elasticsearch 8 |
| CRM Integration | HubSpot (OAuth, contacts, deals, webhooks) |
| Automation | Zapier (polling triggers + action inputs) |
| Customer Support | Intercom |
| Notifications | Slack (@slack/web-api) |
| Error Monitoring | Sentry, Rollbar, New Relic |
| Cloud / Email | AWS SDK, Azure Communication Email, Azure MSAL |
| Validation | Joi |
| Testing | Jest + @shelf/jest-mongodb |
| Package Manager | pnpm 9 |

---

## Architecture

The application is split into an API server and several background worker processes. All processes share the same MongoDB and Redis instances.

```text
┌─────────────────────────────────────────┐
│              API Server                 │
│  Express app  ·  REST  ·  Webhooks      │
│  Port 3300 (HTTP) / 3301 (cluster)      │
└────────────────────┬────────────────────┘
                     │
        ┌────────────┴────────────┐
        │      Shared Services    │
        │  MongoDB  ·  Redis      │
        │  EmailEngine            │
        └────────────┬────────────┘
                     │
   ┌─────────────────┼──────────────────────┐
   │                 │                      │
┌──▼──────┐  ┌───────▼──────┐  ┌───────────▼────────┐
│  Lead   │  │  Campaign    │  │  Pipeline          │
│  Worker │  │  Worker      │  │  Worker            │
└─────────┘  └──────────────┘  └────────────────────┘
```

Worker processes can run embedded inside the API server process (controlled by environment flags) or as separate standalone processes.

---

## Docker Services

| Service | Container | Image | Port |
| --- | --- | --- | --- |
| API Server | successai-backend-c | successai/backend:latest | 3300, 3301 |
| MongoDB | success-mongo | mongo:7.0.12 | 27017 |
| Redis (main) | success-redis | redis:7.2.5 | 6379 |
| Redis (lead finder) | success-leadfinder-redis | redis:7.2.5 | 6378 |
| EmailEngine | success-emailengine | postalsys/emailengine:v2.46 | 4000 |

---

## Prerequisites

- Node.js 18.x
- pnpm 9.x
- MongoDB 7
- Redis 7
- PostalSys EmailEngine v2.46 (or Docker)

---

## Getting Started

### Running with Docker

```bash
# Copy and fill in environment variables
cp .env.example .env

# Build and start all services
docker compose up --build
```

The API will be available at `http://localhost:3300`.

### Running Locally (without Docker)

```bash
# Install dependencies
pnpm install

# Start development server (with hot reload)
pnpm dev

# Start production server
pnpm start
```

Make sure MongoDB, Redis (port 6379), a second Redis instance (port 6378), and EmailEngine (port 4000) are running and reachable before starting the server.

---

## Worker Processes

Workers handle all background job processing through BullMQ queues. By default they run embedded in the API server process. They can be started as separate processes for production scaling:

| Script | Process | Responsibility |
| --- | --- | --- |
| `pnpm start:lead` | leadMain | Lead finder, enrichment, and import jobs |
| `pnpm start:campaign` | campaignMain | Campaign send, warmup, and email maintenance jobs |
| `pnpm start:pipeline` | pipelineMain | Deal pipeline automation jobs |
| `pnpm start:autoscaler` | workerAutoscalerMain | Dynamic worker scaling based on queue depth |

Embedding behaviour is controlled by these environment variables (default `true`):

- `EMBED_PIPELINE_WORKERS`
- `EMBED_CAMPAIGN_WORKERS`
- `EMBED_WARMUP_WORKERS`
- `EMBED_LEADFINDER_WORKERS`
- `EMBED_LINKEDIN_WORKERS`

Set any of these to `false` to run that worker group as a standalone process instead.

---

## Environment Variables

Key variables required to run the application:

| Variable | Description |
| --- | --- |
| `DB_URL` | MongoDB connection string |
| `REDIS_PORT` | Port for the main Redis instance |
| `LEADFINDER_REDIS_PORT` | Port for the lead finder Redis instance |
| `JWT_SECRET` | Secret used to sign JWT access tokens |
| `STRIPE_SECRET_KEY` | Stripe secret API key |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook signing secret |
| `OPENAI_API_KEY` | OpenAI API key for AI email features |
| `EENGINE_SECRET` | EmailEngine authentication secret |
| `EENGINE_SETTINGS` | EmailEngine startup settings JSON |
| `UNIPILE_ACCESS_TOKEN` | Unipile API key for LinkedIn integration |
| `UNIPILE_DSN` | Unipile DSN endpoint |
| `CNAME_VALUE` | Expected CNAME value for custom domain verification |
| `CLUSTER_MODE` | Set to `true` to enable Node.js cluster mode |

A full list of required variables covering Stripe plan IDs, Azure credentials, AWS credentials, HubSpot OAuth, Intercom, Slack, Sentry, and Rollbar must be defined in a `.env` file at the project root.

---

## Module Overview

| Module | Path | Description |
| --- | --- | --- |
| Auth | `src/auth/` | Registration, login, logout, password reset, TFA |
| User | `src/user/` | Profile, onboarding, tour progress |
| Account | `src/account/` | Email account management and DNS vitals |
| Campaigns | `src/campaigns/` | Campaign creation, scheduling, AI email generation |
| Warmup | `src/warmup/` | Email warmup campaigns and blocklist management |
| Lists | `src/lists/` | Lead lists, variable columns, Google Sheets sync |
| Lead Finder | `src/leads/` | Lead search, enrichment, and credit management |
| Billing | `src/billing/` | Stripe subscriptions, add-ons, invoices |
| WorkSpaces | `src/workSpaces/` | Workspace settings and team member invitations |
| Integration | `src/integration/` | Zapier, HubSpot, and webhook integrations |
| DNS | `src/dns/` | SPF, DMARC, DKIM, MX record evaluation |
| MultiChannel | `src/multiChannel/` | LinkedIn outreach via Unipile |
| TFA | `src/tfa/` | Two-factor authentication codes |
| Tag | `src/tag/` | Workspace-scoped label tags |
| Mailer | `src/mailer/` | Transactional email sending |
| Token | `src/token/` | JWT and TFA token generation |
| Pipeline | `src/pipeline/` | Deal pipeline and stage automation |
| Inbox Hub | `src/inboxHub/` | Unified email inbox management |

---

## Testing

```bash
pnpm test
```

Tests use Jest with an in-memory MongoDB instance provided by `@shelf/jest-mongodb`.

---

## Git Conventions

This repository uses [Conventional Commits](https://www.conventionalcommits.org/) enforced via commitlint and Husky pre-commit hooks.

```text
feat: add new feature
fix: resolve a bug
chore: maintenance or tooling
docs: documentation changes
```

---

## API Documentation

Swagger UI is available at `http://localhost:3300/api-docs` when the server is running. A Scalar API reference is also available at the `/reference` endpoint.

A Bull Board dashboard for monitoring job queues is available at `http://localhost:3300/bull-board`.
