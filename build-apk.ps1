# ==========================================
# 贝才 (BeiCai) 通用 APK 一键编译脚本
# 自动从 package.json 读取版本号并同步离线依赖
# ==========================================

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
Set-Location $ScriptDir

$Pkg = Get-Content -Path "package.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$Version = $Pkg.version
$OutApk = "beicai-apk-v$Version.apk"

Write-Host "==========================================" -ForegroundColor Cyan
Write-Host "     BeiCai v$Version APK Build Script" -ForegroundColor Cyan
Write-Host "==========================================" -ForegroundColor Cyan
Write-Host ""

# 自动识别 JAVA_HOME
if (-not $env:JAVA_HOME) {
    Write-Host "[Check] JAVA_HOME is not set. Searching for installed JDK/JBR..." -ForegroundColor Yellow
    if (Test-Path "C:\Program Files\Android\Android Studio\jbr") {
        $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
    } elseif (Test-Path "C:\Program Files\Android\Android Studio\jre") {
        $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jre"
    } elseif (Test-Path "$env:LOCALAPPDATA\Programs\Android Studio\jbr") {
        $env:JAVA_HOME = "$env:LOCALAPPDATA\Programs\Android Studio\jbr"
    } else {
        $jdkDirs = @(Get-Item "C:\Program Files\Eclipse Adoptium\jdk-21*" -ErrorAction SilentlyContinue) +
                   @(Get-Item "C:\Program Files\Eclipse Adoptium\jdk*" -ErrorAction SilentlyContinue) +
                   @(Get-Item "C:\Program Files\Java\jdk*" -ErrorAction SilentlyContinue)
        if ($jdkDirs.Count -gt 0) {
            $env:JAVA_HOME = $jdkDirs[0].FullName
        }
    }

    if ($env:JAVA_HOME) {
        Write-Host "[Check] Found Java at: $env:JAVA_HOME" -ForegroundColor Green
    } else {
        Write-Host "[ERROR] JAVA_HOME is not set and could not find Java automatically." -ForegroundColor Red
        exit 1
    }
}

if (-not $env:ANDROID_HOME -and (Test-Path "$env:LOCALAPPDATA\Android\Sdk")) {
    $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
    $env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
    Write-Host "[Check] Found Android SDK at: $env:ANDROID_HOME" -ForegroundColor Green
}

if (-not (Test-Path "android\local.properties") -and $env:ANDROID_HOME) {
    $escapedSdk = $env:ANDROID_HOME.Replace('\', '\\')
    Set-Content -Path "android\local.properties" -Value "sdk.dir=$escapedSdk" -Encoding ASCII
}

$env:PATH = "$env:JAVA_HOME\bin;" + $env:PATH

# 1. 拷贝 Web 资源与离线依赖
Write-Host "[1/5] Copying web assets and offline libs to www..." -ForegroundColor Green
if (-not (Test-Path "www")) { New-Item -ItemType Directory -Path "www" | Out-Null }
Copy-Item -Path "index.html", "style.css", "appico.png" -Destination "www/" -Force
Copy-Item -Path "js", "lib", "picture" -Destination "www/" -Recurse -Force

# 2. 检查依赖
Write-Host "[2/5] Checking Node dependencies..." -ForegroundColor Green
if (-not (Test-Path "node_modules\@capacitor\cli")) {
    npm install
    if ($LASTEXITCODE -ne 0) { exit 1 }
}

# 3. 同步 Capacitor
Write-Host "[3/5] Syncing Capacitor Android assets..." -ForegroundColor Green
npx @capacitor/cli sync android
if ($LASTEXITCODE -ne 0) { exit 1 }

# 4. 编译 Android
Write-Host "[4/5] Building APK with Gradle..." -ForegroundColor Green
Set-Location "$ScriptDir\android"
.\gradlew.bat assembleRelease
if ($LASTEXITCODE -ne 0) {
    Write-Host "[WARNING] assembleRelease failed, trying assembleDebug..." -ForegroundColor Yellow
    .\gradlew.bat assembleDebug
    if ($LASTEXITCODE -ne 0) { exit 1 }
    $ApkPath = "$ScriptDir\android\app\build\outputs\apk\debug\app-debug.apk"
} else {
    $ApkPath = "$ScriptDir\android\app\build\outputs\apk\release\app-release.apk"
}

# 5. 导出 APK
Set-Location $ScriptDir
if (Test-Path $ApkPath) {
    Copy-Item -Path $ApkPath -Destination "$ScriptDir\$OutApk" -Force
    Write-Host ""
    Write-Host "==========================================" -ForegroundColor Green
    Write-Host "[SUCCESS] Built successfully: $OutApk" -ForegroundColor Green
    Write-Host "==========================================" -ForegroundColor Green
} else {
    Write-Host "[ERROR] APK file not found at $ApkPath" -ForegroundColor Red
    exit 1
}
