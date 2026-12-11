# Disciplina — Backend

Node.js/TypeScript API server (Express + Apollo GraphQL + REST).

## Quick start (Docker)

The easiest way to run the full stack:

```sh
docker compose up --build
```

This starts MySQL, MongoDB, the backend (port 4000), a seed/startup script, and the frontend. For manual setup or local development, see [Environment](#environment).

## Architecture

```
src/
  index.ts              Entry point — bootstraps Express, mounts all routes & GraphQL
  config/env.ts         Hand-rolled environment validator (exits on invalid/missing vars)
  db/
    mongo/connection.ts Mongoose connection (DB: human_ressources)
    mongo/schemas/      27 Mongoose schemas (candidates, offers, needs_analysis, séances, émargements, formateurs, documents formateurs…)
    mysql/connection.ts MySQL2 connection pool (DB: disciplina)
    mysql/migrations.ts runMysqlMigrations() — auto-applies missing columns at boot
  external/             10 third-party integrations & cross-cutting infrastructure
    google/             OAuth2 client, GoogleDriveService, GoogleGmailService, MIME builder, types
    crypto/             HmacService, timing-safe compare + domain signers (relance URL, OAuth state)
    logger/             pino logger instance
    insee/              SireneService — INSEE Sirene API client (SIRET/SIREN lookup & search)
    entreprises/        EntreprisesSearchService — Recherche d'entreprises API (dirigeant, geo, état, taille; no key)
    filiz/              FilizAuthClient + FilizService — Filiz ERP OAuth + degree/class APIs
    yousign/            Yousign e-signature client
    docuseal/           DocuSeal e-signature client
    ddg/                DuckDuckGo search
    ollama/             Local AI (see the `ollama` compose service)
    scraper/            Web scraping (puppeteer)
  graphql/
    server.ts           4 separate ApolloServer instances on different paths
    context.ts          JWT extraction from Authorization header
    authGuard.ts        Role-based access guard
    company/            Companies GraphQL (MySQL)
    todo/               Todos GraphQL — merged into the companies server (also holds changePassword)
    needsAnalysis/      Needs-analysis GraphQL (MongoDB) — its own server
    candidate/          Candidates GraphQL (MongoDB)
    offers/             Offers GraphQL + matching logic (MongoDB)
  mcp/                  MCP server (POST /api/mcp) — own auth + rate limiter, 45 read-only tools per domain (kpi, candidates, companies, offers, needsAnalysis, misc, peda), `candidateExposure`/`pedaExposure` (RGPD filters), `auditStore`
  scheduler/            pedaDraftScheduler, immersionEndScheduler, saNotificationScheduler — started from index.ts
  repositories/
    mysql/              18 repositories: UserRepository, CompanyRepository, CompanyBlacklistRepository,
                        MatchLinkRepository, InterviewAccessRepository, FilizRepository…
    mongo/              24 repositories: CandidateRepository, OfferRepository, NeedsAnalysisRepository,
                        SeanceRepository, EmargementRepository, FormateurRepository,
                        FormateurAvailabilityRepository, FormateurDocumentRepository…
  services/             ~30 services: CompaniesService, CompaniesBlacklistService, UserService,
                        CandidateService, OfferService, NeedsAnalysisService, KpiService, PdfService,
                        pagination (cursor pagination helpers)
    mappers/            Snake-case ↔ camelCase mappers for user, company, candidate (MySQL side only)
  rest/                 24 feature modules + middleware/ + shared/
    auth/               Login, register, Google OAuth
    email/              Gmail email sending + drafts (via external/google)
    relance/            Candidate follow-up emails with HMAC-signed tracking links
    candidates/         Quick-create candidate endpoint + CV upload to Drive
    classmarker/        ClassMarker test links and webhooks (legacy, kept during the transition)
    questionnaire/      Internal tests replacing ClassMarker (#968): staff CRUD/results + public `/api/q/:token`
    sourcing/           SIREN/SIRET/multicriteria prospecting search via INSEE, blacklist-aware
    yousign/            Yousign signature webhook + SSE stream for needs-analysis signing
    docuseal/           DocuSeal signature webhook
    kpi/ rh-kpi/        Commercial and RH KPI dashboards — manual entry + Excel import
    external/           Guest magic-link flows for candidates / companies (cookie `disc_at`, no code, unlimited duration until explicit close; ref 1 CV import, ref 2 matching, ref 3 interview slots)
    booking/ calendar/  Interview slots and calendar
    matching/           Candidate ↔ offer matching endpoints
    needsAnalysis/      Needs-analysis REST endpoints
    notifications/      SSE notification stream
    peda/               Péda: drafts, alternants, sessions, SA (séquences), ruptures, config du stockage des documents formateurs (see scheduler/)
    emargement/         Péda: feuilles d'émargement — staff séances + assiduité + exports (§8) + lien formateur / QR alternant publics
    formateurs/         Péda: annuaire des formateurs — fiches, statistiques d'heures, journal des saisies et notes, gestion du compte de connexion et déclaration d'indisponibilités pour leur compte
    formateur/          Espace formateur (`FORMATEUR` only): `GET /me` (prochaine séance et compteurs), `GET /calendar` (séances + indisponibilités), `GET|POST|DELETE /availability`, `GET|POST /documents` + `GET /documents/:id/download` + `DELETE /documents/:id` (dépôt Drive du compte Peda, téléchargement proxifié, quotas) — tout est résolu par la session
    mailTemplates/      Mail templates CRUD
    sectorSettings/     Sector reference settings
    filiz/              Filiz ERP endpoints
    middleware/         Auth (JWT), error handler, rate limiters, role guard, webhook signature
    shared/             Cross-module REST helpers
  types/                Domain types: user, company, candidate, offer, needs-analysis, db-rows
  utils/                Misc helpers
```

## GraphQL endpoints

| Path | Server | Domain | Database |
|------|--------|--------|----------|
| `/api/graphql/companies` | `CompanyAPI` | Companies + Users + Todos | MySQL |
| `/api/graphql/candidates` | `CandidateAPI` | Candidates | MongoDB |
| `/api/graphql/offers` | `OfferAPI` | Offers + candidate matching | MongoDB |
| `/api/graphql/needs-analysis` | `NeedsAnalysisAPI` | Needs analysis ("Analyse de Besoin") | MongoDB |

All use the same JWT context (`back/src/graphql/context.ts`). Mounted in `index.ts:142-152`.

The `/api/graphql/companies` server merges `graphql/company/` (companies, users,
`blacklistCompany`), `graphql/todo/` (todos, plus the `changePassword` user mutation) and the
shared `User` typeDefs into one Apollo instance (`graphql/server.ts`).

Needs-analysis is **its own server** on `/api/graphql/needs-analysis` (`needsAnalysis(id)`,
`needsAnalysesByCompany(companyID)`, `createNeedsAnalysis`, `updateNeedsAnalysis`,
`deleteNeedsAnalysis`) and reads MongoDB — it was migrated out of MySQL and is no longer merged
into the companies server.

## REST endpoints

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| POST | `/api/auth/login` | None | Login → JWT + user |
| POST | `/api/auth/register` | JWT (ADMIN) | Register new user |
| POST | `/api/auth/google/uri` | JWT | Generate Google OAuth URI (admin can pass `userId` for another user) |
| POST | `/api/auth/google/token` | None | Exchange OAuth code for Google tokens |
| GET | `/api/logout` | Session | Destroy session |
| POST | `/api/email/send` | JWT | Send email (rate-limited: 20/15min) |
| POST | `/api/email/draft` | JWT | Create a Gmail draft (supports an optional attachment) |
| POST | `/api/relance/send` | JWT | Send relance emails (rate-limited: 5/hour) |
| GET | `/api/relance/response` | None | Handle relance OUI/NON click-through |
| GET | `/api/classmarker/links` | JWT (RH / ADMIN) | Get ClassMarker test links |
| POST | `/api/webhooks/classmarker` | None | ClassMarker webhook (saves test result) |
| GET | `/api/webhooks/classmarker/stream` | None | SSE stream for live ClassMarker results |
| GET | `/api/webhooks/classmarker/result/:candidateId` | None | Fetch stored ClassMarker result |
| GET | `/api/questionnaires` · `/api/questionnaires/active` | JWT (RH / RESPONSABLE / ADMIN) | List questionnaires (all / active only) |
| POST | `/api/questionnaires` | JWT (RH / RESPONSABLE / ADMIN) | Create or import a questionnaire (JSON, 500 KB max — format in `Classmarker/README.md` §8bis) |
| GET · PUT · DELETE | `/api/questionnaires/:id` | JWT (RH / RESPONSABLE / ADMIN) | Read / update (refused once locked) / delete |
| POST | `/api/questionnaires/:id/duplicate` · `/:id/status` | JWT (RH / RESPONSABLE / ADMIN) | Duplicate as next version · set `draft` / `active` / `archived` |
| GET | `/api/questionnaires/:id/export` | JWT (RH / RESPONSABLE / ADMIN) | Export in the import JSON format |
| POST | `/api/questionnaires/:id/invitations` | JWT (RH / RESPONSABLE / ADMIN) | Create a single-use candidate link (`candidate_id`, `validity_minutes`) |
| POST | `/api/questionnaires/:id/test-run` | JWT (RH / RESPONSABLE / ADMIN) | Test-run link: nothing written on any candidate, questionnaire not locked |
| GET | `/api/questionnaires/attempts` | JWT (RH / RESPONSABLE / ADMIN) | Attempts list (filters, `includeTestRuns=true`, pagination) |
| GET | `/api/questionnaires/attempts/candidate/:candidateId` | JWT (AD / GESTION / RH / PEDA / COMMERCIAL) | Attempts of a candidate (fiche follow-up) |
| GET | `/api/questionnaires/attempts/:attemptId` | JWT (RH / RESPONSABLE / ADMIN) | Attempt detail: answers, correct answers, time per question |
| GET | `/api/questionnaires/attempts/:attemptId/pdf` | JWT (RH / RESPONSABLE / ADMIN) | Download the result PDF, generated on the fly (no Google account needed; test runs included) |
| POST | `/api/questionnaires/attempts/:attemptId/resend-pdf` · `/cancel` | JWT (RH / RESPONSABLE / ADMIN) | Upload the PDF to the candidate's Drive · cancel an open attempt |
| GET | `/api/q/:token` | Link token | Candidate page state (never the correct answers) — rate-limited 300/min/IP |
| POST | `/api/q/:token/start` · `/answer` · `/visibility` | Link token + device cookie | Start (server timer, device lock) · answer the current question only · report a tab switch |
| POST | `/api/webhooks/yousign` | None | Yousign webhook — needs-analysis signature completed |
| GET | `/api/webhooks/yousign/stream` | None | SSE stream of signature status for a commercial (`?userID=`) |
| POST | `/api/candidates/quick-create` | JWT (RH / ADMIN) | Quick-create a candidate (dedup by name) |
| POST | `/api/candidates/:id/cv` | JWT (RH / ADMIN) | Upload a candidate's CV (PDF) to their Google Drive folder |
| POST | `/api/sourcing/search` | JWT | Find additional prospect contacts by name/address |
| GET | `/api/sourcing/:siren` | JWT | Search establishments by SIREN; blacklist-aware (short-circuits if the whole SIREN is banned) |
| GET | `/api/sourcing/:siret` | JWT | Validate a SIRET against INSEE; flags whether it's already in the portfolio |
| POST | `/api/sourcing/multicriteria` | JWT | Multi-criteria search (commune / NAF / SIREN via Sirene; + denomination, geo, dirigeant, état, taille via Recherche d'entreprises), excludes companies already in the portfolio |
| GET | `/api/kpi/years` | JWT (ADMIN / RESPONSABLE) | List years with KPI data |
| GET | `/api/kpi/summary` | JWT (ADMIN / RESPONSABLE) | Annual KPI summary per commercial (`?year=&site=`) |
| GET | `/api/kpi/monthly` | JWT (ADMIN / RESPONSABLE) | Monthly KPI breakdown (`?year=&site=`) |
| GET | `/api/kpi/weekly` | JWT (ADMIN / RESPONSABLE) | Weekly KPI breakdown (`?year=&site=`) |
| POST | `/api/kpi` | JWT (ADMIN / RESPONSABLE) | Manually upsert one KPI row |
| POST | `/api/kpi/import` | JWT (ADMIN / RESPONSABLE) | Import KPI data from an uploaded Excel file (`multipart/form-data`, field `file`) |
| GET · POST | `/api/emargement/seances` | JWT (AD / GESTION / PEDA) | List (filters `from` / `to` / `sessionId` / `validation` = `in_progress` \| `to_validate` \| `anomaly` \| `validated` / `missing=1` = sheets with statuses missing on a closed half) / create a séance → `{ seance, inviteSent }` (`inviteSent: false` when no Google mailbox could send the invite) |
| GET · PUT · DELETE | `/api/emargement/seances/:id` | JWT (AD / GESTION / PEDA) | Read a séance with attendance (each alternant carries its `presence`: archived / rupture, with effect date), `attendanceProgress` (recorded vs missing per half), per-half signatures and its append-only `history` (status changes, signatures, validations) / update / delete — the update is refused once a half-day is validated (409), the delete always succeeds and purges the sheet with its journal |
| POST | `/api/emargement/seances/:id/resend` | JWT (AD / GESTION / PEDA) | Re-send the formateur invite (`{rotate: true}` also invalidates the previous link) and extend the link validity (end of J+7) → `{ links, inviteSent }` |
| POST | `/api/emargement/seances/:id/validate` | JWT (AD / GESTION / PEDA) | Peda override: validate a sheet the formateur will not sign (`{note}` mandatory, stored with validator id + date) — missing halves are recorded as `source: 'peda'`, no drawn signature |
| GET | `/api/emargement/seances/:id/pdf` | JWT (AD / GESTION / PEDA) | Séance sheet as PDF (`?theme=disciplina` \| `region` \| `fse`): header, attendance table with learner signatures, per-half formateur/Peda validation blocks; generated on demand, never stored |
| GET | `/api/emargement/exports/attendance` | JWT (AD / GESTION / PEDA) | Attendance + hours export, filters `seanceId` / `sessionId` / `from` / `to` / `includeArchived` (historical: keeps learners who left before the séance), `?format=csv` (UTF-8 BOM, `;`) \| `xlsx` (sheets `Présences` + `Synthèse`) — one row per alternant × half-day, planned/attended hours, `Situation` column (active / rupture still in training / left with effect date) |
| GET | `/api/emargement/exports/history` | JWT (AD / GESTION / PEDA) | Append-only audit journal as CSV (same filters, 5 000-row cap): timestamp, action, before → after status, actor, source, reason |
| GET | `/api/emargement/attestations/:alternantId` | JWT (AD / GESTION / PEDA) | Attestation d'assiduité PDF for one learner (`from` / `to` / `theme`): planned vs attended hours, rate, per-séance detail, signature block |
| GET | `/api/emargement/sessions/:sessionId/attendance.pdf` | JWT (AD / GESTION / PEDA) | Group attendance summary PDF for a session (`from` / `to` / `theme`): group totals + one line per alternant (archive / rupture mention under the name) |
| GET | `/api/emargement/assiduite` | JWT (AD / GESTION / PEDA) | Attendance dashboard: totals + rows per alternant / session / site (`from` / `to` / `sessionId` / `site`), rate = attended ÷ planned, `missingHalves` = closed halves without a status |
| GET | `/api/emargement/assiduite/:alternantId` | JWT (AD / GESTION / PEDA) | One learner's attendance (`from` / `to`): totals, `presence` (archive / rupture with effect date) and per-séance detail |
| GET · POST | `/api/formateurs` | JWT (AD / GESTION / PEDA) | Trainer directory: list with per-fiche counters (séances, planned teaching hours, sessions) / create a fiche (`name` + `email` required, `phone` + `comment` optional) |
| GET · PUT | `/api/formateurs/:id` | JWT (AD / GESTION / PEDA) | One fiche: contacts, summary, séance history (with per-séance hours and validation state) and append-only change/note journal / update — only changed fields are journalled, duplicate e-mail → 409 `email` |
| POST | `/api/formateurs/:id/notes` | JWT (AD / GESTION / PEDA) | Append a free-text Peda note to the fiche journal (`{note}`, never editable) |
| DELETE | `/api/formateurs/:id` | JWT (AD / GESTION / PEDA) | Delete the fiche: its `FORMATEUR` account is soft-deleted (sessions revoked), séances are unlinked (`formateur_id → null`, e-mail fallback resumes) and the journal is kept; 204 |
| POST · PUT · DELETE | `/api/formateurs/:id/account` | JWT (AD / GESTION / PEDA) | Login account of the fiche (`users` row, role `FORMATEUR`, permission `EMPLOYEE`): create (`{password}`, min 12 chars + lower + upper + digit) / reset the password (revokes every refresh token of the account) / revoke access (soft delete, the fiche stays) |
| GET | `/api/formateur/me` | JWT (`FORMATEUR` only) | Formateur home: fiche resolved from the session (`req.user.id`, never a client-supplied id), next séance (today included, tenant timezone) and upcoming/past séance counters. A `FORMATEUR` token is refused (403) on every staff route — `authenticate()` only lists staff roles, `authenticateAny()` opens `/api/auth/me` and `/api/auth/logout` to both families — and rejected outright by the four GraphQL servers (`jwtContext`) and by MCP (`mcpAuth`, OAuth consent), where a permission-only guard would otherwise grant `EMPLOYEE`-level access |
| GET | `/api/emargement/formateur/:token` | Link token | Formateur sheet: alternants, statuses, QR link, per-half validation state — rate-limited |
| PUT | `/api/emargement/formateur/:token/attendance` | Link token | Set one alternant status for a half-day (manual entry, allowed outside the signing window) — refused with 409 `signed` once that half-day is validated |
| POST | `/api/emargement/formateur/:token/attendance/sign` | Link token | Learner handwritten signature drawn on the formateur's device (PNG data-URL) → `signatureMode: 'handwritten'`; allowed while that half-day is editable |
| POST | `/api/emargement/formateur/:token/sign` | Link token | Sign one half-day (`{half, confirmed, signature}`, drawn signature as PNG data-URL, 3 MB body cap) — only after that half-day's window closes; 409 `window` before, 409 `signed` if already signed |
| GET · POST | `/api/emargement/sign/:token` | QR token | Alternant page state (session + date) · sign in for the current half-day with a drawn signature (PNG data-URL, required) — rate-limited |

## Commands

```sh
npm run dev       # ts-node-dev --respawn --transpile-only src/index.ts
npm run build     # tsc (outputs to dist/)
npm start         # node dist/index.js
npm test          # vitest run
npm run test:watch  # vitest (watch mode)
npm run lint      # oxlint
npm run lint:fix  # oxlint --fix
npm run format    # prettier --write src/
npm run format:check  # prettier --check src/
```

## Testing

Component tests boot the Express app against real Dockerised databases. See [`HOWTOTEST.md`](./HOWTOTEST.md) for conventions and patterns.

```sh
# Start databases (Docker required)
docker compose up -d sql-db nosql-db

# Run all tests
npm test

# Run specific test file
npx vitest run src/graphql/candidate/__tests__/query.test.ts

# Watch mode
npm run test:watch
```

The test environment is configured in `.env.back.example` — MySQL on `localhost:5001`, MongoDB on `localhost:27017`, test database `human_ressources_test`.

To reproduce exactly what CI does (ephemeral databases, no persistent volumes), run from the project root:

```sh
docker compose -f docker-compose.test.yml up --build --force-recreate --abort-on-container-exit
```

CI runs automatically on every push and pull request (`.github/workflows/ci.yml`). Failing tests appear as inline annotations on the PR diff.

## Pre-commit hooks

This project uses [pre-commit](https://pre-commit.com) to run Prettier and lightweight checks on staged files before each commit.

```sh
# one-time setup
python3 -m pip install pre-commit
python3 -m pre_commit install

# run on all files (optional — hooks auto-run on git commit)
python3 -m pre_commit run --all-files
```

Active hooks:

| Hook | Files | Purpose |
|------|-------|---------|
| Prettier | `back/src/*.ts` | Format TypeScript |
| trailing-whitespace | All | Trim trailing whitespace |
| end-of-file-fixer | All | Files end with newline |
| check-yaml | `.yaml` / `.yml` | Valid YAML |
| check-json | `.json` | Valid JSON |

## Environment

Two `.env` files are loaded at startup:

**Root `.env`** (DB credentials):

```
MYSQL_ROOT_PASSWORD=
MONGO_ROOT_USERNAME=
MONGO_ROOT_PASSWORD=
```

**`back/.env`** (app config):

```
API_PORT=4000
SESSION_SECRET=
JWT_SECRET=
OAUTH_ENCRYPTION_KEY=   # 64-char hex — generate with: openssl rand -hex 32
MYSQL_USER=root
MYSQL_DATABASE=disciplina
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=http://localhost:5173/auth/google
# Second GCP OAuth client (tenant Annemasse). Empty = fallback to the client above.
GOOGLE_ANNEMASSE_CLIENT_ID=
GOOGLE_ANNEMASSE_CLIENT_SECRET=
GOOGLE_ANNEMASSE_REDIRECT_URI=
APP_BASE_URL=http://localhost:4000
RELANCE_HMAC_SECRET=change-this-relance-secret
GOOGLE_STATE_SECRET=change-this-google-state-secret

# INSEE Sirene API (optional — SIRET/SIREN lookup in external/insee/)
INSEE_API_KEY=

# Filiz ERP integration (external/filiz/) — required, CI uses fallback values
FILIZ_CLIENT_ID=
FILIZ_CLIENT_SECRET=
FILIZ_AUDIENCE=
FILIZ_BASE_URI=https://api.dev.partners.filiz.io
FILIZ_AUTH_URI=

# Yousign e-signature for needs-analysis (rest/yousign/) — sandbox defaults provided
YOUSIGN_API_KEY=
YOUSIGN_BASE_URL=https://api-sandbox.yousign.app/v3
```

> Note: `SMTP_*` env vars are recognized but unused today. Email sending goes through Gmail OAuth (`external/google/gmail.service.ts`), not SMTP/Brevo/nodemailer.

All vars are validated by `back/src/config/env.ts` (hand-rolled validator) — the server exits immediately if anything is missing or invalid.

### Insecure default warnings

In dev, `JWT_SECRET` and `SESSION_SECRET` warn if set to known insecure values. In production, the server exits.

## Databases

### MySQL (`disciplina`)
- Main tables (non-exhaustive — see `database/mysql/mysql-init.sql`): `users`, `companies`, `companies_blacklist`, `company_history`, `contact_logs`,
  `relance_history`, `commercial_kpi`, `rh_kpi`, `sector_settings`, `booking_settings`,
  `interview_access`, `match_link`, `todos`, `peda_config`, `peda_draft_history`, `app_settings`,
  `filiz`, `needs_analysis`, `mcp_oauth_clients`, `mcp_oauth_refresh_tokens`, `mcp_audit_log`
- ⚠️ `needs_analysis` is **dead**: the entity moved to MongoDB and no code reads this table
  anymore, but `mysql-init.sql` still creates it. See `docs/AUDIT.md` §6.3.
- Init: `database/mysql/mysql-init.sql`
- Connection pool via `mysql2/promise` (10 connections)
- `db/mysql/migrations.ts` (`runMysqlMigrations()`) runs at boot after connecting and adds any
  columns from a hardcoded list that are missing on the live database — see
  [`CONVENTION.md`](./CONVENTION.md#schema-migrations)

### MongoDB (`human_ressources`)
- 27 collections: `candidates`, `candidate_history`, `candidate_avatars`, `offers`, `offer_history`,
  `needs_analysis`, `notifications`, `mail_templates`, `mail_signatures`, `commercial_signatures`,
  `ab_drive_config`, `drive_folder_config`, `questionnaires`, `questionnaire_attempts`, `kpis`,
  `alternants`, `alternant_sequences`, `ruptures`, `sessions`, `filiz_degrees`, `filiz_classes`,
  `seances`, `emargements`, `emargement_history`, `formateurs`, `formateur_history`,
  `formateur_availability`
  (28 avec `jobs`, morte : voir ci-dessous)
- ⚠️ `jobs` is **dead**: replaced by `offers` + `offers.matching`, no code reads it, yet
  `mongo-init.js:28` still creates it. See `docs/AUDIT.md` §6.3.
- Schema reference: [`database/mongodb/mongo-schema.md`](../database/mongodb/mongo-schema.md)
- Init: `database/mongodb/mongo-init.js` (`$jsonSchema` validation)
- Mongoose with `maxPoolSize: 10`, `serverSelectionTimeoutMS: 5000`

## Auth flow

1. **Register**: `POST /api/auth/register` → bcrypt hash → insert user
2. **Login**: `POST /api/auth/login` → verify password → return JWT (24h expiry)
3. **REST auth**: `Authorization: Bearer <token>` → `authenticate()` middleware attaches `req.user`
4. **GraphQL auth**: Same header → `context.ts` verifies JWT → attaches `user` to Apollo context
5. **Google OAuth**: `POST /api/auth/google/uri` → HMAC-signed state → popup auth → `POST /api/auth/google/token` → tokens stored in MySQL `users` table

## Key dependencies

- `@apollo/server` ^4 — GraphQL
- `express` ^4.18 — HTTP framework
- `mysql2` ^3.9 — MySQL driver
- `mongoose` ^9.5 — MongoDB ODM
- `jsonwebtoken` ^9.0 — JWT auth
- `bcrypt` ^6.0 — Password hashing
- `googleapis` ^171 — Google APIs (Drive, Calendar, Gmail)
- `pdfkit` ^0.18 — PDF generation (candidate PDFs)
- `pdf-lib` ^1.17 — PDF generation/manipulation (needs-analysis PDFs)
- `multer` ^2.1 — multipart file upload (KPI Excel import)
- `xlsx` ^0.18 — Excel parsing (KPI Excel import)
- `pino` ^10.3 — Logging
- `express-rate-limit` ^8.5 — Rate limiting
- `express-session` ^1.19 — Session middleware
- `oxlint` ^0.64 — Linter (Rust-based)
- `vitest` ^2.0 — Test runner
