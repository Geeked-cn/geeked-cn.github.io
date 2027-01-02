#Requires -Version 7.0
<#
  Windows 本地签名构建，不需要 Gradle 或网络。
  pwsh -NoProfile -File android/tools/build.ps1
  可选 -CheckOnly 仅检查构建和签名流程，不发布 APK。
  首次签名会创建专用密钥。请将用户目录中 .config\xhxh-blog-android
  下的 release.p12 和 release.password 分别加密备份，后续版本必须使用原密钥。
#>
[CmdletBinding()]
param(
    [string] $AndroidSdk = $env:ANDROID_HOME,
    [string] $Jdk = $env:JAVA_HOME,
    [string] $BuildTools = '36.0.0',
    [switch] $CheckOnly,
    [switch] $Unsigned
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw '请在 Windows 中使用 PowerShell 7，脚本使用 Windows ACL 保护签名密钥。' }

$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
$main = Join-Path $project 'app/src/main'
$bundled = Join-Path (Split-Path -Parent $project) '.shots/android-sdk'
if (-not $AndroidSdk) { $AndroidSdk = $bundled }
if (-not $Jdk) { $Jdk = Join-Path $bundled 'jdk-17' }
$AndroidSdk = (Resolve-Path -LiteralPath $AndroidSdk).ProviderPath
$Jdk = (Resolve-Path -LiteralPath $Jdk).ProviderPath
$tools = Join-Path $AndroidSdk "build-tools/$BuildTools"

# 只读取本项目的固定 Gradle 配置项，不执行 Gradle 脚本。
$gradle = Get-Content -Raw -LiteralPath (Join-Path $project 'app/build.gradle')
function Read-AndroidSetting([string] $Name) {
    $entry = [regex]::Match($gradle, '(?m)^\s*' + $Name + '\s+(?:=\s*)?["'']?([a-zA-Z0-9._-]+)["'']?\s*$')
    if (-not $entry.Success) { throw "请检查 app/build.gradle 中的 $Name" }
    return $entry.Groups[1].Value
}
$package = Read-AndroidSetting 'applicationId'
$compile = [int](Read-AndroidSetting 'compileSdk')
$minimum = [int](Read-AndroidSetting 'minSdk')
$target = [int](Read-AndroidSetting 'targetSdk')
$version = Read-AndroidSetting 'versionName'
$versionCode = [int](Read-AndroidSetting 'versionCode')
if ($package -ne 'cc.eu.xhxh.suk') { throw '应用 ID 与本项目的签名配置不一致。' }

$platform = Join-Path $AndroidSdk "platforms/android-$compile/android.jar"
$stubs = Join-Path $tools 'core-lambda-stubs.jar'
$aapt = Join-Path $tools 'aapt2.exe'
$align = Join-Path $tools 'zipalign.exe'
$d8 = Join-Path $tools 'lib/d8.jar'
$signer = Join-Path $tools 'lib/apksigner.jar'
$java = Join-Path $Jdk 'bin/java.exe'
$javac = Join-Path $Jdk 'bin/javac.exe'
$jar = Join-Path $Jdk 'bin/jar.exe'
$keytool = Join-Path $Jdk 'bin/keytool.exe'
foreach ($tool in @($platform, $stubs, $aapt, $align, $d8, $signer, $java, $javac, $jar, $keytool)) {
    if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) { throw "缺少工具 $tool" }
}

function Get-AndroidDirectory([string] $Path) {
    $directory = [IO.Directory]::CreateDirectory($Path)
    if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "请使用普通目录 $Path" }
    return $directory.FullName
}

# 显式传入参数数组，密钥口令只交给本次启动的 keytool 和 apksigner 子进程。
function Invoke-AndroidTool([string] $Tool, [string[]] $Options, [string] $Secret = '') {
    $start = [Diagnostics.ProcessStartInfo]::new($Tool)
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.WorkingDirectory = $work
    foreach ($argument in $Options) { $start.ArgumentList.Add($argument) }
    $start.Environment['TEMP'] = $work
    $start.Environment['TMP'] = $work
    $start.Environment['JAVA_HOME'] = $Jdk
    $start.Environment['ANDROID_USER_HOME'] = $work
    if ($Secret) { $start.Environment['SUK_APK_SIGN_PASS'] = $Secret }
    $process = [Diagnostics.Process]::Start($start)
    try {
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "$(Split-Path -Leaf $Tool) 退出码 $($process.ExitCode)" }
    } finally { $process.Dispose() }
}

