# Run from a checkout with npm dependencies installed. Only the npm manifests enter the image.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../..')).Path
Push-Location -LiteralPath $root
try {
    npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'TypeScript build failed' }
    $image = 'kash-nearby-proxy-test:local'
    docker build --tag $image --file ops/openai/tests/Dockerfile .
    if ($LASTEXITCODE -ne 0) { throw 'Proxy test image build failed' }
    $mounts = @('--mount', "type=bind,source=$root/ops/openai,target=/tests,readonly")
    foreach ($item in @('build','tests/buyer-http.mjs')) {
        $mounts += @('--mount', "type=bind,source=$root/$item,target=/app/$item,readonly")
    }
    docker run --rm --network none @mounts $image
    if ($LASTEXITCODE -ne 0) { throw 'Proxy tests failed' }
} finally {
    Pop-Location
}
