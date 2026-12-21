param(
  [string]$Version = "",
  [string]$PackageName = "AbdullahAlamodi.Awraq",
  [string]$Publisher = "CN=AbdullahAlamodi",
  [string]$PublisherDisplayName = "Abdullah Alamodi",
  [string]$OutputDir = "dist-msix",
  [string]$ExePath = "src-tauri/target/release/awraq.exe",
  [string]$CertPath = "",
  [string]$CertPassword = "",
  [string]$TimestampUrl = "http://timestamp.digicert.com"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($Version)) {
  $tauriConf = Get-Content -Raw "src-tauri/tauri.conf.json" | ConvertFrom-Json
  $Version = [string]$tauriConf.version
}

$cleanVersion = $Version.Trim().TrimStart("v", "V")
$parts = $cleanVersion.Split(".")
if ($parts.Count -eq 3) {
  $threePartVersion = $cleanVersion
  $msixVersion = "$cleanVersion.0"
} elseif ($parts.Count -eq 4) {
  $threePartVersion = "$($parts[0]).$($parts[1]).$($parts[2])"
  $msixVersion = $cleanVersion
} else {
  throw "Invalid version '$Version'. Expected X.Y.Z or X.Y.Z.W."
}

if (-not (Test-Path -LiteralPath $ExePath)) {
  throw "Executable not found at '$ExePath'. Build the Tauri release binary first."
}

$iconFiles = @(
  "StoreLogo.png",
  "Square44x44Logo.png",
  "Square71x71Logo.png",
  "Square150x150Logo.png",
  "Square310x310Logo.png",
  "Wide310x150Logo.png"
)

foreach ($iconName in $iconFiles) {
  $srcIcon = Join-Path "src-tauri/icons" $iconName
  if (-not (Test-Path -LiteralPath $srcIcon)) {
    throw "Required MSIX icon asset missing: '$srcIcon'"
  }
}

$sdkRoot = "C:\Program Files (x86)\Windows Kits\10\bin"
if (-not (Test-Path -LiteralPath $sdkRoot)) {
  throw "Windows 10/11 SDK bin directory not found at '$sdkRoot'."
}

$sdkBinDir = Get-ChildItem -LiteralPath $sdkRoot -Directory |
  Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
  Sort-Object { [version]$_.Name } -Descending |
  ForEach-Object { Join-Path $_.FullName "x64" } |
  Where-Object { Test-Path -LiteralPath (Join-Path $_ "makeappx.exe") } |
  Select-Object -First 1

if (-not $sdkBinDir) {
  throw "Could not locate makeappx.exe under '$sdkRoot\*\x64'."
}

$makeappx = Join-Path $sdkBinDir "makeappx.exe"
$signtool = Join-Path $sdkBinDir "signtool.exe"

if (-not (Test-Path -LiteralPath $OutputDir)) {
  New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
}
$resolvedOutputDir = (Resolve-Path -LiteralPath $OutputDir).Path
$msixFileName = "Awraq_${threePartVersion}_x64.msix"
$msixPath = Join-Path $resolvedOutputDir $msixFileName

$stagingDir = Join-Path ([System.IO.Path]::GetTempPath()) ("awraq-msix-stage-" + [System.Guid]::NewGuid().ToString("N"))

try {
  $assetsDir = Join-Path $stagingDir "Assets"
  New-Item -ItemType Directory -Path $assetsDir -Force | Out-Null

  Copy-Item -LiteralPath $ExePath -Destination (Join-Path $stagingDir "awraq.exe") -Force
  foreach ($iconName in $iconFiles) {
    Copy-Item -LiteralPath (Join-Path "src-tauri/icons" $iconName) -Destination (Join-Path $assetsDir $iconName) -Force
  }

  $escapedPackageName = [System.Security.SecurityElement]::Escape($PackageName)
  $escapedPublisher = [System.Security.SecurityElement]::Escape($Publisher)
  $escapedPublisherDisplayName = [System.Security.SecurityElement]::Escape($PublisherDisplayName)
  $escapedMsixVersion = [System.Security.SecurityElement]::Escape($msixVersion)

  $manifestXml = @"
<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap rescap">
  <Identity
    Name="$escapedPackageName"
    Publisher="$escapedPublisher"
    Version="$escapedMsixVersion"
    ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>Awraq</DisplayName>
    <PublisherDisplayName>$escapedPublisherDisplayName</PublisherDisplayName>
    <Logo>Assets\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily
      Name="Windows.Desktop"
      MinVersion="10.0.17763.0"
      MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources>
    <Resource Language="en-us" />
  </Resources>
  <Applications>
    <Application
      Id="Awraq"
      Executable="awraq.exe"
      EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements
        DisplayName="Awraq"
        Description="Minimalist bilingual academic PDF reader"
        BackgroundColor="transparent"
        Square150x150Logo="Assets\Square150x150Logo.png"
        Square44x44Logo="Assets\Square44x44Logo.png">
        <uap:DefaultTile
          Wide310x150Logo="Assets\Wide310x150Logo.png"
          Square310x310Logo="Assets\Square310x310Logo.png"
          Square71x71Logo="Assets\Square71x71Logo.png" />
      </uap:VisualElements>
    </Application>
  </Applications>
  <Capabilities>
    <Capability Name="internetClient" />
    <rescap:Capability Name="runFullTrust" />
  </Capabilities>
</Package>
"@

  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText((Join-Path $stagingDir "AppxManifest.xml"), $manifestXml, $utf8NoBom)

  Write-Host "Packing MSIX with $makeappx ..."
  & $makeappx pack /d $stagingDir /p $msixPath /o /nv
  if ($LASTEXITCODE -ne 0) {
    throw "makeappx.exe failed with exit code $LASTEXITCODE."
  }

  if (-not [string]::IsNullOrWhiteSpace($CertPath) -and (Test-Path -LiteralPath $CertPath)) {
    if (-not (Test-Path -LiteralPath $signtool)) {
      throw "signtool.exe not found at '$signtool'."
    }
    Write-Host "Signing MSIX with $signtool ..."
    & $signtool sign /fd SHA256 /tr $TimestampUrl /td SHA256 /f $CertPath /p $CertPassword $msixPath
    if ($LASTEXITCODE -ne 0) {
      throw "signtool.exe failed with exit code $LASTEXITCODE."
    }
  } else {
    Write-Host "MSIX left unsigned (Microsoft Store automatically signs MSIX packages during certification)."
  }

  Write-Host "MSIX generated successfully: $msixPath"
} finally {
  if (Test-Path -LiteralPath $stagingDir) {
    Remove-Item -LiteralPath $stagingDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
