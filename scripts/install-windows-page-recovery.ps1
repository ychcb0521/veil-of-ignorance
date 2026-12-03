param([Parameter(Mandatory)][string]$Directory)
$ErrorActionPreference = 'Stop'
$name = 'Veil Web Page Recovery'
$dir = [IO.Path]::GetFullPath($Directory)
$exe = Join-Path $dir 'WindowsPageRecovery.exe'
$existing = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
if ($existing -and ($existing.Actions.Count -ne 1 -or $existing.Actions[0].Execute -ne $exe)) {
    throw '同名的计划任务使用了其他启动入口。'
}
New-Item -ItemType Directory -Path $dir -Force | Out-Null
$framework = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319'
$build = Join-Path $dir ('build-' + [guid]::NewGuid() + '.exe')
& "$framework\csc.exe" /nologo /target:winexe /optimize+ /codepage:65001 "/r:$framework\WPF\UIAutomationClient.dll" "/r:$framework\WPF\UIAutomationTypes.dll" "/r:$framework\WPF\WindowsBase.dll" "/out:$build" (Join-Path $PSScriptRoot 'WindowsPageRecovery.cs')
if ($LASTEXITCODE) { throw '网页巡检程序构建失败' }
$probe = Start-Process -FilePath $build -ArgumentList '--inspect' -WindowStyle Hidden -Wait -PassThru
if ($probe.ExitCode) { throw '网页只读核验失败' }
if ([IO.File]::Exists($exe)) { [IO.File]::Replace($build,$exe,(Join-Path $dir 'WindowsPageRecovery.previous.exe')) } else { [IO.File]::Move($build,$exe) }
$account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute $exe -WorkingDirectory $dir
$cycle = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(20) -RepetitionInterval (New-TimeSpan -Minutes 20)
$logon = New-ScheduledTaskTrigger -AtLogOn -User $account
$settings = New-ScheduledTaskSettingsSet -Hidden -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $name -Action $action -Trigger @($cycle,$logon) -Settings $settings -Principal $principal -Description '每 20 分钟核对已打开的无知之幕 Chrome 页面，仅在确认故障画面时请求恢复。' -Force | Out-Null
