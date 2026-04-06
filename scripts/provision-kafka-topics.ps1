param(
    [string]$KafkaService = "kafka",
    [string]$BootstrapServer = "kafka:9092",
    [int]$ReplicationFactor = 1,
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"

# All producers/consumers in this pipeline should key records by repo_id so events for a
# single repository stay partition-stable and preserve ordering guarantees per repository.
$topics = @(
    @{ Name = "pr.created";        Partitions = 6; Purpose = "Incoming PR create events keyed by repo_id" },
    @{ Name = "pr.updated";        Partitions = 6; Purpose = "Incoming PR update/sync events keyed by repo_id" },
    @{ Name = "review.requested";  Partitions = 4; Purpose = "Diff/analysis requests keyed by repo_id" },
    @{ Name = "review.completed";  Partitions = 4; Purpose = "Completed review payloads keyed by repo_id" },
    @{ Name = "analytics.events";  Partitions = 3; Purpose = "Cross-service analytics events keyed by repo_id" }
)

function Get-DockerComposeCommand {
    $dockerComposeV2 = docker compose version 2>$null
    if ($LASTEXITCODE -eq 0) {
        return @("docker", "compose")
    }

    $dockerComposeV1 = Get-Command docker-compose -ErrorAction SilentlyContinue
    if ($dockerComposeV1) {
        return @("docker-compose")
    }

    throw "Neither 'docker compose' nor 'docker-compose' is available in PATH."
}

function Invoke-KafkaTopicsCli {
    param([string[]]$KafkaArgs)

    $compose = Get-DockerComposeCommand
    $command = @($compose + @("exec", "-T", $KafkaService, "kafka-topics", "--bootstrap-server", $BootstrapServer) + $KafkaArgs)

    if ($DryRun) {
        Write-Host ("[dry-run] " + ($command -join " "))
        return
    }

    if ($compose.Length -eq 2) {
        & $compose[0] $compose[1] exec -T $KafkaService kafka-topics --bootstrap-server $BootstrapServer @KafkaArgs
    }
    else {
        & $compose[0] exec -T $KafkaService kafka-topics --bootstrap-server $BootstrapServer @KafkaArgs
    }

    if ($LASTEXITCODE -ne 0) {
        throw "kafka-topics command failed: $($KafkaArgs -join ' ')"
    }
}

Write-Host "Provisioning Kafka topics (replication factor: $ReplicationFactor, bootstrap: $BootstrapServer)"

foreach ($topic in $topics) {
    Write-Host (" - {0} (partitions={1}) :: {2}" -f $topic.Name, $topic.Partitions, $topic.Purpose)
    Invoke-KafkaTopicsCli -KafkaArgs @(
        "--create",
        "--if-not-exists",
        "--topic", $topic.Name,
        "--partitions", $topic.Partitions,
        "--replication-factor", $ReplicationFactor
    )
}

if (-not $DryRun) {
    Write-Host "Topic provisioning complete. Current topic details:"
    foreach ($topic in $topics) {
        Invoke-KafkaTopicsCli -KafkaArgs @("--describe", "--topic", $topic.Name)
    }
}