function Assert-PrivateKeyPath([string] $Path) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw '密钥位置不允许使用链接。' }
    $acl = Get-Acl -LiteralPath $Path
    $access = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
    if ($access.Count -eq 0) { throw '无法验证签名目录权限。' }
    foreach ($rule in $access) {
        if ($rule.IdentityReference.Value -ne $userSid.Value) {
            throw "请检查签名文件 ACL，仅允许当前用户访问 $Path"
        }
    }
}

function Initialize-ReaderSigning {
    if (-not (Test-Path -LiteralPath $keyFolder)) {
        $policy = [Security.AccessControl.DirectorySecurity]::new()
        $policy.SetAccessRuleProtection($true, $false)
        $policy.SetOwner($userSid)
        $policy.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
            $userSid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
        [IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($keyFolder), $policy)
    }
    Assert-PrivateKeyPath $keyFolder
    $hasKey = Test-Path -LiteralPath $keyFile -PathType Leaf
    $hasPass = Test-Path -LiteralPath $passwordFile -PathType Leaf
    if ($hasKey -ne $hasPass) {
        throw '签名文件不完整。请恢复配套的 release.p12 和 release.password，现有文件未被更改。'
    }
    if (-not $hasKey) {
        $random = [Security.Cryptography.RandomNumberGenerator]::Create()
        $bytes = [byte[]]::new(32)
        try { $random.GetBytes($bytes) } finally { $random.Dispose() }
        $secret = [Convert]::ToBase64String($bytes)
        $encoded = [Text.Encoding]::ASCII.GetBytes($secret)
        # CreateNew 防止首次构建并发执行时覆盖已有口令。
        $stream = [IO.File]::Open($passwordFile, 'CreateNew', 'Write', 'None')
        try { $stream.Write($encoded, 0, $encoded.Length) } finally { $stream.Dispose() }
        Assert-PrivateKeyPath $passwordFile
        Invoke-AndroidTool $keytool @(
            '-J-Duser.language=en', '-genkeypair', '-noprompt', '-storetype', 'PKCS12', '-keystore', $keyFile,
            '-alias', $keyAlias, '-keyalg', 'RSA', '-keysize', '3072', '-sigalg', 'SHA256withRSA',
            '-storepass:env', 'SUK_APK_SIGN_PASS', '-keypass:env', 'SUK_APK_SIGN_PASS',
            '-dname', 'CN=Suk Blog, O=Suk Blog', '-validity', '12000'
        ) $secret
        Write-Host "已创建应用签名密钥，请单独备份 $keyFolder 下的密钥和口令。"
    }
    Assert-PrivateKeyPath $keyFile
    Assert-PrivateKeyPath $passwordFile
}

$buildRoot = Get-AndroidDirectory (Join-Path $project 'build')
$job = 'apk-' + [guid]::NewGuid().ToString('N')
$work = Get-AndroidDirectory (Join-Path $buildRoot $job)
$userSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$keyFolder = Join-Path $HOME '.config/xhxh-blog-android'
$keyFile = Join-Path $keyFolder 'release.p12'
$passwordFile = Join-Path $keyFolder 'release.password'
$keyAlias = 'suk-blog'

