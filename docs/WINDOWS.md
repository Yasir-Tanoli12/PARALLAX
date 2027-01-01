# Windows lab runbook — real deployment only

Use normal Windows PowerShell or VS Code's integrated PowerShell. Do not use an administrator account, change execution policy, bypass restrictions, install separate PostgreSQL/Redis, or disclose .env. Docker Engine must respond successfully. The container uses Node 22 regardless of installed Node 26. npm.cmd avoids npm.ps1 execution-policy problems.

## Step 1 — Extract and check

Download 241919.zip to Downloads, then run in Windows PowerShell (replace filename if renamed):

    cd "$HOME\Downloads"
    Expand-Archive -Path .\241919.zip -DestinationPath .\ParallaxExam
    cd .\ParallaxExam\Parallax
    node -v
    npm.cmd -v
    git --version
    docker info
    docker compose version
    Get-PSDrive C

Expected: Docker Server information, not only Client. If Engine is unavailable, resolve through authorized lab support; do not claim a deployment. Open this folder in VS Code; use Terminal > New Terminal > PowerShell, not the command palette.

## Fast path (recommended; initial lab install only)

After extraction, run Step 3 to get the website immediately. Then in the same PowerShell:

    npm.cmd ci
    docker compose cp east:/opt/parallax/dist ./dist
    node --env-file=.env scripts/lab-verify.cjs all

The orchestrator runs actual network/DB/browser tests, both public and preferred rehearsals, healthy/interrupted workloads, real Redis/DB outages, alert recovery, separate restore and isolated rollback. It records each phase in exports/lab-session.json and skips successful phases on rerun. Run an individual phase using core, rehearsals, operations, restore, or rollback instead of all. It never runs preview. Step 4–8 below are manual alternatives and troubleshooting commands; do not execute both paths unnecessarily. Capture Grafana dashboard and real critic print PDF in exports.

## Step 2 — Optional local checks (not deployment)

    npm.cmd ci
    npm.cmd run check
    npm.cmd run build
    npm.cmd test
    npm.cmd run compare
    npm.cmd run train
    npm.cmd run evaluate

Expected: 49+ meaningful domain tests pass, exact certificates verify, type/format checks pass; model is deterministic. These are not real DB or distributed verification.

## Step 3 — Launch required real Compose stack

    if (-not (Test-Path .env)) { node scripts/setup.cjs }
    $env:COMPOSE_PROJECT_NAME="parallax-exam"
    $env:RELEASE_ID="lab-local"
    $env:IMAGE="parallax:local"
    $env:SCORE="orbit"
    $env:EDGE_PORT="8080"
    $env:PROMETHEUS_PORT="9090"
    $env:GRAFANA_PORT="3100"
    docker build -t parallax:local .
    docker compose up --no-build -d --wait --wait-timeout 180
    docker compose ps -a
    Invoke-RestMethod http://127.0.0.1:8080/health

Expected: db/cache/east/west/edge/prometheus/grafana running; migrate exited successfully. Health MUST say storage: postgresql, not preview-sqljs. Do not share .env; use its locally generated passwords to sign in at http://127.0.0.1:8080/ in three independent browser profiles with the same show identifier.

## Step 4 — Real integration, DB concurrency, model agreement, browser and migration

    $env:BASE_URL="http://127.0.0.1:8080"
    New-Item -ItemType Directory -Force exports | Out-Null
    node --env-file=.env scripts/network-verify.cjs
    docker compose exec -T east node scripts/db-check.cjs | Tee-Object exports\db-lock-query-plan.txt
    docker compose exec -T east node scripts/upgrade-check.cjs | Tee-Object exports\migration-upgrade.txt
    npx.cmd playwright install chromium
    node --env-file=.env node_modules/@playwright/test/cli.js test

Expected: postgresql and both east/west, concurrent 201/409, exact replay and historical agreement, bounded lock wait and actual query plan on 100,000 synthetic rows, migration preserving starter rows, 3 browser journeys. If browser download blocked, use an authorized installed desktop Chrome/Edge: set $env:CHROMIUM_PATH to its actual executable, then repeat final line. Example Chrome path:

    $env:CHROMIUM_PATH="C:\Program Files\Google\Chrome\Application\chrome.exe"

