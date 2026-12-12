# 云端看门狗（实盘 `executor-watchdog-v1` + 模拟盘 `paper-watchdog-v1`）安装与开启

2026-12-07 / 2026-12-08：用自家 Supabase（`pg_cron` + `pg_net`）加 Resend 发邮件。两套看门狗共用同一个 Resend 账号、发信域名、收件邮箱和 `watchdog_private.allowed_owner` 白名单。**只报警，不下单、不撤单。**

## 什么时候发邮件

### 1. 实盘执行端看门狗（`executor-watchdog-v1`）
执行端每分钟报一次心跳，云端每分钟检查一次。不依赖网页、Vercel 或这台电脑。

| 情况 | 多久后报 |
| --- | --- |
| 执行端没有心跳（断电、断网、睡眠、重启、进程退出） | 超过 3 分钟 |
| 持仓的交易所止损未确认 | 超过 2 分钟 |
| 持仓「等人工」 | 超过 5 分钟 |
| 网页没联系执行端，手上有持仓（收盘确认类退出、加仓暂停） | 超过 3 分钟 |
| 币安拒绝签名请求（Key 失效、IP 白名单、权限） | 下一次心跳 |

### 2. 模拟盘看门狗（`paper-watchdog-v1`）
开着的网页每分钟向云端报一次心跳，云端每分钟检查一次。邮件标题带「模拟盘」，与实盘执行端区分开。

| 情况 | 多久后报 |
| --- | --- |
| 手上有模拟持仓，网页没有心跳（关网页、睡眠、卡死、断网） | 超过 5 分钟（若执行端已报失联，则合并，不再重复发模拟盘失联邮件） |
| 网页还开着，但某笔模拟持仓最后算到的分钟落后最新收盘 | 超过 3 分钟 |
| 模拟盘已判定退出或该报警，但未落账或卖出邮件未发出 | 超过 2 分钟 |

没有模拟持仓时不报网页失联。两套看门狗恢复后都会再发一封「已恢复」，同一账号各自两封邮件至少间隔 5 分钟，每天各自最多 40 封。

## 发信通道（2026-12-12 起，watchdog-mail-relay-v1）

- Vault 里同时有 `resend_api_key` 和有效的 `watchdog_mail_from`：照旧由 Supabase 直接调 Resend（direct）。
- 缺任何一项：改由本站服务器代发（relay）。数据库为每封信生成一次性令牌，POST 到 `https://www.veilofignorance.tech/api/watchdog-mail`；本站用令牌调 `watchdog_mail_claim_v1` 领取这封信（5 分钟内、只能领一次），再用 Vercel 上已配好的 `RESEND_API_KEY`、`MAIL_FROM` 发出。**不需要再往 Supabase 存 Resend 密钥。**
- 回执 `watchdog_mail_status_v1`：`transport` 为当前通道，`directConfigProblem` 是直发缺什么（仅供参考），`configProblem` 在有中转后为 null；失败时 `error` 形如 `本站中转 503：…` 或 `Resend 403`。
- 不发信也能核对：`GET https://www.veilofignorance.tech/api/watchdog-mail` 返回 `{"ready":true}` 表示本站发信配置齐全。
- 中转地址可在 Vault 用 `watchdog_relay_url` 覆盖（一般不需要）。

## 一次性安装（用户本人操作，约 5 分钟）

1. **Resend**：已按「本站服务器发信」设置过 Resend 的，直接复用那个域名和 Key（也可另建一个只有发送权限的 Key）；没设置过的，在 resend.com 注册，验证发信域名 `veilofignorance.tech`（按它给的 DNS 记录添加），创建一个只有「发送」权限的 API Key。
2. **Supabase SQL Editor**（项目 `elynuzxnvjzypjgzkemc`）。
   - 先在 Database → Extensions 确认 `pg_cron`、`pg_net` 可以启用。
   - **按顺序**把两份迁移文件全文粘进去运行（若实盘看门狗还没装，两段一起装即可）：
     1. `supabase/migrations/20261207120000_executor_watchdog.sql`
     2. `supabase/migrations/20261208120000_paper_watchdog.sql`
3. 同在 SQL Editor，开通自己的账号，并写入密钥（只写一次，两套看门狗共用）。下面的 `<Resend Key>` 由你本人粘贴，不要发给任何人：

```sql
insert into watchdog_private.allowed_owner values ('c3499739-7004-48fb-b023-e6ed7e3e4ae3') on conflict do nothing;
select vault.create_secret('<Resend Key>', 'resend_api_key');
select vault.create_secret('无知之幕 <notify@veilofignorance.tech>', 'watchdog_mail_from');
```

4. 切换到 1048 及以后的执行端包（模拟盘看门狗不改执行端，保持现状即可）。
5. 网页「实盘持仓」→ 本机执行端下方：
   - **云端看门狗**（实盘执行端）：填收件邮箱，点「开启」。网页随机生成令牌，只交给本机执行端；云端只存它的 SHA-256。一分钟内应显示「云端收到 …」。
   - **模拟盘看门狗**（默认关闭）：在「云端看门狗」下方同一区域填收件邮箱（默认复用上面的邮箱），点「开启」。一分钟内应显示「网页上报 … · 云端收到 …」。

## 检查与关闭

- 想试一封邮件：开启后关掉执行端窗口，3～4 分钟内应收到「执行端失联」。
  - 只在没有持仓时这样试。
  - 重新打开执行端后会收到「已恢复」。
- 网页面板会显示上次发信失败的原因（例如 `Resend 403` 表示域名未验证或 Key 无权限）。
- 关闭：面板点「关闭」，执行端停止上报，云端停止检查这个账号。
- 换密钥：`select vault.update_secret((select id from vault.secrets where name='resend_api_key'), '<新 Key>');`

## 兼容性

- 数据库只新增 `executor_watchdog` 表、`watchdog_private` 模式、三个函数和一个 cron 任务，不改已有对象。
- 旧执行端不认识 `watchdog-config` 命令，网页会提示先切换执行端。
- 旧网页不显示这块面板，不受影响。
- 执行端不改任何交易状态，看门狗出错只在面板显示，不影响下单和平仓。