try {
    Write-Host "构建 $package $version ($versionCode)  Android $minimum / $target"
    $manifest = [xml](Get-Content -Raw -LiteralPath (Join-Path $main 'AndroidManifest.xml'))
    $manifest.DocumentElement.SetAttribute('package', $package)
    $manifest.Save((Join-Path $work 'AndroidManifest.xml'))
    $generated = Get-AndroidDirectory (Join-Path $work 'generated')
    $classes = Get-AndroidDirectory (Join-Path $work 'classes')
    $dex = Get-AndroidDirectory (Join-Path $work 'dex')
    Invoke-AndroidTool $aapt @('compile', '--dir', (Join-Path $main 'res'), '-o', 'resources.zip')
    Invoke-AndroidTool $aapt @(
        'link', '-o', 'base.apk', '-I', $platform, '--manifest', 'AndroidManifest.xml',
        '--java', $generated, '--min-sdk-version', $minimum,
        '--target-sdk-version', $target, '--version-code', $versionCode, '--version-name', $version, 'resources.zip'
    )
    $sources = Get-ChildItem -LiteralPath @((Join-Path $main 'java'), $generated) -Recurse -File -Filter '*.java' |
        Sort-Object FullName | Select-Object -ExpandProperty FullName
    Invoke-AndroidTool $javac (@(
        '-J-Duser.language=en', '-encoding', 'UTF-8', '-g:none', '-source', '8', '-target', '8', '-proc:none',
        '-bootclasspath', "$platform;$stubs", '-d', $classes
    ) + $sources)
    Invoke-AndroidTool $jar @('--create', '--file', 'classes.jar', '--no-manifest', '-C', $classes, '.')
    Invoke-AndroidTool $java @(
        '-cp', $d8, 'com.android.tools.r8.D8', '--release', '--min-api', $minimum,
        '--lib', $platform, '--output', $dex, 'classes.jar'
    )

    $apk = [IO.Compression.ZipFile]::Open((Join-Path $work 'base.apk'), 'Update')
    try {
        # Windows 版 aapt2 的 -A 会在 ZIP 内生成反斜杠，Android 只能按正斜杠打开嵌套资源。
        $assetRoot = Join-Path $main 'assets'
        foreach ($resource in Get-ChildItem -LiteralPath $assetRoot -File -Recurse | Sort-Object FullName) {
            $relative = [IO.Path]::GetRelativePath($assetRoot, $resource.FullName).Replace('\', '/')
            $entry = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $apk, $resource.FullName, "assets/$relative", [IO.Compression.CompressionLevel]::Optimal)
            $entry.LastWriteTime = [DateTimeOffset]::new(1980, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
        }
        foreach ($file in Get-ChildItem -LiteralPath $dex -File -Filter 'classes*.dex') {
            $entry = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $apk, $file.FullName, $file.Name, [IO.Compression.CompressionLevel]::NoCompression)
            $entry.LastWriteTime = [DateTimeOffset]::new(1980, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
        }
        foreach ($required in @('classes.dex', 'AndroidManifest.xml', 'resources.arsc')) {
            if (-not $apk.GetEntry($required)) { throw "APK 缺少 $required" }
        }
        if (-not $CheckOnly) {
            foreach ($file in @('index.html', 'seed.json', 'data.js', 'app.css', 'app.js', 'comments.css', 'comments.js', 'transport.js', 'ai-chat.js', 'ai-chat.css', 'ai-face.svg')) {
                $entry = $apk.GetEntry('assets/web/' + $file)
                if (-not $entry -or $entry.Length -eq 0) { throw "未打包必需资源 $file" }
            }
        }
    } finally { $apk.Dispose() }

    Invoke-AndroidTool $align @('-p', '4', 'base.apk', 'aligned.apk')
    if ($Unsigned) {
        # GitHub Actions 在独立的签名步骤中才读取密钥。
        Invoke-AndroidTool $align @('-c', '-p', '4', 'aligned.apk')
        [IO.File]::Move((Join-Path $work 'aligned.apk'), (Join-Path $buildRoot 'reader-unsigned.apk'), $true)
        return
    }
    Initialize-ReaderSigning
    $pass = [IO.File]::ReadAllText($passwordFile).TrimEnd()
    if (-not $pass) { throw '未找到有效签名口令。' }
    try {
        Invoke-AndroidTool $java @(
            '-jar', $signer, 'sign', '--ks', $keyFile, '--ks-type', 'PKCS12', '--ks-key-alias', $keyAlias,
            '--ks-pass', 'env:SUK_APK_SIGN_PASS', '--key-pass', 'env:SUK_APK_SIGN_PASS',
            '--v4-signing-enabled', 'false', '--out', 'signed.apk', 'aligned.apk'
        ) $pass
    } finally { $pass = $null }
    Invoke-AndroidTool $align @('-c', '-p', '4', 'signed.apk')
    Invoke-AndroidTool $java @('-jar', $signer, 'verify', '--verbose', '--min-sdk-version', $minimum, 'signed.apk')
    if ($CheckOnly) {
        Write-Host '工具链及签名校验完成，本次未写入 dist。'
    } else {
        $dist = Get-AndroidDirectory (Join-Path $project 'dist')
        $output = Join-Path $dist "Suk-Blog-$version.apk"
        [IO.File]::Move((Join-Path $work 'signed.apk'), $output, $true)
        Write-Host "APK 已生成 $output"
        Write-Host "SHA-256 $((Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash)"
    }
} finally {
    # 仅清理本次创建、仍处于项目 build 内且非链接的唯一目录。
    $directory = Get-Item -LiteralPath $work -Force
    if ($directory.Parent.FullName -eq $buildRoot -and $directory.Name -eq $job -and
        $directory.FullName -eq (Join-Path $project "build/$job") -and
        -not (($directory.Attributes -bor $directory.Parent.Attributes) -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $directory.FullName -Recurse -Force
    }
}