## Step 5 — All public and preferred rehearsals; verify/replay

    node --env-file=.env scripts/field.cjs data/premiere.json twins-public
    node scripts/replay.cjs exports/twins-public.json 2 > exports/twins-pending-replay.json
    node scripts/replay.cjs exports/twins-public.json > exports/twins-published-replay.json
    node --env-file=.env scripts/preferred.cjs twins-preferred 1 0
    node scripts/verify.cjs data/orbit.json data/model.json exports/twins-preferred-certificate.json
    node scripts/verify.cjs evidence/offline/matinee-score.json data/model.json evidence/offline/matinee-certificate.json

Expected: Published version 19, v2 Pending with the operator able to resume; repeated queue key returns original accepted version. In browser inspect journal versions 1, 2, 5, 19 and print critic report.

Ferryman in a separate Compose project, distinct PostgreSQL volume and ports:

    $env:COMPOSE_PROJECT_NAME="parallax-tide"
    $env:SCORE="tide"
    $env:EDGE_PORT="8082"
    $env:PROMETHEUS_PORT="9092"
    $env:GRAFANA_PORT="3102"
    $env:BASE_URL="http://127.0.0.1:8082"
    docker compose up --no-build -d --wait --wait-timeout 180
    node --env-file=.env scripts/field.cjs data/encore.json ferryman-encore
    node --env-file=.env scripts/preferred.cjs ferryman-preferred 1 1
    node scripts/replay.cjs exports/ferryman-encore.json > exports/ferryman-replayed.json
    node scripts/verify.cjs data/tide.json data/model.json exports/ferryman-preferred-certificate.json
    docker compose down
    $env:COMPOSE_PROJECT_NAME="parallax-exam"
    $env:SCORE="orbit"
    $env:EDGE_PORT="8080"
    $env:PROMETHEUS_PORT="9090"
    $env:GRAFANA_PORT="3100"
    $env:BASE_URL="http://127.0.0.1:8080"

Expected: separate environment; first divergence beat 1, reunion beat 2, stall allowance differs. Offline proof and fixed traces are in evidence/offline.

