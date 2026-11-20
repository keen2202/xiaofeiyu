# 调度本地启用（instance enable-scheduler）与启用范围（2026-11-20）

> 性质：实现记录 + owner 执行单。**代码已实现并通过离线回归；生产实例尚未执行**——本文件列出的两条 TTY 命令需要 owner 在真实终端完成，之后重启 DSH 桌面端才会启动定时器。

## 1. 背景

2026-11-16 T12.3 路线 A 把生产账本从 Linux 迁回 Windows 后，`instance.json` 按设计保留 `schedulerDisabled: true`（SPEC FR-MIG-008：`scheduler仍关闭，需另行本地启用`）。此前代码只读取该标志，没有任何 CLI/运行时入口能把它恢复为 `false`，因此：

- 内置调度器（browse/comment/DM/diary 的定时轮次）永远不会启动；
- 把 `config.scheduler.enabled` 改成 `true` 也没有效果；
- 备份调度器是独立开关，不受影响（当前仍正常运行）。

## 2. 本次实现

| 文件 | 变更 |
|---|---|
| `src/scheduler-control.js` | 新增 `SchedulerControlService`：`preview()` / `enable()` / `reconcile()` |
| `src/index.js` | 构造并暴露 `runtime.schedulerControl`；启动修复阶段执行一次 `reconcile()` |
| `cli.mjs` | 新增 `instance enable-scheduler [--note] --confirm`；帮助与挑战绑定字段 |
| `test/scheduler-control.test.js` | 新增 9 项服务/CLI/重启集成回归 |
| `test/coordinator.test.js` | 新增“迁移标志阻止定时器、重新启用后启动”回归 |
| `doc/SPEC.md` | §17.3 命令与语义、FR-MIG-008 补充本地启用入口 |
| `doc/TASKS.md` | 修订记录、§0 补充、T10 实现状态 |

### 2.1 门禁（全部 fail-closed）

`instance enable-scheduler` 只在以下条件同时满足时才清除 `schedulerDisabled`：

1. `config.scheduler.enabled === true`（业务开关必须先开）；
2. 实例 `status === "active"`；
3. `state.migration.phase === "active"`（迁移未收尾时拒绝）；
4. `state.recovery.phase === "normal"`（恢复期拒绝）；
5. 当前本地 owner 存在、未撤销、`role=owner`、`scopes=["*"]`、非 IM 绑定主体，且 `requiresReverification !== true`；
6. `service_scheduler_<workspace>` 主体存在时不得撤销或待重验；
7. 受控 TTY 人类证明，绑定内容为 `{action:"scheduler.enable", instanceId, activationRevision, schedulerDisabled:true}`。

写入顺序：`scheduler.enable.prepared` 事件 → `instance.json`（`schedulerDisabled=false`、`schedulerEnabledAt/By`）→ `scheduler.enabled` 事件。若第三步失败或进程崩溃，`reconcile()`（宿主启动、或命令重跑时）按实例实际状态补记 `scheduler.enabled`，不会重复启用或伪造成功。

### 2.2 生效方式

`Coordinator.start()` 在启动时一次性决定是否创建定时器。因此命令返回 `restartRequired: true`；**必须重启 DSH 桌面端**（服务端插件代码与 instance 状态才会被重新加载），而不是只刷新页面。

## 3. 启用范围（本次确认）

建议的最小范围（`doc/report/scheduler-enable-2026-11-20.patch.json`）：

```json
{
  "scheduler": { "enabled": true },
  "browse": { "enabled": true },
  "diary": { "enabled": true },
  "directMessages": { "enabled": false }
}
```

理由：

