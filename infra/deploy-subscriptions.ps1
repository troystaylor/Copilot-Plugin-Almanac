<#
.SYNOPSIS
  Creates the Azure resources for the weekly-digest signup: a virtual network, a private storage account for the
  subscriber list, and a Flex Consumption Function app joined to the network.

.DESCRIPTION
  This subscription forces public network access off for storage accounts, so the Function app reaches storage
  through private endpoints. Everything uses managed identities and no keys:
    - the Function app's identity reads and writes the subscriber table and sends mail through Communication Services
  Safe to re-run: existing resources are left as they are.

.EXAMPLE
  ./infra/deploy-subscriptions.ps1
#>
param(
  [string]$ResourceGroup = "rg-plugin-almanac",
  [string]$Location = "eastus2",
  [string]$FunctionApp = "func-almanac-subs",
  [string]$Vnet = "vnet-almanac",
  [string]$Communication = "acs-plugin-almanac"
)

$ErrorActionPreference = "Stop"

function Invoke-AzCli {
  $out = & az @args 2>$null
  if ($LASTEXITCODE -ne 0) { throw "az $($args -join ' ') failed" }
  $out
}
function Exists($type, $name) {
  $r = & az resource list -g $ResourceGroup --resource-type $type --name $name --query "[0].id" -o tsv 2>$null
  [bool]$r
}

$sub = Invoke-AzCli account show --query id -o tsv
$storage = "stalmanac" + ($sub -replace "-", "").Substring(0, 8)

Write-Host "Network..."
if (-not (Exists "Microsoft.Network/virtualNetworks" $Vnet)) {
  Invoke-AzCli network vnet create -g $ResourceGroup -n $Vnet -l $Location --address-prefixes 10.30.0.0/16 -o none
}
$subnets = Invoke-AzCli network vnet subnet list -g $ResourceGroup --vnet-name $Vnet --query "[].name" -o tsv
if ($subnets -notcontains "snet-func") {
  Invoke-AzCli network vnet subnet create -g $ResourceGroup --vnet-name $Vnet -n snet-func --address-prefixes 10.30.1.0/24 --delegations Microsoft.App/environments -o none
}
if ($subnets -notcontains "snet-pe") {
  Invoke-AzCli network vnet subnet create -g $ResourceGroup --vnet-name $Vnet -n snet-pe --address-prefixes 10.30.2.0/24 -o none
}

Write-Host "Storage account $storage (public access off)..."
if (-not (Exists "Microsoft.Storage/storageAccounts" $storage)) {
  Invoke-AzCli storage account create -n $storage -g $ResourceGroup -l $Location --sku Standard_LRS --kind StorageV2 `
    --min-tls-version TLS1_2 --allow-blob-public-access false --allow-shared-key-access false --public-network-access Disabled -o none
}
$storageId = Invoke-AzCli storage account show -n $storage -g $ResourceGroup --query id -o tsv

foreach ($svc in "blob", "queue", "table") {
  $zone = "privatelink.$svc.core.windows.net"
  $pe = "pe-$storage-$svc"
  Write-Host "Private endpoint for $svc..."
  if (-not (Exists "Microsoft.Network/privateDnsZones" $zone)) {
    Invoke-AzCli network private-dns zone create -g $ResourceGroup -n $zone -o none
    Invoke-AzCli network private-dns link vnet create -g $ResourceGroup -z $zone -n "link-$svc" -v $Vnet -e false -o none
  }
  if (-not (Exists "Microsoft.Network/privateEndpoints" $pe)) {
    Invoke-AzCli network private-endpoint create -g $ResourceGroup -n $pe -l $Location --vnet-name $Vnet --subnet snet-pe `
      --private-connection-resource-id $storageId --group-id $svc --connection-name "conn-$svc" -o none
    Invoke-AzCli network private-endpoint dns-zone-group create -g $ResourceGroup --endpoint-name $pe -n default `
      --private-dns-zone $zone --zone-name $svc -o none
  }
}

Write-Host "Function app $FunctionApp..."
if (-not (Exists "Microsoft.Web/sites" $FunctionApp)) {
  Invoke-AzCli functionapp create -n $FunctionApp -g $ResourceGroup -s $storage --flexconsumption-location $Location `
    --runtime node --runtime-version 20 --instance-memory 512 --maximum-instance-count 20 `
    --vnet $Vnet --subnet snet-func --deployment-storage-auth-type SystemAssignedIdentity -o none
}
$principal = Invoke-AzCli functionapp identity show -n $FunctionApp -g $ResourceGroup --query principalId -o tsv
if (-not $principal) { $principal = Invoke-AzCli functionapp identity assign -n $FunctionApp -g $ResourceGroup --query principalId -o tsv }

function Grant($role, $scope) {
  $existing = Invoke-AzCli role assignment list --assignee $principal --scope $scope --role $role --query "[0].id" -o tsv
  if (-not $existing) {
    Invoke-AzCli role assignment create --assignee-object-id $principal --assignee-principal-type ServicePrincipal --role $role --scope $scope -o none
  }
}
Write-Host "Roles..."
Grant "Storage Blob Data Owner" $storageId
Grant "Storage Queue Data Contributor" $storageId
Grant "Storage Table Data Contributor" $storageId
Grant "Communication and Email Service Owner" (Invoke-AzCli communication show -n $Communication -g $ResourceGroup --query id -o tsv)

Write-Host "Done. Function app: https://$(Invoke-AzCli functionapp show -n $FunctionApp -g $ResourceGroup --query defaultHostName -o tsv)"
