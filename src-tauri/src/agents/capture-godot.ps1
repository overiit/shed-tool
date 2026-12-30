param(
    [Parameter(Mandatory)][string]$Project,
    [Parameter(Mandatory)][string]$OutputFolder,
    [string]$Godot = "godot"
)
$projectPath = (Resolve-Path -LiteralPath $Project -ErrorAction Stop).Path
$outputPath = (Resolve-Path -LiteralPath $OutputFolder -ErrorAction Stop).Path
$frames = New-Item -ItemType Directory -Path (Join-Path $PSScriptRoot ([guid]::NewGuid().ToString())) -ErrorAction Stop
$movie = Join-Path $frames.FullName "game.png"
& $Godot --path $projectPath --write-movie $movie --fixed-fps 20 --quit-after 80 --disable-vsync | Out-Host
if ($LASTEXITCODE) { throw "Godot capture failed" }
$images = @(Get-ChildItem -LiteralPath $frames.FullName -Filter "*.png" | Sort-Object Name)
if (!$images.Count) { throw "Godot did not produce frames" }
Copy-Item -LiteralPath $images[-1].FullName -Destination (Join-Path $outputPath "scene.png") -ErrorAction Stop
$audio = Join-Path $frames.FullName "game.wav"
if (!(Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
    Write-Warning "Video and audio export skipped. FFmpeg unavailable."
    return
}
$inputs = @("-framerate", "20", "-i", (Join-Path $frames.FullName "game%08d.png"))
if (Test-Path -LiteralPath $audio) {
    $volume = & ffmpeg -hide_banner -i $audio -af volumedetect -f null - 2>&1 | Select-String "max_volume: ([-0-9.]+) dB"
    if ($volume -and [double]$volume.Matches[0].Groups[1].Value -gt -80) {
        Copy-Item -LiteralPath $audio -Destination (Join-Path $outputPath "sound.wav") -ErrorAction Stop
        $inputs += @("-i", $audio, "-c:a", "libopus")
    }
}
$clip = Join-Path $frames.FullName "game.webm"
& ffmpeg -nostdin -loglevel error @inputs -c:v libvpx-vp9 -pix_fmt yuv420p -deadline realtime -cpu-used 6 -crf 32 -b:v 0 $clip
if ($LASTEXITCODE) { throw "Video export failed" }
Copy-Item -LiteralPath $clip -Destination (Join-Path $outputPath "game.webm") -ErrorAction Stop
