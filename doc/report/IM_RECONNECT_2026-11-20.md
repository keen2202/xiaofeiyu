# IM 重新接入：NapCat/OneBot 恢复与 `im` 能力重授权（2026-11-20）

> 结论：DSH 运行时内的 IM 桥接已恢复 `available`（`receive/send=true`）；owner 的真实 QQ 只读命令 `task.list` 入站被接受，回信 `Task draft: accepted` 已发送并经 OneBot `get_msg` 平台回读。真正阻断回信的是**迁移实例缺少 `im` 能力**，按迁移设计用 `migration reauthorize --capabilities im` 重授权解决，无需改代码。

## 1. 起始状态

2026-11-20 两次宿主重启后，插件 `components.im` 为：

| 字段 | 值 |
|---|---|
| started | `false` |
| error | `DEPENDENCY_UNAVAILABLE` / `dsh-im host is unavailable` |
| capabilities | `status=unavailable`、`reason=host_lacks_required_capability` |

原因与现场：

- NapCat 未运行，`127.0.0.1:3000` / `3001` / `6099` 均无监听；
- 桥接只在 `runtime.start()` 启动一次，启动时 OneBot 不可达即 fail-closed，之后不重试；`refreshConfig` 也不会重启 IM；
- 迁移导入的实例 `allowedCapabilities` 只有 `core:read / core:write / platform:bilibili`；
- 旧 IM 绑定 `binding_3c1e2cda182949cab9f10857f9acbd73` 在迁移后被标为 `requiresReverification=true`，入站会被拒绝。

## 2. 恢复步骤

### 2.1 NapCat 脱离 DSH 进程树启动

本机当前没有 `explorer.exe`，11-11 使用的 `ShellExecute` 方式不可用。改用**计划任务**：

| 项 | 值 |
|---|---|
| 任务名 | `NapCat-OneBot` |
| 动作 | `cmd.exe /c "D:\Tools\NapCat\launcher-shell.bat"`（工作目录 `D:\Tools\NapCat`） |
| 触发器 | 当前用户 `AtLogOn`（`LogonType=Interactive`、`RunLevel=Limited`） |
| 设置 | `MultipleInstances=IgnoreNew`、`ExecutionTimeLimit=0` |

注册 + 立即启动由 agent 在 `danger-full-access` 下完成（Task Scheduler 的 CIM 写入被 workspace 沙箱拒绝）。进程父链是任务计划服务而不是 DSH，因此**DSH 退出/重启不会连带终止 NapCat**；下次登录也会自动拉起。

启动结果：`NapCatWinBootMain` + `QQ` 进程在会话 1 运行，`get_status` 返回 `online=true/good=true`，`get_login_info` 为 `275748387`（🐟），3000/3001/6099 监听。

### 2.2 重启 DSH 让桥接重新初始化

owner 重启 DSH 后（Web GUI 端口随之变化），插件重新执行 `runtime.start()`：

| 字段 | 值 |
|---|---|
| started | `true` |
| status | `available` |
| receive / send | `true` / `true` |
| description | `onebot-v11 qq 275748387` |
| error | `null` |

### 2.3 重新建立已验证绑定（TTY）

旧绑定仍带 `requiresReverification`，入站必拒。owner 在真实终端执行：

```powershell
node cli.mjs im bind --file .dsh-probe\napcat-binding.json --confirm
```

生成 `binding_de12cf68477d4d8d8247b0376e2cd449`（`adapterId=dsh-im`、`botAccountId=275748387`、`senderRef=2233843382`、`private:2233843382`、scopes `production.create/task.read.own/task.cancel.own`），不带待重验标记。

### 2.4 真实入站与卡点

owner 从 QQ `2233843382` 发送结构化只读命令：

```json
{"action":"task.list","input":{}}
```

| 项 | 值 |
|---|---|
| inboxKey | `im:dsh-im:275748387:private:2233843382:msg:741344183`，`status=accepted` |
| createdAt | `2026-11-20T09:32:51.513Z` |
| 账本事件 | seq 1213 `im.command.received`（action `task.list`） |
| 回信 outbox | `outbox_320a1c4d64aa4dafb934f89badebf85b`，summary `Task draft: accepted` |
| 状态 | `pending`，`attempts=0`（持续数分钟） |

**根因**：出站派发在 [effect-gateway.js](../../src/effect-gateway.js) 的 `dispatchNotification` 里调用 `_assertInstance(tx, 'im')`；实例 `allowedCapabilities` 不含 `im` 时直接抛 `FORBIDDEN`，泵每秒重试但状态永远停在 `pending`（这类错误不写 `outbox.blocked` 事件，所以只能从代码路径判断）。入站不校验该能力，因此命令能落库。

