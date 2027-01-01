param([Parameter(Mandatory=$true)][string]$Image,[Parameter(Mandatory=$true)][string]$Revision,[int]$WaitSeconds=120)
$ErrorActionPreference = "Stop"
if (-not (Test-Path .env)) { throw "Run node scripts/setup.cjs first." }
if (-not $env:COMPOSE_PROJECT_NAME) { throw "Set an isolated COMPOSE_PROJECT_NAME." }
$port = if ($env:EDGE_PORT) { $env:EDGE_PORT } else { "8080" }
$base = "http://127.0.0.1:$port"
$record = ".release-$($env:COMPOSE_PROJECT_NAME).json"
$previous = if (Test-Path $record) { Get-Content $record -Raw | ConvertFrom-Json } else { $null }
function Launch([string]$Candidate,[string]$CandidateRevision) {
  $env:IMAGE=$Candidate; $env:RELEASE_ID=$CandidateRevision
  docker image inspect $Candidate *> $null
  if ($LASTEXITCODE -ne 0) { docker pull $Candidate; if ($LASTEXITCODE -ne 0) { throw "Cannot obtain image" } }
  docker compose up -d --no-build --force-recreate migrate
  if ($LASTEXITCODE -ne 0) { throw "Migration launch failed" }
  docker compose up -d --no-build --wait --wait-timeout $WaitSeconds
  if ($LASTEXITCODE -ne 0) { throw "Compose health gate failed" }
  $health = Invoke-RestMethod "$base/health"
  if ($health.release -ne $CandidateRevision -or $health.storage -ne "postgresql") { throw "Release ID / storage mismatch" }
  $env:BASE_URL=$base
  node --env-file=.env scripts/preferred.cjs ("release-" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) 1 0
  if ($LASTEXITCODE -ne 0) { throw "Authenticated rehearsal failed" }
}
try {
  Launch $Image $Revision
  $digest = docker image inspect --format '{{.Id}}' $Image
  @{image=$Image;revision=$Revision;imageId=$digest;outcome="success";timestamp=(Get-Date -Format o)} | ConvertTo-Json | Set-Content $record
  Write-Host "Release successful: $Revision ($digest)"
} catch {
  Write-Warning "Failed candidate: $($_.Exception.Message)"
  if ($previous) { Launch $previous.image $previous.revision; Write-Host "Rollback verified: $($previous.revision)" } else { Write-Warning "No previous release exists." }
  exit 1
}
