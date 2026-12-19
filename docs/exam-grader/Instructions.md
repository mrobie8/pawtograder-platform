# Setup and run instructions

This walks through getting our redesigned Scan & Match screen running from a fresh clone, plus how to run the tests.

## Access / hosting

Our work lives inside the full Pawtograder platform (Next.js + Supabase + Edge Functions) so the upstream team can merge it as pull requests. Because of that, we do not have a standalone public deployment of our fork. Pawtograder's upstream staging site (`https://staging.pawtograder.net`) has signups turned off and does not include our fork's changes yet.

If you want to run the screen without external accounts or API keys, the local Docker setup below is self-contained. It brings up Supabase on your machine, seeds a sample class with exams already waiting in Scan & Match, and starts the Next.js app.

## Local setup

### Prerequisites

- Git
- Node.js `v22.x` (matches CI; [nvm](https://github.com/nvm-sh/nvm) is the easiest way to switch versions) and `npm`
- Docker Desktop (or Docker Engine), running, with around 8 GB of free RAM for the Supabase containers and Next.js builds

### Step 1: Clone the repo and install packages

The default branch of this fork is `staging`, matching upstream Pawtograder.

```bash
git clone https://github.com/mrobie8/pawtograder-platform.git
cd pawtograder-platform
npm install
```

You will probably see peer dependency warnings from `amazon-chime-sdk-component-library-react` and deprecation warnings from npm. Those come from upstream dependencies and are safe to ignore.

### Step 2: Start local Supabase

Start Supabase from a fresh database. Using `npx supabase` picks up the pinned CLI (`2.105.0`) from `package.json`, and `-x logflare,vector` skips two log containers that are not needed locally and sometimes fail health checks:

```bash
npx supabase start -x logflare,vector
```

**Note:** If using macOS, macOS may initially block the Supabase program that npm downloads, so this command will get shut down as soon as it starts. Run the command below before retrying the `npx supabase start -x logflare,vector` command:

```bash
xattr -dr com.apple.quarantine node_modules/@supabase
codesign --force --sign - node_modules/@supabase/cli-darwin-arm64/bin/supabase
```

After starting up Supabase, the first startup pulls the Docker images and runs all database migrations, so it takes a few minutes.

Once it finishes, run the audit partition helper so database writes work for today's date:

```bash
docker exec -i supabase_db_pawtograder-platform psql -U postgres -d postgres -c "SELECT public.audit_maintain_partitions();"
```

### Step 3: Create `.env.local`

Print the local Supabase URL and keys:

```bash
npx supabase status -o env
```

Create `.env.local` in the repo root and paste in `ANON_KEY` and `SERVICE_ROLE_KEY` from that output along with these flags:

```env
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=<paste ANON_KEY from supabase status>
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_ANON_KEY=<paste ANON_KEY from supabase status>
SUPABASE_SERVICE_ROLE_KEY=<paste SERVICE_ROLE_KEY from supabase status>

NEXT_PUBLIC_PAWTOGRADER_WEB_URL=http://localhost:3000
ENABLE_SIGNUPS=true

# Needed for local OCR, matching, and submission creation without external API keys
EXAM_VISION_PROVIDER=fake
EDGE_FUNCTION_SECRET=some-secret-value

# Needed only if you run Playwright E2E tests
E2E_ENABLE=true
E2E_MOCK_GITHUB=true
END_TO_END_SECRET=not-a-secret
```

### Step 4: Start the local Edge Functions (second terminal)

In another terminal at the repo root, serve Supabase Edge Functions so OCR, matching, and finalization work locally:

```bash
npx supabase functions serve --env-file .env.local
```

Keep this terminal open while using the app or running E2E tests.

### Step 5: Seed a sample class

Back in your first terminal, seed the local database (this uses the `micro` template by default):

```bash
npm run seed
```

This creates **Micro Test Class** with 30 students, an instructor, and pre-seeded paper exams. Scroll up or search the output for `Login Credentials` to grab the instructor email. Every seeded account uses the same password:

```text
change-it
```

### Step 6: Start the app

```bash
npm run dev
```

### What you should see when setup works

1. Open `http://localhost:3000` in your browser.
2. Sign in with the seeded instructor email from Step 5 and password `change-it`. With `ENABLE_SIGNUPS=true`, you can also sign up with any email containing `instructor` to enter the demo class as an instructor.
3. Open **Micro Test Class**, go to **Manage Assignments**, and click **Midterm Exam 2**.
4. Open **Exam (Scan & OCR)** and switch to **2. Scan & Match**.
5. You should see the Scan & Match page showing two seeded batches (`Failed` and `Needs review`), the `N of M reviewed` counter, category filter buttons (`All`, `Needs Attention`, `Confident`, `Validated`, `Flagged`, `Created`), exam rows with name/ID crops and searchable student pickers, `Confirm all`, and `Create N submission(s)`.
   - You can also open **Midterm Exam 1** to see a completed batch (`Submissions created`) where every row is locked as `Created`.

## Running the tests

See [Testing.md](Testing.md) for the full requirement coverage table and how to read test results.

### Unit tests (fast, no Docker or Supabase needed)

Run all 22 Scan & Match unit test files (274 tests):

```bash
npx jest "scan-match|exam-scan|exam-roster|roster-picker|scan-preview|use-scan-review|issue-1262|issue-1265|issue-1270"
```

### End-to-end tests (Playwright)

Make sure local Supabase (Step 2) and `npx supabase functions serve --env-file .env.local` (Step 4) are running, then install Playwright's Chromium binary once:

```bash
npx playwright install chromium
```

The Next.js dev server compiles routes on first hit, which makes Playwright time out on longer runs. For the full E2E suite, stop `npm run dev`, build once with `NEXT_PUBLIC_PAWTOGRADER_WEB_URL=http://localhost:3001` (Next.js inlines `NEXT_PUBLIC_*` at build time), and run the production server on port 3001:

```bash
# macOS / Linux
export NEXT_PUBLIC_PAWTOGRADER_WEB_URL=http://localhost:3001
npm run build
PORT=3001 npm start
```

In another terminal, run our Scan & Match Playwright suites:

```bash
BASE_URL=http://localhost:3001 npx playwright test --project=chromium tests/e2e/exam-scan-match-redesign.spec.ts tests/e2e/exam-scan-review-data-db.spec.ts
```

Same commands in PowerShell on Windows:

```powershell
$env:NEXT_PUBLIC_PAWTOGRADER_WEB_URL="http://localhost:3001"
npm run build
$env:PORT="3001"; npm start
```

```powershell
$env:BASE_URL="http://localhost:3001"; npx playwright test --project=chromium tests/e2e/exam-scan-match-redesign.spec.ts tests/e2e/exam-scan-review-data-db.spec.ts
```

If you only want to run a single test quickly against `npm run dev` on port 3000 without rebuilding:

```bash
npm run test:e2e:local -- --project=chromium tests/e2e/exam-scan-match-redesign.spec.ts -g "F4"
```

### Lint and build checks

```bash
npm run lint    # ESLint + Prettier check
npm run build   # Full Next.js production build (C1)
```

## Known issues

- Default branch is `staging`, not `main`, because upstream Pawtograder develops on `staging`.
- Docker is needed for the live app and Playwright tests. The Jest unit tests run fine with just Node.js.
- Do not copy `.env.local.staging` for grading. Signups are turned off on `staging.pawtograder.net`, and that server does not run our fork's code. Use local Supabase from Step 3 instead.
- `EXAM_VISION_PROVIDER=fake` has to be set in `.env.local`. Without it, `exam-async-worker` fails closed and batches stay stuck in `Reading pages`.
- If you already ran Supabase on an older commit and hit migration or missing-column errors, wipe the old volume with `npx supabase stop --no-backup && npx supabase start -x logflare,vector`, then re-run the `audit_maintain_partitions()` query.
- If seeding or testing fails with `no partition of relation "audit" found for row`, run the `SELECT public.audit_maintain_partitions();` command from Step 2.
- `npm run build` requests up to 8 GB of heap (`NODE_OPTIONS=--max-old-space-size=8000` in `package.json`). On an 8 GB laptop, closing other apps helps prevent out-of-memory kills.
- Running bare `npm test` runs around 260 upstream platform unit suites. Four unrelated upstream files import E2E helpers that require `SUPABASE_SERVICE_ROLE_KEY`, and two upstream source-scanning tests fail on Windows because of CRLF line endings and path separators. Use the targeted `npx jest "..."` command above to run all 22 Scan & Match suites cleanly on any OS.
- `playwright.config.ts` enables both `chromium` and `webkit`. Pass `--project=chromium` unless you also ran `npx playwright install webkit`.
- If you run unrelated Pawtograder E2E specs that hit GitHub-backed Edge Functions (such as `autograder-create-submission`), those functions also expect dummy `GITHUB_APP_ID=1` and a throwaway `GITHUB_PRIVATE_KEY_STRING` in `.env.local` (see [AGENTS.md](../../AGENTS.md)). Scan & Match and `exam-async-worker` do not need them.
