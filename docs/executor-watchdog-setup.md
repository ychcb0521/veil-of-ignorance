# 云端看门狗 executor-watchdog-v1 · 安装与开启

2026-12-07 用户选择方案 B：用自家 Supabase（pg_cron + pg_net）加 Resend 发邮件。执行端每分钟报一次心跳，云端每分钟检查一次。
不依赖网页、Vercel 或这台电脑。**只报警，不下单、不撤单。**

## 什么时候发邮件

| 情况 | 多久后报 |
| --- | --- |
| 执行端没有心跳（断电、断网、睡眠、重启、进程退出） | 超过 3 分钟 |
| 持仓的交易所止损未确认 | 超过 2 分钟 |
| 持仓「等人工」 | 超过 5 分钟 |
| 网页没联系执行端，手上有持仓（收盘确认类退出、加仓暂停） | 超过 3 分钟 |
| 币安拒绝签名请求（Key 失效、IP 白名单、权限） | 下一次心跳 |

恢复后再发一封「已恢复」。同一账号两封邮件至少间隔 5 分钟，每天最多 40 封。

## 一次性安装（用户本人操作，约 5 分钟）

1. **Resend**：已按「本站服务器发信」设置过 Resend 的，直接复用那个域名和 Key（也可另建一个只有发送权限的 Key）；没设置过的，在 resend.com 注册，验证发信域名 `veilofignorance.tech`（按它给的 DNS 记录添加），创建一个只有「发送」权限的 API Key。
2. **Supabase SQL Editor**（项目 elynuzxnvjzypjgzkemc）。
   - 先在 Database → Extensions 确认 `pg_cron`、`pg_net` 可以启用。
   - 然后把 `supabase/migrations/20261207120000_executor_watchdog.sql` 全文粘进去运行。
3. 同在 SQL Editor，开通自己的账号，并写入密钥。下面的 `<Resend Key>` 由你本人粘贴，不要发给任何人：

```sql
insert into watchdog_private.allowed_owner values ('c3499739-7004-48fb-b023-e6ed7e3e4ae3') on conflict do nothing;
select vault.create_secret('<Resend Key>', 'resend_api_key');
select vault.create_secret('无知之幕 <notify@veilofignorance.tech>', 'watchdog_mail_from');
```

4. 切换到 1048 及以后的执行端包。
5. 网页「实盘持仓」→ 本机执行端下方「云端看门狗」：填收件邮箱，点「开启」。
   - 网页随机生成令牌，只交给本机执行端；云端只存它的 SHA-256。
   - 一分钟内应显示「云端收到 …」。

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
