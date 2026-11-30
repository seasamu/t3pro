$ErrorActionPreference = "Stop"

function Show-StepBar([int]$Percent, [string]$Label) {
  $width = 28
  $filled = [math]::Round(($Percent / 100) * $width)
  $empty = $width - $filled
  $bar = ([string]::new([char]0x2588, $filled)) + ([string]::new([char]0x2591, $empty))
  $padded = $Label.PadRight(58)
  Write-Host -NoNewline ("`r  [")
  Write-Host -NoNewline $bar -ForegroundColor Green
  Write-Host -NoNewline ("] {0,3}%  {1}" -f $Percent, $padded)
}

$esc = [char]27
Write-Host ""
Write-Host "  $esc[1mT3 Pro Installer$esc[0m" -ForegroundColor White
Write-Host "  $esc[2mUnofficial Mod for T3 Code$esc[0m" -ForegroundColor DarkGray
Write-Host ""
Write-Host "  $esc[1m[IMPORTANT] Disclaimer$esc[0m" -ForegroundColor Yellow
Write-Host "  $esc[2mNot affiliated with or endorsed by T3 Tools, Inc.$esc[0m" -ForegroundColor DarkYellow
Write-Host "  $esc[2mAll T3 Code trademarks and brand assets belong to T3 Tools, Inc.$esc[0m" -ForegroundColor DarkGray
Write-Host "  ------------------------------------------------------------" -ForegroundColor DarkGray
Write-Host ""

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "  [X] Node.js v20+ is required." -ForegroundColor Red
  exit 1
}

$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
$SourceDir = $ScriptDir

function Test-IsT3ProSource([string]$Path) {
  $pkg = Join-Path $Path "package.json"
  if (-not (Test-Path $pkg)) { return $false }
  try {
    $content = Get-Content $pkg -Raw -ErrorAction SilentlyContinue
    return ($content -match '"name"\s*:\s*"t3pro"')
  } catch {
    return $false
  }
}

$RepoArg = $null
$ChannelArg = $null
for ($i = 0; $i -lt $args.Count; $i++) {
  if ($args[$i] -like "--repo=*") {
    $RepoArg = $args[$i].Substring(7)
  } elseif ($args[$i] -eq "--repo" -and ($i + 1 -lt $args.Count)) {
    $RepoArg = $args[$i + 1]
  } elseif ($args[$i] -like "--channel=*") {
    $ChannelArg = $args[$i].Substring(10)
  } elseif ($args[$i] -eq "--channel" -and ($i + 1 -lt $args.Count)) {
    $ChannelArg = $args[$i + 1]
  } elseif ($args[$i] -eq "--dev") {
    $ChannelArg = "dev"
  }
}

$RepoSlug = if ($RepoArg) {
  $RepoArg
} elseif ($env:T3PRO_REPO) {
  $env:T3PRO_REPO
} elseif ($env:T3PRO_REPO_URL) {
  $match = [regex]::Match($env:T3PRO_REPO_URL, '(?:git@[^:]+:|https?://[^/]+/)([^/]+/[^/\.]+?)(?:\.git)?$')
  if ($match.Success) { $match.Groups[1].Value } else { "N1N4U/t3pro" }
} else {
  $gitOrigin = git config --get remote.origin.url 2>$null
  if (-not $gitOrigin) { $gitOrigin = git config --get remote.seasamu.url 2>$null }
  if ($gitOrigin) {
    $match = [regex]::Match($gitOrigin, '(?:git@[^:]+:|https?://[^/]+/)([^/]+/[^/\.]+?)(?:\.git)?$')
    if ($match.Success) { $match.Groups[1].Value } else { "N1N4U/t3pro" }
  } else {
    "N1N4U/t3pro"
  }
}
$env:T3PRO_REPO = $RepoSlug

if (-not (Test-IsT3ProSource $SourceDir)) {
  $Channel = if ($ChannelArg) { $ChannelArg } elseif ($env:T3PRO_CHANNEL -eq "dev") { "dev" } else { "main" }
  $ReleaseTag = if ($Channel -eq "dev") { "dev-latest" } else { "latest" }

  $RepoUrl = if ($env:T3PRO_REPO_URL) { $env:T3PRO_REPO_URL } else { "https://github.com/$RepoSlug.git" }
  $BundleUrl = if ($env:T3PRO_BUNDLE_URL) { $env:T3PRO_BUNDLE_URL } else { "https://github.com/$RepoSlug/releases/download/$ReleaseTag/t3pro-bundle.zip" }
  $SourceDir = Join-Path $HOME ".t3pro\source"
  $ZipPath = Join-Path $env:TEMP "t3pro-bundle.zip"
  Show-StepBar 15 "Downloading T3 Pro ($Channel from $RepoSlug) release bundle..."
  try {
    Invoke-WebRequest -Uri $BundleUrl -OutFile $ZipPath -UseBasicParsing -ErrorAction Stop
    if (Test-Path $SourceDir) { Remove-Item $SourceDir -Recurse -Force -ErrorAction SilentlyContinue }
    New-Item -ItemType Directory -Path $SourceDir -Force | Out-Null
    Expand-Archive -Path $ZipPath -DestinationPath $SourceDir -Force
    Remove-Item $ZipPath -Force -ErrorAction SilentlyContinue
  } catch {
    Show-StepBar 15 "Cloning T3 Pro ($Channel) from GitHub..."
    if (Test-Path (Join-Path $SourceDir ".git")) {
      git -C $SourceDir fetch origin $Channel --depth 1 | Out-Null
      git -C $SourceDir checkout $Channel | Out-Null
      git -C $SourceDir pull --ff-only origin $Channel | Out-Null
    } else {
      git clone --depth 1 --branch $Channel $RepoUrl $SourceDir | Out-Null
    }
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }
}

Push-Location $SourceDir
try {
  if ((Test-Path "src") -or (-not (Test-Path "dist/index.js"))) {
    if (-not (Test-Path "node_modules")) {
      Show-StepBar 30 "Installing dependencies..."
      if ((Test-Path "src") -and (Get-Command pnpm -ErrorAction SilentlyContinue)) {
        pnpm install --silent
      } elseif (Test-Path "src") {
        npm install --silent
      } else {
        npm install --omit=dev --silent
      }
      if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
  }

  if (Test-Path "src") {
    Show-StepBar 55 "Building T3 Pro..."
    npm run build --silent
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }

  $running = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like "T3 Code*" }
  $t3ExePath = ($running | Select-Object -First 1).Path
  if (-not $t3ExePath) {
    $fallbackExe = Join-Path $env:LOCALAPPDATA "Programs\t3code\T3 Code (Beta).exe"
    if (Test-Path $fallbackExe) { $t3ExePath = $fallbackExe }
  }
  if ($running) {
    Show-StepBar 65 "Closing running T3 Code..."
    $running | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 800
  }

  Show-StepBar 70 "Starting T3 Pro patcher..."
  node dist/index.js install @args
  if ($LASTEXITCODE -ne 0) {
    Write-Host ""
    Write-Host "  [!] Install did not complete. See error above." -ForegroundColor Red
    exit $LASTEXITCODE
  }

  if ($t3ExePath -and (Test-Path $t3ExePath)) {
    Start-Process -FilePath $t3ExePath -RedirectStandardOutput "$env:TEMP\t3pro-launch.out" -RedirectStandardError "$env:TEMP\t3pro-launch.err"
  }
} finally {
  Pop-Location
}
