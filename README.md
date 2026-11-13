# Agent Pack: Clothing E-commerce Backend

A set of instruction files to give your AI coding agent so it builds the backend phase by phase, following your decisions and rules.

## What Is Inside

| File | Purpose |
|---|---|
| `AGENTS.md` | Main rules the agent must follow (hard rules, workflow, definition of done) |
| `PROGRESS.md` | Live tracker the agent updates after every step |
| `docs/01-overview-and-decisions.md` | What we are building and the approved decisions |
| `docs/02-tech-stack.md` | Approved technologies, what each is, why, and when it arrives |
| `docs/03-architecture-and-conventions.md` | Layers, folder structure, response format, naming |
| `docs/04-database.md` | Collections, data rules, indexes, seed data |
| `docs/05-backend-phases.md` | Phase B-0 to B-9, every step in order |
| `docs/06-flows.md` | End-to-end flows (auth, upload, order and payment, returns, try-on) |
| `docs/07-security-and-quality.md` | Security checklist, testing standards, review questions |

## How To Set It Up

1. Create your backend repo and copy this whole folder's contents into the repo root (`AGENTS.md`, `PROGRESS.md`, and the `docs` folder).
2. Make the rules file visible to your agent under the name your tool expects:
   - Claude Code: copy `AGENTS.md` to `CLAUDE.md` (or keep `AGENTS.md` and reference it from `CLAUDE.md`)
   - Cursor: put the rules in `.cursor/rules` or keep `AGENTS.md` at the root
   - Gemini CLI: copy to `GEMINI.md`
   - Others: most tools read `AGENTS.md` directly
3. Complete Phase B-0 yourself (accounts and keys). Never paste real keys into these files.

## Available Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/health` | Confirms that the HTTP application is responsive. |
| `POST` | `/api/v1/auth/register` | Creates a customer account. |
| `POST` | `/api/v1/auth/login` | Validates credentials and returns an access token. |

## Maintenance & Utility Scripts (PowerShell & Cross-Platform Notes)

In Windows PowerShell, npm argument forwarding syntax (`npm run <script> -- --flag`) can be stripped or swallowed by the shell parser, running the script in default dry-run mode. To ensure execution flags reach scripts reliably across all environments, use either the dedicated npm scripts or direct `node` invocation:

| Operation | Default Mode / Safe Command | Dedicated Execution Script (Recommended) | Direct Node Command |
|---|---|---|---|
| Schema index migrations | `npm run migrate:indexes` (Dry Run) | `npm run migrate:indexes:apply` | `node scripts/migrate-indexes.js --apply` |
| Database index audit | `npm run audit:indexes` (Read-Only) | `npm run audit:indexes` | `node scripts/audit-indexes.js` |
| Variant colorKey backfill | `npm run backfill:color-key` (Dry Run) | `npm run backfill:color-key:confirm` | `node scripts/backfill-color-key.js --confirm` |
| Effective price backfill | `npm run backfill:effective-price` (Dry Run) | `npm run backfill:effective-price:confirm` | `node scripts/backfill-effective-price.js --confirm` |
| Initial category seed | `npm run seed:categories` (Dry Run) | `npm run seed:categories:confirm` | `node scripts/seed-categories.js --confirm` |
| Admin user seed | `npm run seed:admin` (Dry Run) | `npm run seed:admin:confirm` | `node scripts/seed-admin.js --confirm` |
| Product catalog seed | `npm run seed:products` (Dry Run) | `npm run seed:products:confirm` | `node scripts/seed-products.js --confirm` |
| Product seed cleanup | `npm run seed:products:clean` (Dry Run) | `npm run seed:products:clean:confirm` | `node scripts/seed-products.js --clean --confirm` |
| Index explain benchmark | `npm run perf:explain` (Read-Only) | `npm run perf:explain` | `node scripts/perf-explain.js` |

## MongoDB Atlas Integration Tests (Chunk C2.8)

Integration tests execute against a real MongoDB Atlas replica set to verify real transaction rollbacks, optimistic concurrency control, race conditions, index performance, and Hindi text search.

### Atlas User Setup (Required Once)
To protect your development data, create a dedicated, strictly restricted database user in your MongoDB Atlas cluster:
1. Navigate to **Database Access** in MongoDB Atlas.
2. Click **Add New Database User**.
3. Authentication Method: **Password**. Username: `giri_it_tester` (or any name differing from your dev user).
4. Database User Privileges: Select **Built-in Role** -> `readWrite` scoped strictly to database `giri_it_test` (and optionally `dbAdmin` on `giri_it_test`). Do NOT grant cluster-wide or admin roles.
5. Save the user and note the password.

### Environment Configuration (.env)
Add these variables to your `.env` file (do NOT commit real credentials):
```bash
# Target database name (must start with giri_it_ and end with _test)
MONGODB_INTEGRATION_DB=giri_it_test

# Connection string for the restricted integration test user
MONGODB_INTEGRATION_URI=mongodb+srv://giri_it_tester:<PASSWORD>@<YOUR_CLUSTER_HOST>/giri_it_test?retryWrites=true&w=majority
```

### Pre-Run Prerequisites
- **Ensure the local development server is IDLE**: Stop `npm run dev` before running integration tests to avoid hitting Atlas Free Tier (M0) connection or operation throttles.
- **Fail-Closed Guard**: The test runner asserts that `MONGODB_INTEGRATION_DB` differs from `MONGODB_URI` and verifies with `connectionStatus` that the user has no privileges outside `giri_it_test`.

### Running Integration Tests
```bash
# Standard integration suite run (18 comprehensive test cases, single connection, mocked S3 & email)
npm run test:integration

# Stress mode (repeats high-concurrency race condition tests 5 times)
npm run test:integration -- --stress
```

> [!IMPORTANT]
> **Phase Confirmation Rule**: All unit tests (`npm test`) AND integration tests (`npm run test:integration`) must pass cleanly before any phase or major chunk can be marked complete and confirmed.



## First Prompt To Give The Agent

Copy this as your first message:

```
Read AGENTS.md first, then PROGRESS.md, then the docs folder.
We are on Phase B-0 (accounts and pre-setup). Prepare the .env.example
and the repo setup checklist from docs/05-backend-phases.md.
Follow the workflow in AGENTS.md: plan briefly, do one step, test,
report, update PROGRESS.md. Ask me before adding any dependency
or changing a decision.
```

## Prompt For Every Next Step

```
Continue from PROGRESS.md. Do the next unchecked step of the current phase only.
Follow AGENTS.md. Report files changed, how you tested it, and what I need to do.
```

## Prompt When Starting A New Phase

```
Phase B-X is confirmed done. Read the Phase B-(X+1) section in
docs/05-backend-phases.md and the related flows and database docs.
Give me a short plan for the phase, list anything you need from me
(keys, decisions), then start with its first step.
```

## Tips

- Keep sessions focused: one phase at a time, one step at a time.
- Start a fresh agent session between phases; the agent re-reads `AGENTS.md` and `PROGRESS.md` and continues without losing context.
- Review the agent's work at the end of each phase against its **Done When** line before confirming.
- If the agent wants to deviate from a rule, make it explain why and decide yourself.
- When you change a decision, update `docs/01`, the relevant doc, and the Decisions Log in `PROGRESS.md`.

## Next Packs (Can Be Added Later)

- Customer frontend pack (pages, components, state, API usage)
- Admin panel pack
- UI generation prompts for Figma and Stitch
