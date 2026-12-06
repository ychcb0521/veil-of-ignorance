# 交易所止损取最小损失参照（native-stop-tightest-v2）

## 口径

- **未勾选的方案（含全部已存模板）**：完全按 v1 原口径——首仓用开仓时冻结的止损线／静态回撤线，镜像成交后改用自由静态最大回撤线，加仓后改用最近一次加仓保底价。代码、版本清单、锁定输出均不变。
- **勾选「币安实盘止损：取最小损失参照」的方案**：执行端每次核对（约 10 秒一次）收集下列在效参照，取最高价（做多即亏损最小）：
  - 最新检查点里已确认的触碰型、只升不降／固定箱体线（含 DBL-5 卖出线，含 ATR 冗余）
  - 首仓静态回撤线（全程有效的那部分）
  - 镜像成交后的自由静态最大回撤线
  - 最近一次加仓保底价
  - 首仓阶段的开仓冻结止损线
- 只上移、不下调：新算出的价低于当前已挂的价时保持不动。
- 高于或等于买一价的参照不挂交易所（币安会拒单），这时保持原止损，由网页端监测按方案平仓。
- 需要收盘确认的线不挂交易所，仍由网页端收盘后触发。
- 条件分支方案：两个分支都勾选才生效。
- 勾选后会进入方案的冻结版本清单（`native-stop` 一项），勾选与否都不改动其他项的指纹。

## 生效条件

网页端只负责保存这个选项；真正挂止损的是本机执行端。**执行端换成含此改动的版本并重启之前，勾选了的方案仍按 v1 挂止损**（页面会给出提示）。

## 执行端更新步骤（由用户在空档操作）

前提：先决定并把 `claude/executor-new-origin`（新域名白名单）合进来，否则新打包的执行端不认 www.veilofignorance.tech。

1. 在仓库最新代码（含本改动和新域名白名单）下打包：
   `node scripts/package-usdt-handoff.mjs D:\VeilArchive\executors\<新目录>`
   记下输出的运行代码指纹。原 989 目录和当前补丁版目录都不动，便于回退。
2. 核对新包：`usdt-follow-server.mjs` 内含 `native-stop-tightest-v2`、`live-addition-v2`（见 `docs/live-addition-v2.md`）、`live-entry-v2`（见 `docs/live-entry-v2.md`）与 `veilofignorance.tech`。
3. 挑没有待处理开仓／加仓／平仓的空档，停止当前执行端进程。当前正在运行的执行端窗口（黑色 node.exe 窗口）平时只能最小化，不要点 × 或按 Ctrl+C，那样会停止实盘；只在这一步有意停止。
4. 用原账户目录在后台启动新包（默认，无窗口），在 PowerShell 里执行：

   ```powershell
   New-Item -ItemType Directory -Force D:\VeilArchive\executor-logs | Out-Null
   Start-Process conhost.exe -ArgumentList '--headless cmd.exe /c ""C:\Program Files\nodejs\node.exe" --import file:///D:/VeilArchive/executors/<新目录>/windows-preload.mjs D:\VeilArchive\executors\<新目录>\usdt-follow-server.mjs "<原账户目录>" --live >> D:\VeilArchive\executor-logs\usdt-follow.log 2>&1"'
   ```

   - 后台运行无窗口；输出写入 `D:\VeilArchive\executor-logs\usdt-follow.log`。
   - 参数整体写成一个字符串，外层多一对引号供 `cmd /c` 剥掉，Windows PowerShell 5.1 和 PowerShell 7 都按原样传递。
   - 停止：`Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -like '*usdt-follow-server.mjs*' | Select-Object ProcessId, CommandLine` 找到进程号，再 `Stop-Process -Id <进程号>`。停止前确认没有待处理开仓／加仓／平仓。
   - 不要改成计划任务的「不管用户是否登录都运行」（S4U）：那样可能读不到 DPAPI 加密的币安凭证。
   - 这种启动方式尚未在用户的 Windows 上实测；启动后必须在 www.veilofignorance.tech 确认已配对、已连接，并查看日志无报错。
   - 排查用（会出现窗口）：`node.exe --import file:///D:/VeilArchive/executors/<新目录>/windows-preload.mjs D:\VeilArchive\executors\<新目录>\usdt-follow-server.mjs <原账户目录> --live`
5. 打开 www.veilofignorance.tech 重新配对，确认已连接、持仓与挂单对账通过。
6. 回退：按第 4 步的方法停止新进程，再用同样的后台方式启动原补丁版：

   ```powershell
   Start-Process conhost.exe -ArgumentList '--headless cmd.exe /c ""C:\Program Files\nodejs\node.exe" --import file:///D:/VeilArchive/executors/989-tech/windows-preload.mjs D:\VeilArchive\executors\989-tech\usdt-follow-server.mjs "<原账户目录>" --live >> D:\VeilArchive\executor-logs\usdt-follow.log 2>&1"'
   ```

   账本里新增的 `tightest`／`source` 两个字段旧版会忽略，不影响读写。
