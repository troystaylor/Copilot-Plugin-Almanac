<#
.SYNOPSIS
  Deploys the weekly-digest signup code in this folder to the Function app that infra/deploy-subscriptions.ps1 creates.

.EXAMPLE
  ./subscriptions/deploy.ps1
#>
param(
  [string]$ResourceGroup = "rg-plugin-almanac",
  [string]$FunctionApp = "func-almanac-subs"
)

$ErrorActionPreference = "Stop"
Push-Location $PSScriptRoot
try {
  npm ci --omit=dev
  if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }

  $zip = Join-Path $env:TEMP "almanac-subs.zip"
  Remove-Item $zip -ErrorAction SilentlyContinue
  # tar writes forward-slash paths, which the Function host needs.
  tar -a -c -f $zip package.json host.json src node_modules
  if ($LASTEXITCODE -ne 0) { throw "Could not build the zip" }

  az functionapp deployment source config-zip -g $ResourceGroup -n $FunctionApp --src $zip -o none
  if ($LASTEXITCODE -ne 0) { throw "Deployment failed" }
  Remove-Item $zip -ErrorAction SilentlyContinue
  Write-Host "Deployed. Endpoints: https://$FunctionApp.azurewebsites.net/api/subscribe, /confirm, /preferences, /unsubscribe"
}
finally { Pop-Location }
