# Seed the dedicated Preview database (goalradar-preview-kv) with labelled fixture data.
#
# Run it yourself in PowerShell from C:\dev\goalradar:
#   & .\scripts\dev\seed-preview.ps1 -Fixture <path to kv.json>
#
# You paste the Preview REST URL and the read-write token at hidden prompts. They stay
# in this process's memory and are removed afterwards: nothing is echoed, written to a
# file, stored in history or set at User/Machine scope. The hostname for --confirm-host
# is taken from the URL. All guards live in seed-preview-kv.mjs (exact host allowlist,
# https/443 only, marker = preview, key-count limit, TTL on every key, read-back).
param(
  [Parameter(Mandatory = $true)][string]$Fixture
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $Fixture)) { Write-Host "Fixture not found: $Fixture"; exit 2 }

function ConvertFrom-SecureToPlain([Security.SecureString]$s) {
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}

$exit = 1
try {
  $u = Read-Host 'Preview REST URL (hidden)' -AsSecureString
  $t = Read-Host 'Preview read-write token (hidden)' -AsSecureString
  $env:PREVIEW_KV_REST_API_URL = ConvertFrom-SecureToPlain $u
  $env:PREVIEW_KV_REST_API_TOKEN = ConvertFrom-SecureToPlain $t
  $hostName = ([Uri]$env:PREVIEW_KV_REST_API_URL.Trim()).Host
  $env:PREVIEW_KV_REST_API_URL = $env:PREVIEW_KV_REST_API_URL.Trim()
  # The production variable must never be present while seeding.
  Remove-Item Env:KV_REST_API_URL, Env:KV_REST_API_TOKEN -ErrorAction SilentlyContinue
  # 1) Dry run + every target guard against the database, zero writes.
  node scripts/dev/seed-preview-kv.mjs $Fixture --check --confirm-host $hostName
  $exit = $LASTEXITCODE
  if ($exit -ne 0) { Write-Host 'check did not pass — nothing written' }
  else {
    # 2) Explicit confirmation typed by the owner.
    $answer = Read-Host 'Type SEED to write these keys to the Preview database (anything else cancels)'
    if ($answer -ceq 'SEED') {
      node scripts/dev/seed-preview-kv.mjs $Fixture --apply --confirm-host $hostName
      $exit = $LASTEXITCODE
    } else {
      Write-Host 'cancelled — nothing written'
      $exit = 3
    }
  }
} catch {
  Write-Host 'failed: could not read the inputs (details suppressed)'
} finally {
  Remove-Item Env:PREVIEW_KV_REST_API_URL, Env:PREVIEW_KV_REST_API_TOKEN -ErrorAction SilentlyContinue
  Remove-Variable u, t, hostName -ErrorAction SilentlyContinue
  [GC]::Collect()
  Write-Host "credentials cleared from this session; seeder exit code $exit"
}
exit $exit
