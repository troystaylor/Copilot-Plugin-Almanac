<#
.SYNOPSIS
  Creates the Application Insights resource that receives the site's anonymous usage events, and the Azure workbook
  that reports on them. Safe to re-run.

.DESCRIPTION
  The site (src/analytics.ts) posts events straight to this resource's ingestion endpoint. The nightly job
  (scripts/deploy-schedule.ps1) reads them back to write the popularity ranking and email the Monday usage report.
  After running this, copy the connection string's instrumentation key and ingestion endpoint into src/config.ts
  if they changed, then run deploy-schedule.ps1 again so the job gets read access.

.EXAMPLE
  ./infra/deploy-analytics.ps1
#>
param(
  [string]$ResourceGroup = "rg-plugin-almanac",
  [string]$Location = "eastus2",
  [string]$Name = "appi-almanac",
  # Daily ingestion cap in GB, so a flood of fake events can't run up a bill.
  [double]$DailyCapGb = 0.5
)

$ErrorActionPreference = "Stop"
function Invoke-AzCli {
  $out = & az @args 2>$null
  if ($LASTEXITCODE -ne 0) { throw "az $($args -join ' ') failed" }
  $out
}

$workspaceId = Invoke-AzCli monitor log-analytics workspace list -g $ResourceGroup --query "[0].id" -o tsv
if (-not $workspaceId) { throw "No Log Analytics workspace in $ResourceGroup." }

$exists = & az monitor app-insights component show --app $Name -g $ResourceGroup --query id -o tsv 2>$null
if (-not $exists) {
  Write-Host "Creating Application Insights $Name..."
  Invoke-AzCli monitor app-insights component create --app $Name -g $ResourceGroup -l $Location --kind web --application-type web --workspace $workspaceId -o none
}
Invoke-AzCli monitor app-insights component billing update --app $Name -g $ResourceGroup --cap $DailyCapGb --stop false -o none

# The workspace keeps 30 days by default; usage events are kept 90 so the workbook can show a quarter.
$workspaceName = ($workspaceId -split "/")[-1]
Invoke-AzCli monitor log-analytics workspace table update -g $ResourceGroup --workspace-name $workspaceName -n AppEvents --retention-time 90 -o none

$resourceId = Invoke-AzCli monitor app-insights component show --app $Name -g $ResourceGroup --query id -o tsv
$connection = Invoke-AzCli monitor app-insights component show --app $Name -g $ResourceGroup --query connectionString -o tsv
Write-Host "Connection string (the instrumentation key and ingestion endpoint go in src/config.ts):`n  $connection"

# A fixed name makes re-running update the same workbook instead of adding another.
$workbookName = "6f1d3c0e-5b1a-4f6e-9a57-2c0a6b1d7a11"
$template = @{
  '$schema'      = "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#"
  contentVersion = "1.0.0.0"
  resources      = @(@{
      type       = "microsoft.insights/workbooks"
      apiVersion = "2022-04-01"
      name       = $workbookName
      location   = $Location
      kind       = "shared"
      properties = @{
        displayName    = "Copilot Plugin Almanac usage"
        category       = "workbook"
        sourceId       = $resourceId
        serializedData = (Get-Content (Join-Path $PSScriptRoot "almanac-usage.workbook.json") -Raw)
      }
    })
}
$file = Join-Path $env:TEMP "almanac-workbook.json"
try {
  $template | ConvertTo-Json -Depth 20 | Out-File $file -Encoding utf8
  Invoke-AzCli deployment group create -g $ResourceGroup --template-file $file -o none
}
finally { Remove-Item $file -Force -ErrorAction SilentlyContinue }
Write-Host "Workbook ready: Azure portal > $Name > Workbooks > Copilot Plugin Almanac usage."
