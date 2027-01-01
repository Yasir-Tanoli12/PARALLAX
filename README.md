# PARALLAX | CS-301L

AI-assisted individual examination implementation of the supplied Shadow Studio. All performances, measurements and training examples are fictional.

## Start here

- [Windows runbook](docs/WINDOWS.md): exact commands for Docker deployment, both performances, live API/DB/cache tests, backup/restore, monitoring, GitHub browser workflow, registry release and rollback.
- [Exam tracker](docs/TRACKER-A-EXAM.md): every examination requirement, implementation status and evidence status.
- [Master tracker](docs/TRACKER-B-MASTER.md): development workflow requirements P01–P22.
- [Implementation and critic report](docs/Parallax_Implementation_and_Critic_Report.pdf): geometry, planner, visibility model, evidence and limitations.
- [Agile board](docs/AGILE-BOARD.md), [work record](docs/WORK-RECORD.md), [release record](docs/RELEASE-RECORD.md).

Use Node 22.12+ (22 series) or 24. The Docker image pins Node 22. From PowerShell, install, build and test:

    npm.cmd ci
    npm.cmd run check
    npm.cmd run build
    npm.cmd test
    npm.cmd run compare

## Required deployment

    if (-not (Test-Path .env)) { node scripts/setup.cjs }
    $env:IMAGE="parallax:local"
    $env:RELEASE_ID="lab-local"
    docker build -t parallax:local .
    docker compose up --no-build -d --wait --wait-timeout 180
    Invoke-RestMethod http://127.0.0.1:8080/health

Compose provides managed PostgreSQL, Redis, two identical application replicas, NGINX, Prometheus, Grafana and a migration service. Health must identify storage as postgresql. Sign into the Director, Operator and Critic accounts using the locally generated .env passwords. Keep .env private. Follow the runbook for all real evidence.

## Optional developer preview — not real deployment

    npm.cmd start

Open http://127.0.0.1:3000/ using separate profiles. Preview uses a single SQL.js process and local synthetic credentials director-local, operator-local and critic-local. This is ONLY a domain/UI rehearsal. Never count preview checks as PostgreSQL, Redis, replica, monitoring, or release verification.

## Architecture

- src/stage.ts: motion, projection, exact visibility loss, labelled-state minimax, certificate and minimum-edit search.
- src/show.ts: role/phase command state machine and versioned receipts.
- src/store.ts: PostgreSQL transactions, advisory/row locks, immutable journals, Redis versioned cache; explicit SQL.js preview.
- src/main.ts: NestJS HTTP API, roles and Prometheus metrics.
- web/: React/Redux multi-role browser console.
- scripts/: independent verification, training, rehearsals, replay, real integration/DB/load/backup tests.
- ops/, compose.yaml, .github/workflows/: deployment, monitoring, release and rollback.
- evidence/offline and evidence/preview: genuinely collected local evidence; no real deployment evidence claimed.

The Git bundle preserves the supplied baseline plus AI-assisted development history. See the runbook for pushing to a private GitHub repository. Do not disclose credentials or claim unexecuted approvals.