- **browse**：只读浏览，6 小时间隔，受读限流；
- **diary**：本地生成，23:00；Agent 未启用时按现有本地事实生成；
- **comments**：保持现状（`enabled=true`、`mode=approval`）。当前 Agent 未启用且 `allowTemplate=false`，调度轮次不会生成新评论草稿，更不会自动发送；
- **directMessages**：当前配置为 `enabled=true`，但 DM 模块在调度轮次中**没有逐条人工审批**（只有白名单/互关/额度/冷却），一旦调度器启动就会真实发送。因此在本次启用中改为 `false`；确认要无人值守自动 DM 后再单独开启；
- **production / publishing**：保持关闭（T17.3/T12.2 真实项仍未验收）；
- **IM**：保持现状；当前宿主无 `dsh-im`，NapCat 3000/3001 未监听，调度恢复后也只会按 fail-closed 记录不可用。

如果确认要保留自动 DM，把 patch 中 `directMessages.enabled` 改为 `true` 即可；不建议在首次启用时同时打开。

## 4. 执行步骤（需要 owner 的真实终端）

在项目根目录 `D:\Workespace\xiaofeiyu` 打开 PowerShell（必须是交互式终端，不能用重定向/管道喂输入）：

```powershell
# 0) 只读检查：确认当前仍是 schedulerDisabled=true、scheduler.enabled=false
node cli.mjs status --data-dir C:\Users\22338\.dsh\dsh-bili-unified

# 1) 更新配置（需要 TTY 挑战短语），scheduler/browse/diary 打开、DM 关闭
node cli.mjs config update --file doc\report\scheduler-enable-2026-11-20.patch.json --confirm --data-dir C:\Users\22338\.dsh\dsh-bili-unified

# 2) 清除实例调度闸门（需要第二次 TTY 挑战短语）
node cli.mjs instance enable-scheduler --confirm --note "post-migration local enable" --data-dir C:\Users\22338\.dsh\dsh-bili-unified

# 3) 完全退出并重新启动 DSH 桌面端

# 4) 重启后验证
node cli.mjs status --data-dir C:\Users\22338\.dsh\dsh-bili-unified
```

验证点：

- 步骤 2 返回 `changed: true`、`schedulerDisabled: false`、`restartRequired: true`；
- 步骤 4 的 CLI 输出中 `instance.schedulerDisabled === false`，`migration.phase === "active"`；
- `configRevision` 版本比步骤 0 增加（config update 已提交）；
- 账本出现 `scheduler.enable.prepared` 与 `scheduler.enabled` 事件；
- 重启后在 DSH 内调用 `bili_unified_status`，`components.coordinator.scheduler === true`、`schedulerDisabledByInstance === false`（CLI 的 `status` 不启动调度器，其 `timer` 字段恒为 `false`，不能作为生效依据）。

## 5. 回滚

```powershell
# 将 patch 中 scheduler.enabled 改为 false（browse/diary 可一并关闭），重跑 config update 后重启
node cli.mjs config update --file doc\report\scheduler-enable-2026-11-20.patch.json --confirm --data-dir C:\Users\22338\.dsh\dsh-bili-unified
```

`instance.schedulerDisabled` 仍保持 `false`，但 `scheduler.enabled=false` 时不会创建定时器；重新开启只需再次 `config update` + 重启。若需要重新落闸，可先迁移/恢复，或由后续受控管理命令处理（本期未提供“反向关闭实例闸门”的命令）。

## 6. 测试证据（2026-11-20）

- 语法检查：`node scripts/check.mjs` → **115 文件通过**。
- 新增回归：调度入口 13 项（`scheduler-control.test.js` + `coordinator.test.js`）与 F17 字幕 URL 2 项（`bilibili.test.js`）全部通过。
- 全量（沙箱内，因官方 runner 的 IPC spawn 被拒而使用 `--test-isolation=none`）：**448 项 / 441 通过 / 5 失败 / 2 skip**。5 项失败均为既有沙箱 `spawn EPERM`（`local-execution` ×4、`publisher` ×1），2 项 skip 为 Windows 符号链接权限，与代码改动无关；改动前基线为 436 项 / 429 通过 / 5 失败 / 2 skip。
- 官方入口 `node scripts/run-tests.mjs` 仍需在完整权限终端复跑归档（DSH 沙箱禁止 Node 测试运行器的 IPC 子进程）。

