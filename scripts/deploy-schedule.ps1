<#
.SYNOPSIS
  Creates or updates the Azure Container Apps job that refreshes the Almanac on a schedule.

.DESCRIPTION
  The job runs scripts/refresh.mjs: it syncs the plugin catalog from Microsoft Graph and commits the result to the
  site's GitHub repo, where a GitHub Actions workflow builds and deploys GitHub Pages. It signs in to Graph as its
  own system-assigned managed identity, so the only secret is the GitHub token:
    - Microsoft Graph: the CopilotPackages.Read.All application role
    - GitHub: a fine-grained token with Contents read and write on the one repo, stored as a job secret
    - the registry: AcrPull
    - Communication Services (only with -DigestTo): the "Communication and Email Service Owner" role, so the job can
      send the daily email of new and updated plugins
    - Log Analytics (when the -AppInsights resource exists): the "Log Analytics Reader" role, so the job can read usage

  Safe to re-run. It rebuilds the image and updates the job in place.

.EXAMPLE
  ./scripts/deploy-schedule.ps1 -Registry acralmanacgkqxhy -GitHubToken $env:ALMANAC_GITHUB_TOKEN

.EXAMPLE
  ./scripts/deploy-schedule.ps1 -Registry acralmanacgkqxhy -Image almanac-sync:v9 -DigestTo you@example.com,other@example.com
#>
param(
  [Parameter(Mandatory)] [string]$Registry,
  # Needed the first time, or to rotate the token. Leave it out on later runs to keep the stored secret.
  [string]$GitHubToken,
  [string]$GitHubRepo = "troystaylor/Copilot-Plugin-Almanac",
  # Addresses for the daily "new and updated plugins" email. Leave empty to turn the email off.
  [string[]]$DigestTo = @(),
  [string]$Communication = "acs-plugin-almanac",
  [string]$EmailService = "email-plugin-almanac",
  # The Application Insights resource that receives the site's usage events (see infra/deploy-analytics.ps1). When it exists,
  # the job writes the Trending list nightly and emails a usage report on Mondays.
  [string]$AppInsights = "appi-almanac",
  [string]$ResourceGroup = "rg-plugin-almanac",
  [string]$Location = "eastus2",
  [string]$Environment = "cae-plugin-almanac",
  [string]$JobName = "job-almanac-sync",
  # Container Apps cron schedules are UTC. 11:00 UTC is 6:00 AM Eastern Standard Time (7:00 AM during daylight time).
  [string]$Cron = "0 11 * * *",
  [string]$Image = "almanac-sync:latest"
)

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$graphAppId = "00000003-0000-0000-c000-000000000000"
$copilotPackagesReadAll = "72f0655d-6228-4ddc-8e1b-164973b9213b"

# Not named "Az": PowerShell command names are case-insensitive, so that would call itself.
function Invoke-AzCli {
  $out = & az @args 2>$null
  if ($LASTEXITCODE -ne 0) { throw "az $($args -join ' ') failed" }
  $out
}

$acrId = Invoke-AzCli acr show -n $Registry -g $ResourceGroup --query id -o tsv
$acrServer = Invoke-AzCli acr show -n $Registry -g $ResourceGroup --query loginServer -o tsv

Write-Host "Building the image in $Registry..."
& az acr build -r $Registry -t $Image $root 2>&1 | Where-Object { $_ -notmatch "SyntaxWarning|pattern=" } | Select-Object -Last 6
if ($LASTEXITCODE -ne 0) { throw "Image build failed." }

$envExists = Invoke-AzCli containerapp env list -g $ResourceGroup --query "[?name=='$Environment'].name" -o tsv
if (-not $envExists) {
  Write-Host "Creating the Container Apps environment..."
  Invoke-AzCli containerapp env create -n $Environment -g $ResourceGroup -l $Location -o none
}

