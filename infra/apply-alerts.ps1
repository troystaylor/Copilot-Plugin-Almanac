<#
.SYNOPSIS
  Applies the description, query and dimensions in infra/alerts/*.json to the five Almanac alert rules.

.DESCRIPTION
  The rules themselves (scope, schedule, severity, action group, mute time) are created once by hand; see
  IMPLEMENTATION-PLAN.md. Each file here is a PATCH body that replaces only what the alert email says and finds:
  the description (what happened, likely cause, what to do), the query, and the dimensions that name the failing
  function or log line in the email. Edit a file, then run this script.

.EXAMPLE
  ./infra/apply-alerts.ps1
#>
param(
  [string]$ResourceGroup = "rg-plugin-almanac",
  [string]$Subscription = (az account show --query id -o tsv)
)

$ErrorActionPreference = "Stop"
$base = "https://management.azure.com/subscriptions/$Subscription/resourceGroups/$ResourceGroup/providers/Microsoft.Insights/scheduledQueryRules"
$rules = @{
  "almanac-subscriptions-errors" = "subscriptions-errors.json"
  "almanac-sync-failed"          = "sync-failed.json"
  "almanac-sync-missed"          = "sync-missed.json"
  "almanac-email-failed"         = "email-failed.json"
  "almanac-weekly-missed"        = "weekly-missed.json"
}

foreach ($name in $rules.Keys) {
  $file = Join-Path $PSScriptRoot "alerts/$($rules[$name])"
  az rest --method patch --url "$base/$name`?api-version=2023-03-15-preview" --body "@$file" -o none
  if ($LASTEXITCODE -ne 0) { throw "Could not update $name" }
  Write-Host "Updated $name"
}
