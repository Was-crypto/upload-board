# Builds UploadBoard-Phone.apk using only the Android SDK build-tools and a JDK.
# No Gradle, no Android Studio project needed.
#
# Usage (from any folder):
#   powershell -ExecutionPolicy Bypass -File "UploadBoard\android\build-apk.ps1"
#
# It looks for a JDK in JAVA_HOME or Android Studio's bundled JBR, and for the
# Android SDK in ANDROID_HOME / ANDROID_SDK_ROOT / %LOCALAPPDATA%\Android\Sdk.

param(
    [string]$Output = ""
)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$appRoot = Split-Path -Parent $here
if (-not $Output) { $Output = Join-Path $appRoot "UploadBoard-Phone.apk" }

function Find-Jdk {
    $candidates = @()
    if ($env:JAVA_HOME) { $candidates += $env:JAVA_HOME }
    $candidates += "C:\Program Files\Android\Android Studio\jbr"
    $candidates += "C:\Program Files\Android\Android Studio\jre"
    foreach ($c in $candidates) {
        if ($c -and (Test-Path (Join-Path $c "bin\javac.exe"))) { return $c }
    }
    $javac = Get-Command javac -ErrorAction SilentlyContinue
    if ($javac) { return (Split-Path -Parent (Split-Path -Parent $javac.Source)) }
    throw "JDK not found. Install Android Studio or a JDK 17+ and set JAVA_HOME."
}

function Find-Sdk {
    $candidates = @()
    if ($env:ANDROID_HOME) { $candidates += $env:ANDROID_HOME }
    if ($env:ANDROID_SDK_ROOT) { $candidates += $env:ANDROID_SDK_ROOT }
    $candidates += (Join-Path $env:LOCALAPPDATA "Android\Sdk")
    foreach ($c in $candidates) {
        if ($c -and (Test-Path (Join-Path $c "platforms\android-34\android.jar"))) { return $c }
    }
    throw "Android SDK platform 34 not found. Install it with Android Studio's SDK Manager."
}

$jdk = Find-Jdk
$sdk = Find-Sdk
$env:JAVA_HOME = $jdk
$javac = Join-Path $jdk "bin\javac.exe"
$keytool = Join-Path $jdk "bin\keytool.exe"
$androidJar = Join-Path $sdk "platforms\android-34\android.jar"

# Pick the newest build-tools that has all four tools. (Older d8 builds crash
# on JDK 25 class files, so prefer the newest installed version.)
$bt = $null
foreach ($d in (Get-ChildItem (Join-Path $sdk "build-tools") -Directory | Sort-Object { [version](($_.Name -split '-')[0]) } -Descending)) {
    if ((Test-Path (Join-Path $d.FullName "aapt2.exe")) -and (Test-Path (Join-Path $d.FullName "d8.bat")) -and (Test-Path (Join-Path $d.FullName "zipalign.exe")) -and (Test-Path (Join-Path $d.FullName "apksigner.bat"))) {
        $bt = $d.FullName
        break
    }
}
if (-not $bt) { throw "No usable Android SDK build-tools found. Install build-tools with Android Studio's SDK Manager." }
$aapt2 = Join-Path $bt "aapt2.exe"
$d8 = Join-Path $bt "d8.bat"
$zipalign = Join-Path $bt "zipalign.exe"
$apksigner = Join-Path $bt "apksigner.bat"
Write-Host "JDK : $jdk"
Write-Host "SDK : $sdk"
Write-Host "BT  : $bt"

$build = Join-Path $here "build"
if (Test-Path $build) { Remove-Item $build -Recurse -Force }
$gen = Join-Path $build "gen"
$classes = Join-Path $build "classes"
$dex = Join-Path $build "dex"
New-Item -ItemType Directory -Path $gen, $classes, $dex | Out-Null

# 1. Compile resources + manifest
$resZip = Join-Path $build "res.zip"
& $aapt2 compile --dir (Join-Path $here "res") -o $resZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

$baseApk = Join-Path $build "base-unsigned.apk"
& $aapt2 link -o $baseApk -I $androidJar --manifest (Join-Path $here "AndroidManifest.xml") --java $gen $resZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

# Web UI assets are added to the APK by hand below (see step 4). Do not use
# aapt2's -A option for them: on Windows aapt2 writes the asset path with
# backslashes ("assets/web\index.html"), which Android's AssetManager can't find.

# 2. Compile Java (app + generated R class)
$sources = @(Get-ChildItem (Join-Path $here "src") -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$sources += @(Get-ChildItem $gen -Recurse -Filter *.java | ForEach-Object { $_.FullName })
& $javac -nowarn --release 11 -encoding UTF-8 -classpath $androidJar -d $classes @sources
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

# 3. Convert bytecode to DEX
$classFiles = @(Get-ChildItem $classes -Recurse -Filter *.class | ForEach-Object { $_.FullName })
& $d8 --release --lib $androidJar --min-api 26 --output $dex @classFiles
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

# 4. Put classes.dex and the web UI (assets/web/...) into the APK.
# Entry names are written with forward slashes, which AssetManager requires.
$webFiles = @("index.html", "styles.css", "app.js", "favicon.svg")
foreach ($f in $webFiles) {
    $src = Join-Path $appRoot ("web\" + $f)
    if (-not (Test-Path $src)) { throw "Missing web file: $src" }
}
$channelsJson = Join-Path $appRoot "channels.json"
if (-not (Test-Path $channelsJson)) { throw "Missing channels file: $channelsJson" }
$unsigned = Join-Path $build "unsigned.apk"
Copy-Item $baseApk $unsigned
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($unsigned, [System.IO.Compression.ZipArchiveMode]::Update)
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Join-Path $dex "classes.dex"), "classes.dex", [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
foreach ($f in $webFiles) {
    $src = Join-Path $appRoot ("web\" + $f)
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $src, "assets/web/$f", [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
}
# The phone app reads the same channels.json as the PC app.
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $channelsJson, "assets/channels.json", [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
$zip.Dispose()

# 5. Align
$aligned = Join-Path $build "aligned.apk"
& $zipalign -f -p 4 $unsigned $aligned
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

# 6. Sign (the keystore is created once and kept, so future APKs update in place)
$ksDir = Join-Path $here "keystore"
$ks = Join-Path $ksDir "uploadboard.jks"
if (-not (Test-Path $ks)) {
    New-Item -ItemType Directory -Path $ksDir -Force | Out-Null
    & $keytool -genkeypair -keystore $ks -storepass uploadboard -keypass uploadboard -alias uploadboard -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Upload Board, OU=Personal, O=Upload Board, L=Local, ST=Local, C=US"
    if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
}
& $apksigner sign --v4-signing-enabled false --ks $ks --ks-key-alias uploadboard --ks-pass pass:uploadboard --key-pass pass:uploadboard --out $Output $aligned
if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed" }

# 7. Verify
& $apksigner verify --verbose --print-certs $Output
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed" }

Write-Host ""
Write-Host "Built: $Output"
exit 0
