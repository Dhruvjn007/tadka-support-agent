# Everyday commands for the online demo. Run from the project folder after `az login`.
#
#   .\infra\ops.ps1 status                  health, image and revision of each app
#   .\infra\ops.ps1 assistant-off           kill switch: the chat button says the assistant is off
#   .\infra\ops.ps1 assistant-on
#   .\infra\ops.ps1 rollback <commit>       put both apps back on the images of an earlier commit
#   .\infra\ops.ps1 logs shop|assistant     the latest log lines

param(
    [Parameter(Mandatory)][ValidateSet("status", "assistant-off", "assistant-on", "rollback", "logs")][string]$Command,
    [string]$Arg
)

$ErrorActionPreference = "Stop"
$env:PYTHONIOENCODING = "utf-8"
$az = (Get-Command az -ErrorAction SilentlyContinue).Source
if (-not $az) { $az = "C:\Program Files\Microsoft SDKs\Azure\CLI2\wbin\az.cmd" }
$rg = "tadka-demo"
$image = "ghcr.io/dhruvjn007/tadka"

function Get-Url($app) { "https://" + (& $az containerapp show -g $rg -n "tadka-$app" --query "properties.configuration.ingress.fqdn" -o tsv) }

switch ($Command) {
    "status" {
        foreach ($app in "shop", "assistant") {
            $url = Get-Url $app
            try { $health = (Invoke-WebRequest "$url/health" -UseBasicParsing -TimeoutSec 60).Content } catch { $health = "NOT HEALTHY" }
            $info = & $az containerapp show -g $rg -n "tadka-$app" --query "{image: properties.template.containers[0].image, revision: properties.latestReadyRevisionName}" -o tsv
            "{0,-10} {1}  {2}" -f $app, $health, ($info -join "  ")
        }
        $enabled = & $az containerapp show -g $rg -n tadka-shop --query "properties.template.containers[0].env[?name=='AGENT_ENABLED'].value | [0]" -o tsv
        "assistant switched on: $enabled"
    }
    "assistant-off" { & $az containerapp update -g $rg -n tadka-shop --set-env-vars AGENT_ENABLED=false -o none; "The assistant is off. The shop still works." }
    "assistant-on" { & $az containerapp update -g $rg -n tadka-shop --set-env-vars AGENT_ENABLED=true -o none; "The assistant is on." }
    "rollback" {
        if (-not $Arg) { throw "Give the commit to go back to, e.g. .\infra\ops.ps1 rollback 7fc4296 (full or short; see git log)" }
        $sha = (git rev-parse $Arg).Trim()
        foreach ($app in "shop", "assistant") { & $az containerapp update -g $rg -n "tadka-$app" --image "$image-${app}:$sha" -o none; "tadka-$app now runs $sha" }
    }
    "logs" { & $az containerapp logs show -g $rg -n "tadka-$Arg" --tail 50 --format text }
}
