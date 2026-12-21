#Requires -Version 7.2
# Requires Docker Desktop with Linux containers, Git, tar and Python 3.10+.
param([Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference = 'Stop'
function Assert-ReleaseCommand {
    if ($LASTEXITCODE -ne 0) { throw "Release check failed with exit code $LASTEXITCODE" }
}
$dest = [IO.Path]::GetFullPath($Destination, (Get-Location).Path)
if (Test-Path -LiteralPath $dest) { throw "Choose a new destination" }
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).ProviderPath
$inputs = Join-Path $dest 'inputs'
$results = Join-Path $dest 'results'
$context = Join-Path $dest 'dependencies'
$built = Join-Path $dest 'build'
New-Item -ItemType Directory -Path $dest,$inputs,$results,$context,$built | Out-Null
$commit = git -C $repo rev-parse --verify HEAD
Assert-ReleaseCommand
[IO.File]::WriteAllText((Join-Path $results 'revision.txt'), "$commit`n", [Text.UTF8Encoding]::new($false))
git -C $repo -c core.autocrlf=false archive --format=tar --output="$inputs/source.tar" $commit
Assert-ReleaseCommand
tar.exe -xf "$inputs/source.tar" -C $inputs scripts/release package.json package-lock.json
Assert-ReleaseCommand
Copy-Item -LiteralPath "$inputs/package.json","$inputs/package-lock.json","$inputs/scripts/release/Dockerfile" -Destination $context
docker build --quiet --iidfile "$results/image.txt" $context
Assert-ReleaseCommand
$image = (Get-Content -LiteralPath "$results/image.txt" -Raw).Trim()
if ($image -notmatch '^sha256:[0-9a-f]{64}$') { throw 'Unexpected Docker image reference' }
docker run --network=none --pull=never --rm --mount "type=bind,source=$inputs,target=/inputs,readonly" --mount "type=bind,source=$results,target=/results" $image bash /inputs/scripts/release/inside.sh
Assert-ReleaseCommand
tar.exe -xf "$results/runtime.tar" -C $built
Assert-ReleaseCommand
python "$inputs/scripts/release/pack.py" $built "$dest/archives"
Assert-ReleaseCommand
Write-Output "Verified $commit. Local archives in $dest/archives"