## Step 6 — Cache, telemetry, lost replica and workload

    $env:SEED="301"
    $env:RUN_PREFIX="healthy-"+[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $env:MODE="healthy"
    node --env-file=.env scripts/load.cjs
    $env:RUN_PREFIX="interrupted-"+[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $env:MODE="interrupted"
    node --env-file=.env scripts/load.cjs
    docker compose exec -T cache redis-cli SCAN 0 MATCH "parallax:v2:show:*" COUNT 100
    docker compose stop cache
    node --env-file=.env scripts/network-verify.cjs
    docker compose start cache
    node --env-file=.env scripts/lab-cache-check.cjs
    docker compose stop west
    Start-Sleep -Seconds 25
    (Invoke-RestMethod "http://127.0.0.1:9090/api/v1/alerts") | ConvertTo-Json -Depth 15 | Set-Content exports\lost-replica-alert.json
    docker compose start west
    Start-Sleep -Seconds 10
    (Invoke-RestMethod "http://127.0.0.1:9090/api/v1/alerts") | ConvertTo-Json -Depth 15 | Set-Content exports\recovered-alert.json
    docker compose ps | Tee-Object exports\compose-status.txt
    docker compose logs --no-color east west edge prometheus | Set-Content exports\replica-logs.txt

Expected: same workload seed/mix, 100 warmups and 1,000 operations / 20 clients; 300 decision attempts across 100 shows. Record actual throughput, p50, p95, unexpected failures, conflicts, reconciled keys and outage/recovery timestamps. The failure run stops west mid-run, then resumes after restart. Open Prometheus at http://127.0.0.1:9090/ and Grafana at http://127.0.0.1:3100/ with admin and local generated GRAFANA_PASSWORD. Capture six panels, actual alert firing/recovery, compare cold/warm/after-commit cache reads and one request ID to journal. Essential decisions work with Redis stopped; DB unavailability must not become a nonexistent show. To test DB unavailability in an isolated environment stop db briefly, verify /health 503, then start db and verify recovery. Do not stop the assessed DB while collecting live evidence.

## Step 7 — Restore backup into a separate database (no destructive operations)

    docker compose exec -T db sh -c 'pg_dump -U stage -d stage -Fc -f /tmp/parallax.dump'
    docker compose cp db:/tmp/parallax.dump exports/parallax.dump
    $env:COMPOSE_PROJECT_NAME="parallax-restore"
    $env:EDGE_PORT="8083"
    $env:PROMETHEUS_PORT="9093"
    $env:GRAFANA_PORT="3103"
    $env:BASE_URL="http://127.0.0.1:8083"
    docker compose up -d db
    Start-Sleep -Seconds 10
    docker compose exec -T db pg_isready -U stage
    docker compose cp exports/parallax.dump db:/tmp/parallax.dump
    docker compose exec -T db createdb -U stage stage_restore
    docker compose exec -T db pg_restore -U stage -d stage_restore /tmp/parallax.dump
    $env:DB_NAME="stage_restore"
    docker compose up --no-build -d --wait --wait-timeout 180
    node --env-file=.env scripts/restore-verify.cjs twins-public exports/twins-public.json
    docker compose down
    Remove-Item Env:DB_NAME
    $env:COMPOSE_PROJECT_NAME="parallax-exam"
    $env:EDGE_PORT="8080"
    $env:PROMETHEUS_PORT="9090"
    $env:GRAFANA_PORT="3100"
    $env:BASE_URL="http://127.0.0.1:8080"

Expected: identical journal/publication; replay agrees; v2 pending, previous/current wall and stall allowance recover. Keep raw DB backup private and OUT of submission. The restored volume is retained by down.

## Step 8 — Expiry and isolated rollback

    $env:SESSION_SECONDS="3"
    docker compose up -d --no-build --force-recreate east west
    Start-Sleep -Seconds 10
    node --env-file=.env scripts/expiry.cjs
    Remove-Item Env:SESSION_SECONDS
    docker compose up -d --no-build --force-recreate east west
    $env:COMPOSE_PROJECT_NAME="parallax-rollback"
    $env:EDGE_PORT="8084"
    $env:PROMETHEUS_PORT="9094"
    $env:GRAFANA_PORT="3104"
    docker build -f ops/Dockerfile.failure -t parallax:failure .
    .\ops\release.ps1 -Image parallax:local -Revision rollback-good
    $env:BASE_URL="http://127.0.0.1:8084"
    node --env-file=.env scripts/field.cjs data/premiere.json rollback-baseline
    .\ops\release.ps1 -Image parallax:failure -Revision intentional-failure -WaitSeconds 45
    Invoke-RestMethod http://127.0.0.1:8084/health
    node --env-file=.env scripts/restore-verify.cjs rollback-baseline exports/rollback-baseline.json
    docker compose down

Expected: 200 before expiry, 401 after; isolated candidate deliberately fails; previous image restored and publication retained. The failed-release command intentionally returns nonzero. If lab execution policy blocks .ps1, do not bypass it: use the equivalent manual commands below in the isolated project.

    $env:IMAGE="parallax:local"; $env:RELEASE_ID="rollback-good"
    docker compose up -d --no-build --wait --wait-timeout 120
    node --env-file=.env scripts/field.cjs data/premiere.json manual-rollback-baseline
    $env:IMAGE="parallax:failure"; $env:RELEASE_ID="intentional-failure"
    docker compose up -d --no-build --wait --wait-timeout 45
    $env:IMAGE="parallax:local"; $env:RELEASE_ID="rollback-good"
    docker compose up -d --no-build --wait --wait-timeout 120
    Invoke-RestMethod http://127.0.0.1:8084/health
    node --env-file=.env scripts/restore-verify.cjs manual-rollback-baseline exports/manual-rollback-baseline.json

## Step 9 — GitHub browser workflow (no GitHub CLI)

The archive includes a Git history bundle with original starter baseline and implementation. From the extracted project:

    cd ..
    git clone .\Parallax\parallax-history.bundle .\ParallaxGit
    cd .\ParallaxGit
    git branch -a
    git branch main origin/main
    git branch baseline origin/baseline
    git remote remove origin

(If branches already exist, skip their creation.) In your browser open https://github.com/new; confirm the existing PARALLAX repository at https://github.com/Yasir-Tanoli12/PARALLAX is private and empty; if it contains work, do not overwrite it. In PowerShell:

    git remote add origin "https://github.com/Yasir-Tanoli12/PARALLAX.git"
    git push -u origin main
    git push -u origin baseline
    git push -u origin development

Authenticate through the authorized Git Credential Manager/browser prompt. Never paste tokens in commands/chat. Browser actions:
1. Projects > New project (board). Create S01–S08 from docs/AGILE-BOARD.md with owner, acceptance and dependency. Link S02/S05 to the development PR.
2. Pull requests > New pull request; base main, compare development. Request an actual reviewer; inspect Actions checks and merge only when required gates pass.
3. Settings > Branches / Rulesets: require reviews/checks if plan supports private-repo protection. If unavailable, document it, do not claim configured protection.
4. Settings > Actions > General: allow package publishing if authorized. On main, Actions publishes the same tested/scanned image to GHCR; record its exact digest from Packages and Actions.
5. Settings > Environments: create staging and examination. Add required reviewers if available and deployment branch restriction to main. The workflow now deploys the tested immutable digest to separately scoped, isolated GitHub-hosted staging and examination jobs, each generating independent .env credentials. No self-hosted runner or ENABLE_RELEASE variable is needed. Configure required reviewers on both environments BEFORE merging; if your private repository plan does not permit approval rules, secure a documented real reviewer approval and do not falsely claim platform enforcement. Hosted jobs are temporary; use the local digest deployment below for the live lab defence.
6. Releases > Draft a new release, select reviewed source/tag (e.g. v1.0.0), link actual image digest and required check artifacts. Fill docs/RELEASE-RECORD.md.

Windows manual promotion of registry image after approval, with authorized registry pull access configured (replace placeholders with actual values, never expose tokens):

    $env:COMPOSE_PROJECT_NAME="parallax-staging"
    $env:EDGE_PORT="8081"; $env:PROMETHEUS_PORT="9091"; $env:GRAFANA_PORT="3101"
    .\ops\release.ps1 -Image "ghcr.io/yasir-tanoli12/parallax@sha256:ACTUAL_DIGEST" -Revision "ACTUAL_COMMIT_SHA"
    $env:COMPOSE_PROJECT_NAME="parallax-examination"
    $env:EDGE_PORT="8085"; $env:PROMETHEUS_PORT="9095"; $env:GRAFANA_PORT="3105"
    .\ops\release.ps1 -Image "ghcr.io/yasir-tanoli12/parallax@sha256:ACTUAL_DIGEST" -Revision "ACTUAL_COMMIT_SHA"

Use separately generated credentials for staging and exam (separate working directories/.env), protected settings, and same digest. Do not claim a registry tag/digest or review before it exists.

## Step 10 — Final submission

After collecting actual evidence and both GitHub approvals, use:

    node scripts/submission.cjs ..\241919.zip "ACTUAL_RELEASE_URL" "ghcr.io/yasir-tanoli12/parallax@sha256:ACTUAL_DIGEST"

The command creates the submission in the parent directory, includes the original manifest-listed source and sanitized evidence exports, regenerates the SHA256 manifest, and excludes raw backups. Do not include credentials/screenshots containing them. Replace the reference placeholders with actual values.

Add real evidence exports (JSON, text logs stripped of credentials, screenshots, critic print PDF), update both trackers honestly and docs/RELEASE-RECORD.md, create a single ZIP renamed to your roll number. Exclude node_modules, dist, public, .env, .git, *.sqlite, *.dump, dependency caches, raw DB backups, browser profiles, credentials/tokens. Include source, lockfile, data, tests, Postman, migrations, deployment configuration, critic report, manifest and individual work record. Preview evidence is not deployment proof.
