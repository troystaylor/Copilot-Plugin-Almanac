<#
.SYNOPSIS
  Creates (or removes) a short-lived Entra app registration for running the Graph sync.

.DESCRIPTION
  The registration gets the CopilotPackages.Read.All application permission with admin consent and a one-year
  client secret. Credentials are written to an env file that scripts/sync-graph.mjs reads with --env-file.
  Run with -Remove when you are done: it deletes the registration and the env file.

.EXAMPLE
  ./scripts/sync-app.ps1
  node scripts/sync-graph.mjs --env-file $env:TEMP\almanac-sync.env
  ./scripts/sync-app.ps1 -Remove
#>
param(
  [string]$EnvFile = (Join-Path $env:TEMP "almanac-sync.env"),
  [switch]$Remove
)

$ErrorActionPreference = "Stop"
$displayName = "Copilot Plugin Almanac Sync (temp)"
$graphApp = "00000003-0000-0000-c000-000000000000"
$copilotPackagesReadAll = "72f0655d-6228-4ddc-8e1b-164973b9213b"

if ($Remove) {
  $ids = az ad app list --display-name $displayName --query "[].appId" -o tsv 2>$null
  foreach ($id in $ids) {
    az ad app delete --id $id 2>$null
    Write-Host "Deleted app registration $id"
  }
  Remove-Item $EnvFile -Force -ErrorAction SilentlyContinue
  Write-Host "Removed $EnvFile"
  return
}

$tenant = az account show --query tenantId -o tsv 2>$null
if (-not $tenant) { throw "Run 'az login' first." }

$access = @(@{ resourceAppId = $graphApp; resourceAccess = @(@{ id = $copilotPackagesReadAll; type = "Role" }) })
$accessFile = Join-Path $env:TEMP "almanac-required-access.json"
# -InputObject keeps a one-element array as an array; piping would flatten it into a bare object.
ConvertTo-Json -InputObject $access -Depth 5 | Out-File $accessFile -Encoding ascii

try {
  $appId = az ad app create --display-name $displayName --sign-in-audience AzureADMyOrg --required-resource-accesses "@$accessFile" --query appId -o tsv 2>$null
  if (-not $appId) { throw "Could not create the app registration." }
  az ad sp create --id $appId -o none 2>$null
  $spId = $null
  for ($i = 0; $i -lt 6 -and -not $spId; $i++) {
    Start-Sleep -Seconds 10
    $spId = az ad sp show --id $appId --query id -o tsv 2>$null
  }
  if (-not $spId) { throw "The service principal did not appear." }

  $granted = $false
  for ($i = 0; $i -lt 4 -and -not $granted; $i++) {
    az ad app permission admin-consent --id $appId 2>$null
    Start-Sleep -Seconds 5
    $roles = az rest --method get --url "https://graph.microsoft.com/v1.0/servicePrincipals/$spId/appRoleAssignments" --query "value[].appRoleId" -o tsv 2>$null
    $granted = ($roles -contains $copilotPackagesReadAll)
  }
  if (-not $granted) { throw "Admin consent for CopilotPackages.Read.All was not granted. You need the Global Administrator or Privileged Role Administrator role." }

  $secret = az ad app credential reset --id $appId --append --display-name almanac-sync --years 1 --query password -o tsv 2>$null
  if (-not $secret) { throw "Could not create a client secret." }
}
finally {
  Remove-Item $accessFile -Force -ErrorAction SilentlyContinue
}

"TENANT_ID=$tenant", "CLIENT_ID=$appId", "CLIENT_SECRET=$secret" | Out-File $EnvFile -Encoding ascii
Write-Host "Created app $appId. Credentials written to $EnvFile."
Write-Host "A new secret can take up to a minute to work; the sync retries automatically."
