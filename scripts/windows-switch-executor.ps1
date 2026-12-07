# 无知之幕执行端：换成本目录这一版并重启（由用户本人在没有持仓变动的空档运行）
# 【用户要求】2026-12-07 执行端只在后台运行，不弹黑框；计划任务「Veil Binance USDT-M Executor」负责每 5 分钟检查、挂了自动拉起。
# 本脚本：显示当前执行端 → 输入 YES → 停旧进程 → 把计划任务指向本目录（账户目录、--live、后台写法不变）→ 由计划任务在后台启动新版。
$ErrorActionPreference = 'Stop'
$name = 'Veil Binance USDT-M Executor'
$pkg = Split-Path -Parent $MyInvocation.MyCommand.Path
$server = Join-Path $pkg 'usdt-follow-server.mjs'
$preload = ([uri](Join-Path $pkg 'windows-preload.mjs')).AbsoluteUri

$task = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
if (!$task -or $task.Actions.Count -ne 1) { Write-Host "没有找到计划任务「$name」，请截图发给 Claude，什么都没改。" -ForegroundColor Red; exit 1 }
$action = $task.Actions[0]
$nodeExe = $action.Execute; $nodeArgs = [string]$action.Arguments
if ([IO.Path]::GetFileName($nodeExe) -ieq 'conhost.exe') {
  $wrapped = [regex]::Match($nodeArgs, '^--headless\s+"([^"]*node\.exe)"\s+(.*)$', 'IgnoreCase')
  if (!$wrapped.Success) { Write-Host '计划任务的启动写法无法识别，请截图发给 Claude，什么都没改。' -ForegroundColor Red; exit 1 }
  $nodeExe = $wrapped.Groups[1].Value; $nodeArgs = $wrapped.Groups[2].Value
}
$m = [regex]::Match($nodeArgs, 'usdt-follow-server\.mjs"?\s+"([^"]+)"\s+--live')
if ([IO.Path]::GetFileName($nodeExe) -ine 'node.exe' -or !$m.Success) { Write-Host '计划任务不是执行端的写法，请截图发给 Claude，什么都没改。' -ForegroundColor Red; exit 1 }
$account = $m.Groups[1].Value
if (!(Test-Path -LiteralPath $account)) { Write-Host "账户目录不存在：$account" -ForegroundColor Red; exit 1 }

$procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -like '*usdt-follow-server.mjs*')
if ($procs.Count -gt 1) { Write-Host '发现多个执行端进程，请截图发给 Claude，什么都没改。' -ForegroundColor Red; $procs | Format-List ProcessId, CommandLine; exit 1 }
Write-Host '当前计划任务：' -ForegroundColor Cyan
$action | Format-List Execute, Arguments
if ($procs.Count -eq 1) { Write-Host '当前执行端进程：' -ForegroundColor Cyan; $procs[0] | Format-List ProcessId, CreationDate, CommandLine }
else { Write-Host '当前没有执行端进程。' -ForegroundColor Yellow }
Write-Host "账户目录（不变）：$account"
Write-Host "新执行端：$server"
Write-Host "Node：$nodeExe（版本 $(& $nodeExe --version)）"
if ((Read-Host '确认此刻没有待处理的开仓／加仓／平仓，停止旧执行端并换成新版？输入 YES 继续') -cne 'YES') { Write-Host '已取消，什么都没改。'; exit 0 }

$backup = Join-Path ([Environment]::GetFolderPath('Desktop')) ('执行端计划任务备份-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.xml')
Export-ScheduledTask -TaskName $name -TaskPath '\' | Set-Content -LiteralPath $backup -Encoding utf8
Write-Host "原计划任务已备份到 $backup"

if ($task.State -eq 'Running') { Stop-ScheduledTask -TaskName $name -TaskPath '\' }
if ($procs.Count -eq 1) {
  Stop-Process -Id $procs[0].ProcessId
  for ($i = 0; $i -lt 20 -and (Get-Process -Id $procs[0].ProcessId -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }
  if (Get-Process -Id $procs[0].ProcessId -ErrorAction SilentlyContinue) { Write-Host '旧执行端没有停下，计划任务未改，请截图发给 Claude。' -ForegroundColor Red; exit 1 }
  Write-Host '旧执行端已停止。'
}
for ($i = 0; $i -lt 50 -and (Get-NetTCPConnection -LocalPort 47321 -State Listen -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 200 }

$arguments = '--import "' + $preload + '" "' + $server + '" "' + $account + '" --live'
$new = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" -Argument ('--headless "' + $nodeExe + '" ' + $arguments) -WorkingDirectory $pkg
Set-ScheduledTask -TaskName $name -TaskPath '\' -Action $new | Out-Null
Enable-ScheduledTask -TaskName $name -TaskPath '\' | Out-Null
Start-ScheduledTask -TaskName $name -TaskPath '\'
Write-Host '计划任务已指向新版，并已在后台（无窗口）启动，等待 15 秒检查…'
Start-Sleep -Seconds 15
$running = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -like "*$server*")
$port = Get-NetTCPConnection -LocalPort 47321 -State Listen -ErrorAction SilentlyContinue
if ($running.Count -eq 1 -and $port) { Write-Host "新执行端运行中，进程 $($running[0].ProcessId)，端口 47321 已监听。回到网页核对执行端状态即可。" -ForegroundColor Green }
else { Write-Host "新执行端没有正常起来。请截图发给 Claude；需要退回时，把桌面的备份 $backup 导入任务计划程序。" -ForegroundColor Red }
(Get-ScheduledTask -TaskName $name -TaskPath '\').Actions[0] | Format-List Execute, Arguments