## 7. 真实运行、F17 与迁移 hold 收尾（2026-11-20）

- **启用完成**：owner 于 `03:04:50Z` 提交 config（v14/v15，scheduler/browse/diary 开、DM 关），`03:05:30Z` 完成 `instance enable-scheduler`（`scheduler.enable.prepared` + `scheduler.enabled`），重启后 `components.coordinator.scheduler=true`、`schedulerDisabledByInstance=false`。
- **首轮 browse（03:09Z，trigger=scheduler）**：discovered 30、selected 0、failed 21、skipped 9；21 条失败全部为 `BILI_API_ERROR` + `subtitle retrieval failed`，候选进入 6 小时失败冷却。同日 `03:11Z` diary 重建成功（`diary_f1a6a4b6…`，revision 1）。
- **F17 根因**：B 站 `x/player/v2` 返回的 `subtitle_url` 是协议相对形式 `//aisubtitle.hdslb.com/...`；`isAllowedSubtitleUrl` 直接 `new URL(raw)`（无 base）抛异常，被当作“非允许域名”，21 条带字幕的候选全部失败。该路径此前只有 Mock 测试，未在真实平台走过。
- **修复**：新增 `normalizeSubtitleUrl`，先把 `//` 补成 `https:` 再解析，仍执行原 host 白名单（`*.bilibili.com`、`*.hdslb.com`、`*.bilivideo.com`）与 HTTPS 校验；下载使用归一化后的绝对 URL。新增 2 项回归：协议相对 URL 接受并以绝对 HTTPS 下载且不带 cookie；外域/非 HTTPS URL 在发起下载前拒绝。
- **修复验证**：用真实账号 cookie 的只读客户端探针（不写账本）对 3 个真实 BVID 取得字幕 3115 / 1131 / 1110 字符；宿主重启后已加载修复。
- **第二轮真实 browse（09:12Z，修复加载后，宿主 13:43 重启）**：discovered 30、selected **3**（`BV14uWC6bEz2` / `BV1vZs86GEgG` / `BV1TCsm61EM8`）、failed **1**（`BV1wLs465EWe`；只读复测 10,539 字符，属偶发）、skipped 20（`below_min_score` 14、`insufficient_subtitle` 5、`too_long` 1）；comments 因 `AGENT_DISABLED` 跳过，任务 partial 已结算。首轮 21 条字幕失败降至 1 条，F17 修复确认生效。
- **迁移 hold 收尾（09:17Z）**：owner 以 TTY 释放 `hold_migration_task_db1e…`、`hold_migration_task_4b52…`、`hold_migration_task_15f7…`，三条 `task.hold.released` 事件齐全；三个 failed 任务补 `finishedAt` 并 settled，`unsettled` 3→0。未执行 `task resume`：两条 DM 正文是 `hello`（且 DM 已关闭），评论正文是 `T12.1 approval-loop test`，重发只会产生测试外发。
- **并发注意**：手动 `browse --go` 在备份宿主机持锁期间会因 `state.json.lock` 5s 超时失败（`STORE_CORRUPTED: state lock is held by another owner`）；等备份 tick 结束再重试即可，不是数据损坏。

## 8. 未完成 / 边界

- 生产实例已启用并完成两轮定时 browse/diary；F17 修复已加载（宿主 13:43 重启）。
- 第二轮仅剩 1 条偶发字幕失败（`BV1wLs465EWe`，6 小时冷却至约 23:12），只读复测可正常取得字幕。
- 手动 `browse --go` 与宿主备份 capture 并发时会遇到 5s 锁超时，需错开或延长等待。
- 真实评论/DM 仍需各自审批或显式配置；DM 本次已关闭。
- T22 的带媒体 full/物理介质/真机 RTO、T17.3 生产 TTY 人类证明、T12.2 Manual/External 仍未完成，不因本次启用而改变。