$jobExists = Invoke-AzCli containerapp job list -g $ResourceGroup --query "[?name=='$JobName'].name" -o tsv
$envVars = @("GITHUB_REPO=$GitHubRepo", "GITHUB_PUBLISH_TOKEN=secretref:github-token", "MANAGED_IDENTITY=1", "MIN_PLUGINS=300")
$acsId = $null
if ($DigestTo.Count -gt 0) {
  $acsId = Invoke-AzCli communication show -n $Communication -g $ResourceGroup --query id -o tsv
  $acsHost = Invoke-AzCli communication show -n $Communication -g $ResourceGroup --query hostName -o tsv
  $mailDomain = Invoke-AzCli communication email domain show --email-service-name $EmailService -g $ResourceGroup --domain-name AzureManagedDomain --query mailFromSenderDomain -o tsv
  $envVars += @("DIGEST_TO=$($DigestTo -join ',')", "DIGEST_FROM=DoNotReply@$mailDomain", "ACS_ENDPOINT=https://$acsHost")
}
$workspaceScope = $null
$workspaceId = $null
$workspaceResource = & az monitor app-insights component show --app $AppInsights -g $ResourceGroup --query workspaceResourceId -o tsv 2>$null
if ($LASTEXITCODE -eq 0 -and $workspaceResource) {
  $workspaceScope = $workspaceResource
  $workspaceId = Invoke-AzCli monitor log-analytics workspace show --ids $workspaceResource --query customerId -o tsv
  $envVars += "ANALYTICS_WORKSPACE_ID=$workspaceId"
}
if (-not $jobExists) {
  Write-Host "Creating the job..."
  # A placeholder image lets the job exist before its identity has been granted pull access to the registry.
  Invoke-AzCli containerapp job create -n $JobName -g $ResourceGroup --environment $Environment `
    --trigger-type Schedule --cron-expression $Cron `
    --replica-timeout 3600 --replica-retry-limit 1 --replica-completion-count 1 --parallelism 1 `
    --image "mcr.microsoft.com/k8se/quickstart-jobs:latest" --cpu 1 --memory 2Gi `
    --mi-system-assigned --env-vars @envVars -o none
}

$principalId = Invoke-AzCli containerapp job show -n $JobName -g $ResourceGroup --query identity.principalId -o tsv
Write-Host "Job identity: $principalId"

function Grant($role, $scope) {
  $existing = Invoke-AzCli role assignment list --assignee $principalId --scope $scope --role $role --query "[0].id" -o tsv
  if (-not $existing) {
    Invoke-AzCli role assignment create --assignee-object-id $principalId --assignee-principal-type ServicePrincipal --role $role --scope $scope -o none
  }
}
Grant "AcrPull" $acrId
if ($acsId) { Grant "Communication and Email Service Owner" $acsId }
if ($workspaceScope) { Grant "Log Analytics Reader" $workspaceScope }

# Microsoft Graph application role for the identity.
$graphSp = Invoke-AzCli ad sp show --id $graphAppId --query id -o tsv
$assigned = Invoke-AzCli rest --method get --url "https://graph.microsoft.com/v1.0/servicePrincipals/$principalId/appRoleAssignments" --query "value[?appRoleId=='$copilotPackagesReadAll'].id" -o tsv
if (-not $assigned) {
  $bodyFile = Join-Path $env:TEMP "almanac-role.json"
  ConvertTo-Json -Compress -InputObject @{ principalId = $principalId; resourceId = $graphSp; appRoleId = $copilotPackagesReadAll } |
    Out-File $bodyFile -Encoding ascii
  try {
    Invoke-AzCli rest --method post --url "https://graph.microsoft.com/v1.0/servicePrincipals/$principalId/appRoleAssignments" --headers "Content-Type=application/json" --body "@$bodyFile" -o none
  }
  finally { Remove-Item $bodyFile -Force -ErrorAction SilentlyContinue }
}

Write-Host "Pointing the job at the registry and the new image..."
if ($GitHubToken) {
  Invoke-AzCli containerapp job secret set -n $JobName -g $ResourceGroup --secrets "github-token=$GitHubToken" -o none
}
elseif (-not (Invoke-AzCli containerapp job secret list -n $JobName -g $ResourceGroup --query "[?name=='github-token'].name" -o tsv)) {
  throw "The job has no github-token secret yet. Pass -GitHubToken."
}
Invoke-AzCli containerapp job registry set -n $JobName -g $ResourceGroup --server $acrServer --identity system -o none
Invoke-AzCli containerapp job update -n $JobName -g $ResourceGroup --image "$acrServer/$Image" --cron-expression $Cron --replace-env-vars @envVars -o none

Write-Host "Done. Start a run now with:"
Write-Host "  az containerapp job start -n $JobName -g $ResourceGroup"