### 2.5 `im` 能力重授权（TTY）

按迁移设计（FR-MIG-008 / §25：旧权限不自动恢复）执行：

```powershell
node cli.mjs migration reauthorize migration_cd45ed32634d4aee96f80c29702c6136 --capabilities im --confirm
```

服务端门禁与本次实际校验：

1. 当前本地 owner 的新鲜人类证明（TTY 一次性短语）；
2. `migration.phase=active`、实例 `active` 且 `migrationActivation.migrationId` 匹配；
3. `recovery.phase=normal`、无匹配 hold；
4. `im.probe()` 为 `available`（OneBot HTTP + token）；
5. 至少一个通过 `imBindingFailure` 的绑定（本次即 `binding_de12cf68…`）；
6. 保护点健康（`backup_86ec8855a6c44143b4a803b19971a54d`，cutAt `09:33:18.584Z`，verifiedAt `09:36:10.180Z`）。

授权结果：

| 项 | 值 |
|---|---|
| 事件 | seq 1218 `migration.capabilities.prepared`、seq 1219 `migration.capabilities.authorized` |
| capabilities | `["core:read","core:write","im","platform:bilibili"]` |
| activationRevision | 4 |
| capabilityDecisionId | `capability_5c28de473d0e48ef81f901de1552ba36` |

## 3. 闭环证据

| 项 | 值 |
|---|---|
| outbox 状态 | `sent`，`attempts=1`，sendingAt `09:37:10.840Z`，sentAt `09:37:11.201Z` |
| 回执 | `{platform:"onebot-v11", externalId:"319519665", receivedAt:"2026-11-20T09:37:11.164Z"}` |
| 账本事件 | seq 1220 `outbox.sending`、seq 1221 `outbox.sent` |
| 平台回读 | OneBot `get_msg message_id=319519665` → `status=ok`、`post_type=message_sent`、`message_type=private`、`sub_type=friend`、`self_id=275748387`、`raw_message="Task draft: accepted"` |

宿主侧状态：`components.im.started=true / available`，`instance.activationRevision=4`，`backup=protected`，调度 `timer=true`。

## 4. 语义与边界

- **IM 不能充当人类证明**：OneBot 只提供聊天身份，`humanIdentity=unverified`；所有审批（approve）仍必须本地 TTY，IM 侧保持 fail-closed，与 2026-11-11 记录一致。
- **无发送查询/幂等**：`delivery.query=false`、`idempotent=false`；发送结果未知时不自动重投。
- 本轮只执行只读 `task.list`，**没有**产生 B 站评论、私信、投稿等真实写操作，也没有消费任何审批。
- 群聊回信策略仍为 `summary`；本轮只验证私聊。
- 旧绑定 `binding_4ad9d6b3…`（已撤销）与 `binding_3c1e2cda…`（待重验）保留在账本中，解析时被跳过；如需清理可在 TTY 执行 `im revoke`。

## 5. 复现/运维单

1. **启动 NapCat**：计划任务 `NapCat-OneBot`，或手动 `D:\Tools\NapCat\launcher-shell.bat`；必须脱离 DSH 进程树（否则 DSH 退出会连带杀掉）。
2. **确认 OneBot 在线**：`get_status` 的 `online=true`、`get_login_info` 为 `275748387`；token 由用户环境变量 `ONEBOT_ACCESS_TOKEN` 提供（取自 `D:\Tools\NapCat\.onebot-token.txt`，32 位，不写入仓库/配置）。
3. **重启 DSH**：桥接只在启动时初始化，不自动重连。
4. **补 `im` 能力**（实例缺该能力时）：`migration reauthorize <migrationId> --capabilities im --confirm`（TTY）。
5. **重建绑定**（旧绑定待重验时）：`im bind --file ... --confirm`（TTY）。
6. **验收**：QQ 发送 `{"action":"task.list","input":{}}` → 查 `inboxKeys` accepted、`outbox.sent` 回执，并用 `get_msg` 平台回读。

## 6. 未覆盖

- **IM 审批**：设计上 fail-closed，本轮未验（仍走本地 TTY approve）。
- **QQ 风控/扫码恢复**：本次快速登录成功，未复测二维码恢复路径；风控复发时需 owner 用官方客户端恢复后扫码。
- **计划任务重启存活**：NapCat 由任务计划服务启动，预期 DSH 重启不影响；尚未经历一次“DSH 退出 + 重新打开”的实际观测，下次重启时顺带确认。
- **群聊/附件/多会话**：本轮只测私聊只读命令。
