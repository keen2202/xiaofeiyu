# dsh-bili-unified 实施任务与验收计划

- 版本：**0.2.1-draft**
- 状态：**核心已实现；2026-11-11 审计整改通过离线验证；真实交付尚有环境缺口，唯一现行状态见 §0**
- 日期：2026-11-07（最近修订：2026-12-04）
- 修订记录：2026-11-05 按 `report/REVIEW_REPORT.md` 同步任务依赖、验收映射和共享文件编辑边界；2026-11-06 按二次复核修正引用、RPO措辞和旧编号；2026-11-07 建立 git 版本控制并推送 GitHub 远程，更新版本控制与提交步骤表述；2026-11-11 记录优先级 1–6 整改（F01–F10 修复、当前树 406 项/覆盖率复测、Linux Node 24/22 各 406 项、真实媒体、双向跨 OS 合成迁移、跨机 full 只读恢复），并提交 `d1a6e1c`（证据）与 `6ae973a`（修复）；同日另完成远程独立故障域 `protected` 账本点（`backup_8e99f036090b41008ac33566d00f4a57`）与单条真实评论（`task_ac3a25534fb34d5e9bbaaf8fc8315d84` / `op_5f916581484f4550a3d6bd9c1baf645a`，平台回读 rpid `323659699648`），见 `report/P3_REAL_ACCEPTANCE_2026-11-11.md`；同日恢复 QQ 风控并完成 DSH 内 IM 真实入站/回信闭环（`msg:542765618` → outbox `externalId=873112629`），见 `report/DSH_IM_LIVE_2026-11-11.md`；同日完成 T12.1 approve 路径真实验收（IM 草稿 → TTY approve → 评论 `rpid=323665792720` → 3 条状态回信），并修复 Windows 跨进程 `state.json` rename 竞态（`renameWithRetry`），见 `report/T12_1_IM_APPROVE_2026-11-11.md`。2026-11-12 记录授权入口/通知受众整改（`39d5065`，check 112 文件、全量 417 项 415 通过 0 失败），并在 T12.3 执行前复核中发现并修复 F11（全新目标在 imported/validated 阶段可由本地 owner 创建首个恢复点，真实 BackupService 回归），更新 T12.3 决策与执行卡 `report/T12_3_EXEC_CARD_2026-11-12.md`；以上证据不改变 GATE-0/GATE-MEM，也不代表全部真实环境验收完成。2026-11-15 owner 按单页执行 **T12.3 路线 B**：真实生产账本完成 `prepare → export → 跨机传输 → 目标 import → validate → abort`，两端 `snapshotHash` 一致（`jcs-sha256-v1:035418d4…`，74 文件 / 390033 字节，manifest SHA256 `70E50B18…`），目标能力仅 `core:read/core:write`、3 个 `failed` 任务带 migration hold、`pendingOutbox=[]`，源端回 `active` 仅留 `lastAborted`（`migration_cbe993e12ea9418da9f0740ed2e27489`）并在窗口后新建保护点 `backup_bf2a3807937346fba9b68e6fa6003abf`；执行中修复 F13（CLI 必填 flag 崩溃）、F14（`export --out` 跨卷 `EXDEV`）、F15（import 结算字段导致目标 `STORE_CORRUPTED`），证据见 `report/T12_3_ROUTE_B_RESULT_2026-11-15.md` 与 `D:\dsh-migration-20261112\evidence\`；目标 `activate`/回迁/平台重授权未执行，T12.3 仍为**部分验收**。同日完成 T11 自动化证据与独立只读审查（check 112 文件、官方 runner 424 项 422 通过 0 失败 2 skip、覆盖率行 84.59%/分支 68.57%/函数 77.38%）、T22 §19.5 覆盖审计（14 场景 10 覆盖 4 部分）与 T13 分项交付说明（`report/T13_DELIVERY_2026-11-15.md`），并新增路线 A 执行单页（`report/T12_3_ROUTE_A_RUNBOOK_2026-11-15.md`）；T11 正式人工签署、T22 四项缺口与 T12.3 路线 A 仍需 owner。2026-11-15 晚补齐：F16 修复（`migration status --data-dir` 显式报告目标账本）与 T22 四项缺口（ENOSPC、保留点媒体字节、旧 epoch 迟到回执三个测试 + `test/manual/disaster-recovery.acceptance.mjs` 演练脚本），官方 runner 428 项 426 通过 0 失败 2 skip、覆盖率行 84.51%；T22 的离线 §19.5 矩阵 14/14 覆盖，真实物理介质与真机 RPO/RTO 仍待 owner。同日另完成文档与 CLI 小缺陷同步：对齐 [SPEC §17.3](SPEC.md) 全量 CLI 命令/必填参数（补齐 `im probe/listen/status`、`migration reauthorize`、`backup record-restore`、必填 `--data-dir`/`--confirm` 及 `--scope <scope-json>` 等）与 `cli.mjs --help`，修复纯只读子命令（`im status`/`migration status`/`backup status`/`backup verify`/`recovery inspect`/`task get`）免建主、`status` 在已撤销本地 owner/`released`/`recovery.phase=readonly`/`readOnly` 态下禁止写入、`BOOLEAN_FLAGS`（`help`/`probe`/`target-stopped`）解析、`publish complete` 用法检查，并移除 `migration import` 运行时不可达死分支；新增 3 项 CLI 回归后沙箱实测 431 项 / 428 通过 / 0 失败 / 3 skip（2 项符号链接权限 + 1 项沙箱硬链接限制）。
- 2026-11-19 修订：owner 完成 T11/T13 人工核查；T12.3 收尾完成（Cookie 轮换并重验、Linux 侧清理、`dsh-bili-unified.retired-20261116` 删除）；T22 写入真实定时备份 RPO 实测数据（68.45h 观测窗口内 97 个 verified 点：94 ledger [含 93 scheduled] + 3 full；在线期调度间隔 min 11.40m / p50 16.00m / max 17.61m / avg 15.88m；含离线/断连共 96 段中 86 段 ≤ 20m、最长空窗 18.76h），并补齐 `prune` 清理 `failed` 点、同 `requestId` 失败重试退避/去重与 `status.points` 区分 `verified`/`failed`。
- 2026-11-20 修订：补齐 FR-MIG-008 的本地调度重新启用入口 `instance enable-scheduler`（新增 `src/scheduler-control.js`；要求受控 TTY owner 证明、`scheduler.enabled=true`、实例 active、migration active、recovery normal、owner 与 scheduler 主体已重验；写 `scheduler.enable.prepared`/`scheduler.enabled` 审计事件并清除 `instance.schedulerDisabled`；启动 reconcile 收尾 instance.json 与 state.json 之间的启用提交；宿主重启后生效）。新增 10 项离线回归（服务门禁/幂等/崩溃收尾/CLI TTY/协调器定时器/重启集成）；沙箱内 `--test-isolation=none` 复跑 446 项 / 439 通过 / 5 个既有 spawn EPERM / 2 个符号链接 skip。
- 2026-11-20 启用结果：owner 已执行 `config update` + `instance enable-scheduler` 并重启；`schedulerDisabled=false`、`config.scheduler.enabled=true`、`coordinator.timer=true`。首轮定时 browse 发现 30 条、选中 0、21 条因字幕 URL 被拒失败（F17）、9 条跳过（时长/字幕不足），同日 diary 重建成功。**F17 根因**：B 站返回的 `subtitle_url` 是协议相对形式 `//aisubtitle.hdslb.com/...`，`isAllowedSubtitleUrl` 用无 base 的 `new URL(raw)` 抛异常后误判为非法域名，21 条候选全部进入失败冷却。修复：`normalizeSubtitleUrl` 先补 `https:` 再解析，仍执行原 host 白名单；下载使用归一化 URL；新增 2 项回归（协议相对接受、外域/非 HTTPS 拒绝）。修复后只读客户端探针已真实取得字幕（3115/1131/1110 字符），宿主已重启加载并在 09:12Z 完成第二轮验证（见下条）；新增 2 项回归后全量 448 项 / 441 通过 / 5 个既有 spawn EPERM / 2 个符号链接 skip。
- 2026-11-20 第二轮验证与迁移 hold 收尾：09:12Z 定时 browse（修复加载后）discovered 30 / selected **3**（`BV14uWC6bEz2`、`BV1vZs86GEgG`、`BV1TCsm61EM8`）/ failed **1**（`BV1wLs465EWe`，只读复测 10539 字符，属偶发，进入 6h 冷却）/ skipped 20（below_min_score 14、insufficient_subtitle 5、too_long 1）；comments 因 `AGENT_DISABLED` 跳过，任务 partial 已结算。F17 修复确认生效（失败 21→1）。09:17Z owner 通过 TTY 释放 3 个 `hold_migration_*`（`task.hold.released`，reason=`migration close-out`）：三个 failed 任务补 `finishedAt` 并 settled，`unsettled` 3→0；**未执行 task resume**，避免重发两条 "hello" 测试私信及 "T12.1 approval-loop test" 测试评论。调度 `timer=true`、备份 `protected`。
- 2026-11-20 IM 重新接入：NapCat 改为计划任务 `NapCat-OneBot` 独立启动（本机无 `explorer.exe`，触发条件 AtLogOn + Interactive、`cmd /c launcher-shell.bat`、IgnoreNew），DSH 重启后插件 `components.im` 恢复 `started=true / available / receive+send`（`onebot-v11 qq 275748387`）。owner 在 TTY 重建绑定 `binding_de12cf68…` 后，真实 QQ 只读命令 `task.list` 入站 accepted（`msg:741344183`），但回信 outbox 停在 `pending`/`attempts=0`：迁移实例 `allowedCapabilities` 缺 `im`，`dispatchNotification` 的 `_assertInstance(tx,'im')` 直接 `FORBIDDEN`。owner 按设计执行 `migration reauthorize migration_cd45ed… --capabilities im --confirm`（新增 `migration.capabilities.prepared/authorized`，`activationRevision=4`、capabilities 含 `im`、decision `capability_5c28de…`），随后 outbox `sent`（`externalId=319519665`，`outbox.sending/sent` seq 1220/1221），OneBot `get_msg` 回读 `message_sent/private/friend`、文本 `Task draft: accepted`。IM 仍 `humanIdentity=unverified`，审批保持 fail-closed，本轮无任何 B 站真实写操作。详见 [IM 重新接入记录](report/IM_RECONNECT_2026-11-20.md)。
- 收尾复核（2026-11-12）：归档含最终授权加固的 Linux 双版本日志；区分其与后续原子写修复的代码范围；当前 `3457f28` Windows 408 项 / 405 通过 / 0 失败 / 3 环境跳过，语法 112 文件通过；按后续验收记录同步当前缺口。
- 后续整改（2026-11-12）：补齐命令当前权限、IM 待重验、通知受众及仅 IM 迁移重验路径；`3457f28` 加本轮改动共 417 项 / 414 通过 / 0 失败 / 3 环境跳过，语法 112 文件通过，详见 [授权整改报告](report/AUTHORITY_FOLLOWUP_2026-11-12.md)。
- 项目根目录：`D:/Workespace/xiaofeiyu`
- 版本控制：git 仓库（默认分支 `main`），远程 `origin` 为 `git@github.com:keen2202/xiaofeiyu.git`；基线提交 `ce38d5a`；2026-11-11 整改提交 `d1a6e1c`、`6ae973a`。
- 基线：`DESIGN.md`、`SPEC.md` 的 0.2.1-draft；普通业务配置参考既有 `config.example.json`，规范验收统一对照 SPEC §19。
- 历史轮次：此前已将账本 v3、可信备份及灾备建议拆为任务与验收；2026-11-05 本轮依据复核报告同步修订 DESIGN/SPEC/TASKS 和两份历史摘要，不修改 config、package、代码或权限，当时尚未建立 git 仓库、未做提交（2026-11-07 已建立仓库并提交基线）。下文任务描述保留计划与验收要求；当前实现见 §0。BackupPolicy 已作为独立本地策略接线，不属于普通 config.example.json。
- 当前规范范围：一个轻核心＋可选平台/IM/执行适配器＋ArtifactStore；独立真实视频生产；同插件兼容 schema 停机迁移；分层可信备份、只读灾备及证据驱动的分 scope 解冻。保留上一版42条新增需求，本次加10条，共52条逐项映射；不是微服务、旧插件导入、远程 worker 或自动接管。
- 2026-11-20～21 记忆与对话规划/离线实现同步：根据用户已确认的“伙伴＋助手＋独立角色同时具备”方向，§9 扩展了经历组织、未完事项、情感与角色成长、分类保留、检索、实施阶段和验收场景；同时在工作区先行完成了默认关闭（`memory.enabled=false`、`conversation.enabled=false`）的三层版本化记忆（`src/memory.js`）与实时自主对话（`src/modules/conversation.js`）离线实现、安全审计加固及 SPEC §28 回写。不保存原始对话、不升级账本大版本（保持 `stateVersion=3`），GATE-MEM 正式审核签署及生产环境启用门槛依然保留，见 §0、§1 与 §10.7。
- 2026-12-02～04 DeepSeek 语音能力离线实现与审计加固同步：在工作区完成默认关闭的 DeepSeek 官方 TTS/ASR（`src/speech.js`、`src/modules/speech.js`，导出 `./speech`）、QQ/OneBot IM 语音收发（`im.voice.*`）与视频生产付费配音（`providerRefs.voice` / `deepseek-tts`）离线实现，完成流式超时/上限、WAV 解析、并发配额与恢复冻结、OneBot 音频 URL 防 SSRF、发送前 `not_sent` 语义、以及双付费阶段审批原子复验与 Operation 落盘防重等安全加固，并回写 DESIGN/SPEC §29 与本节 §0/§10.8。真实 DeepSeek 语音 API 联网验收脚本 `scripts/acceptance/deepseek-speech.mjs` 仅手动 `--go` 触发，不替代任何既有门禁。

## 0. 唯一现行实施与验收状态（2026-12-04）

本节取代下文计划标签和 §10 历史实施状态。修复基线为 `0cfb4ae` + 本轮工作区改动，工作区已于 2026-11-11 提交为 `d1a6e1c`（审计/验收证据）与 `6ae973a`（F01–F10 修复及契约/文档同步）；完整变更和复核证据见 [本轮整改报告](report/PRIORITY_FIXES_2026-11-11.md)。历史审计保留作为修复前证据，不重写探针结果。离线通过与真实验收分开计算，不宣称全部交付。

| 任务 | 当前实现 | 当前验收与剩余条件 |
|---|---|---|
| T00/T01 | 基础工程、文档已有 | 文档持续同步；记忆三重角色方向已确认，三层记忆与自主对话已在工作区离线实现并默认关闭，GATE-MEM 正式签署与生产启用另行决定 |
| T02/T14 | 存储/配置/身份/副作用边界已实现，F01/F03/F09/F10 及命令入口/通知受众检查已整改 | 离线回归；主体撤销、绑定撤销、命令锁后/重放再授权、服务调度、配置恢复覆盖 |
| T03/T05 | B 站读取/浏览已实现，本轮修复 F02/F04 | 真实 client+adapter+Browse 的 Mock 网络组合；非真实在线验收 |
| T04/T08 | 可选 Agent/日记已实现；新增默认关闭的 DeepSeek TTS/ASR 模块（`src/speech.js`、`src/modules/speech.js`） | 离线通过（含音频校验、配额串行化、隐私脱敏与恢复冻结）；商业 LLM 及 DeepSeek 语音 API 真实联网验收未实测（手动脚本 `scripts/acceptance/deepseek-speech.mjs --go`） |
| T06/T07 | 评论与 DM 已实现 | DM 单条真实成功；2026-11-11 评论 2 条真实成功（含 IM approve，均平台回读确认）；DM 旧记录同盘保护不满足 FR-DR-002，新保护点已改为远程独立域 |
| T09 | Manual/External 已实现 | 离线回归；真实投稿未验收 |
| T10 | CLI/HTTP/宿主及调度已接线 | 本轮补能力重验 CLI；真实 DSH 挂载有历史证据，长期组合待验收 |
| T11/T19 | 静态检查、回归、轻量依赖检查已实现；2026-11-15 官方 runner 归档 428 项 426 通过 0 失败 2 skip（覆盖率行 84.51%/分支 68.38%/函数 77.58%）；同日文档与 CLI 小缺陷同步后新增 3 项 CLI 回归，沙箱复跑 **431 项 / 428 通过 / 0 失败 / 3 skip**（syntax check 113 文件）；**owner 已完成人工核查（2026-11-19）** | 独立只读审查无新 P1（`report/T13_DELIVERY_2026-11-15.md` §2–§3）；T17.3 与 T22 真实项仍未完成 |
| T12.1/T16 | IM 契约与桥接已实现；DSH 内 bridge 已启动；approve 路径已验 | 2026-11-11：DSH 运行时真实入站 `msg:542765618` → 只读命令 → outbox `externalId=873112629`；另经 IM 创建草稿 → `task resume` 重签审批 → TTY `approve --go` → 真实评论 `rpid=323665792720`（`op_b6f79d169db9490f80b719abf90a788f` confirmed）→ 三条状态回信（65359317 / 2036901350 / 128067712）。CLI 假失败 `EPERM rename` 已修复（rename 重试）。QQ 恢复需 NapCat 脱离 DSH 进程树启动。**2026-11-20 重新接入**：NapCat 由计划任务 `NapCat-OneBot` 独立常驻；DSH 重启后 `components.im` 恢复 `available`；TTY 重建绑定 `binding_de12cf68…` 后只读命令 `task.list` 入站/回信闭环（`msg:741344183` → `externalId=319519665`），关键修复是 `migration reauthorize --capabilities im` 给迁移实例补授 `im` 能力（`activationRevision=4`）；IM 审批仍 fail-closed，见 [记录](report/IM_RECONNECT_2026-11-20.md) |
| T12.2 | DM 单动作 + 评论两次真实写入 | DM 1 条；评论 2 条真实写入（`task_ac3a…`/`op_5f91…`/rpid 323659699648；`task_5d7b…`/`op_b6f7…`/rpid 323665792720，第二条经 IM approve，均平台回读）；Manual/External 仍未实测；独立保护点 backup_8e99… / backup_d70d… |
| T12.3 | 跨系统迁移实现已有；**路线 A 已于 2026-11-16 完成（PASS）**；X1/COS 目的地已确认 | 合成数据双向交接/重启通过；**真实生产账本路线 B 部分验收通过**：`prepare→export→传输→目标 import→validate→abort` 完成，两端 snapshotHash `035418d4…`（74 文件 / 390033 字节，manifest `70E50B18…`），目标 `capabilities=["core:read","core:write"]`、`blocked=[]`、3 个 failed 任务带 migration hold，源端回 active 仅留 lastAborted 并在窗口后补点 `backup_bf2a3807…`，详见 `report/T12_3_ROUTE_B_RESULT_2026-11-15.md`；执行中修复 F13/F14/F15（CLI 必填 flag、跨卷 export、import 结算字段）。目标 `activate`/回迁/平台重授权已于 2026-11-16 全部完成（路线 A，见下条与 `report/T12_3_ROUTE_A_RESULT_2026-11-16.md`）；路线 A 目标侧独立目的地 **X1**（COS 独立前缀 `/cos-backup/dsh-bili-backups`）探针通过、policy 模板已备（`report/COS_BUCKET_PROBE_2026-11-12.md`） |
| T13 | 有限范围交付说明已更新（2026-11-15：逐项 PASS/PARTIAL/BLOCKED、T11 证据、T22 覆盖审计）；**owner 已核查（2026-11-19）** | `report/T13_DELIVERY_2026-11-15.md`；不等同全功能签署 |
| T15 | Artifact 已实现 | Linux 406 项零跳过，软/硬链接防护执行通过；Windows 系统权限不变 |
| T17.1/T17.2 | 本地固定阶段执行与验证已实现；已接入可选 `providerRefs.voice`（`deepseek-tts`）付费配音 Provider 与审批/Operation 防重加固 | 离线回归通过；真实 DeepSeek 语音生产配音未联网实测 |
| T17.3 | 真实媒体验收脚本已有 | Linux ffmpeg/ffprobe 6.1.1 真实两组成片/封面及解码/hash 通过；使用测试 human verifier |
| T18 | 停机迁移及业务能力重验已实现，本轮修复 F05 | 双目录 CLI/runtime、崩溃阻断、hold/新审批回归；真实双向跨 OS 数据交接通过 |
| T20/T21 | 分层备份、只读恢复、证据解冻已实现，本轮修复 F01/F06 | 离线故障注入+2026-11-11 owner 核验的远程独立故障域已建立并验证 protected 账本点（backup_8e99…，远端 index）；持续 RPO/RTO、媒体 full 与介质损坏演练待 T22 |
| T22 | 隔离灾备组合测试已有 | 跨机 full 只读恢复通过（38ms/小样本，cut 到故障 17分24.370秒）；独立故障域已由远程主机提供（用于 protected 点）；**§19.5 离线矩阵 14/14 覆盖**（2026-11-15 补 ENOSPC、保留点媒体字节、旧 epoch 迟到回执测试 + 隔离演练脚本），见 `report/T13_DELIVERY_2026-11-15.md` §4；**2026-11-16～2026-11-19 定时备份真机 RPO 实测**：观测窗口 `2026-11-16T12:39:27Z`～`2026-11-19T09:06:44Z`（68.45h）共 97 个 verified 点（94 ledger [含 93 scheduled + 1 bootstrap] + 3 scheduled full，见 T22 节详细分位数；至 `09:22:44Z` 增至 98 个 / 远端 `index.json` 含历史共 105 个）；在线连续运行期 scheduled-ledger 间隔（n=83）min 11.40m / p50 16.00m / max 17.61m / avg 15.88m（全部 ≤ 20m SLA），全量 96 段间隔 86/96（89.6%）≤ 20m、宿主离线最长空窗 18.76h（1125.68m），3 个 full 点（无媒体字节）间隔 24.69h / 34.15h；SMB 断连窗口曾产生 212 个历史 failed 点，代码已补齐 `prune` 清理 `failed` 点、同 `requestId` 退避/去重与 `status.points` 区分 `verified`/`failed`；真实物理介质、带媒体 full 与真机 RTO 仍待 owner |

优先级 1–4：代码修复及规范同步。优先级 5：Linux Node 24/22 整改回归各 406 项通过，真实媒体、合成数据双向迁移和一次跨机 full 只读恢复通过；后续已有 owner 独立故障域核验、protected 账本点、评论及 IM approve 单次真实证据。长期 RPO/RTO、Manual/External 投稿与生产 TTY 媒体验收仍未完成。优先级 6：2026-11-20～21 已在工作区完成默认关闭的三层版本化记忆（`src/memory.js`）与实时自主对话（`src/modules/conversation.js`）离线实现及安全加固，不保存原始对话、不升级账本大版本；正式 GATE-MEM 审核签署及生产启用仍待 owner 决定。

最新代码树复测（2026-12-04，Windows Node v24.18.0，含自主对话、三层记忆、DeepSeek 语音 TTS/ASR、IM 语音、生产付费配音及本轮安全/一致性加固）：`node scripts/check.mjs` **126 文件全部通过**；`node scripts/run-tests.mjs` **485 项 / 482 通过 / 0 失败 / 3 skip**（2 项 Windows 符号链接权限、1 项沙箱硬链接限制）。历史 2026-11-21（119 文件 / 471 项 / 468 通过 / 3 skip）、2026-11-12 归档（[语法检查](report/authority-followup-check-2026-11-12.txt) 112 文件、[全量测试](report/authority-followup-tests-2026-11-12.txt) 417 项 / 414 通过 / 0 失败 / 3 skip）及 [408 项基线日志](report/priority-final-tests-2026-11-12.txt) 保留作为历史记录；本轮未修改系统权限。

Linux Node v24.14.0 与 v22.23.4 的最终 406 项日志现已归档，均零 skip，**包含**当时最后的旧任务授权绑定加固，但早于 `3bef4cd` 原子写修复、授权入口整改及 2026-11-20～12-04 新增模块，不能称作当前 485 项树的 Linux 全量测试。真实 ffmpeg/ffprobe 媒体、Windows→Linux→Windows 合成交接和一次跨机 full 只读恢复见 [结构化证据](report/priority-linux-acceptance-2026-11-11.json)。历史 `6ae973a` 后 Windows 406 项 / 404 通过 / 2 skip，以及行 84.01% / 分支 67.78% / 函数 77.04% 覆盖率保留为当时记录，未作为当前树覆盖率。

**2026-11-20 补充（调度本地启用）**：FR-MIG-008 的“另行本地启用”入口已实现为 `instance enable-scheduler`（[scheduler-control.js](../src/scheduler-control.js)），门禁与审计语义见 SPEC §17.3/§25.4，离线回归 10 项通过。**生产实例已启用**：owner 于 2026-11-20T03:04Z 提交配置（scheduler/browse/diary 开、DM 关）、03:05Z 完成 `instance enable-scheduler`，重启后 `coordinator.scheduler=true`、`schedulerDisabled=false`；首轮 browse 因 F17（协议相对字幕 URL 被误拒）21 条失败，修复并重启加载后第二轮降至 selected 3 / failed 1（偶发），迁移 hold 已于 09:17Z 全部释放、`unsettled=0`，备份 `protected`。详见 [runbook](report/SCHEDULER_ENABLE_2026-11-20.md)。

**2026-11-21 补充（自主对话与三层记忆离线实现及安全加固）**：`src/memory.js` 与 `src/modules/conversation.js` 已完成默认关闭的离线实现与全量审计加固（见 SPEC §28 与 §10.7），新增导出 `./memory` 与 `./conversation`；未在真实生产环境开启，不替代 GATE-MEM 正式审核签署。

**2026-12-04 补充（DeepSeek 语音 TTS/ASR、IM 语音与生产配音离线实现及审计加固）**：`src/speech.js` 与 `src/modules/speech.js` 已完成默认关闭的离线实现、IM 语音收发与生产付费配音接线及全量审计加固（见 SPEC §29 与 §10.8），新增导出 `./speech`、HTTP `/speech/tts|asr`、DSH 工具 `bili_unified_tts|asr` 与 CLI `speech status|tts|asr`；默认启动零导入、零网络、零 `ffmpeg` 探测，真实 DeepSeek 语音 API 验收仍需手动显式运行 `scripts/acceptance/deepseek-speech.mjs --go`。

## 1. 审核门与完成口径

### GATE-0：批准修订基线后才能实施

- [ ] 审核 DESIGN D-01～D-20、R-01～R-15，以及 SPEC §20 的对应决策。
- [ ] 核对 SPEC 保留的 §1～20 与 §21 公共/平台、§22 身份审批 IM、§23 Artifact、§24 Production/Execution、§25 Migration、§26 轻量加载、完整 §27 可信备份恢复及 §19.5 故障验收。
- [ ] 核对配置默认值、三级 dryRun、账本v3/historyEpoch、人工审批、费用/额度分桶、停机交接、独立BackupPolicy/故障域、RecoveryHold与52条验收映射；15分钟账本间隔、20分钟最大恢复点年龄、24小时媒体覆盖目标及条件化60分钟只读RTO均为待测设计目标。
- [ ] 复核第 8 节已统一的跨文档口径；没有批准前不得自行更改权限、回滚或账本语义。
- [ ] 用户明确批准 **0.2.1-draft 修订稿**（有条件批准须明确可执行范围），才可启动相应 PENDING 项。

**历史审阅状态：GATE-0 尚未正式签署；用户已授权本工作区实现及本轮按优先级 1–6 整改，继续执行此范围，无需重新请求编码许可。** 不再询问是否选择停机迁移/远程执行、是否引入独立生产等已确认方向。修订方向确认不是 GATE-0 解除，也不是对真实平台写入、IM 发消息、运行媒体工具的授权。

### GATE-MEM：记忆规划单独审核

- [x] 用户已确认伙伴、助手、独立角色同时具备，并要求将方案写入文档；§9 已按此方向整理，无需重新选择角色定位。
- [ ] 审核 §9 的来源分层、经历与未完事项、情感及角色变化、版本化与纠错、分类保留、跨备份恢复的撤回一致性、检索与私有边界、实施阶段和验收场景；待定机制见 §9.7。
- [ ] 正式批准后方可决定生产启用策略与新增独立实施任务签署；未批准前保持默认关闭（`memory.enabled=false`、`memory.allowRawTranscript=false`），不升级账本大版本（仍为 `stateVersion=3`）、不保存原始对话、不占用 D/R 编号。

**当前：角色方向已确认，三层版本化记忆离线实现与安全加固已在工作区完成并默认关闭（2026-11-20～21，见 SPEC §28 与 §10.7）；GATE-MEM 正式审核签署及生产开启审批仍待完成。** GATE-0 批准不自动授予记忆生产启用许可；无论是否批准，记忆都不产生授权、不替代人工审批挑战，也不绕过 dryRun、额度、迁移栅栏或恢复门禁。

### 状态与分项交付

- `DONE`：该工作项的明确产出与验收均完成；文档/研究项只表示文档/研究完成，不能推导代码完成。
- `PENDING`：未开始；全部实施项继承 GATE-0 和列出的前置依赖。
- `BLOCKED`：已知缺少审核、宿主/工具、身份保证或授权条件；须记录原因、受影响能力和解除条件，不静默替换为 Mock。
- `IN_PROGRESS`：仅在获批后开始工作且验收未完成时使用；本修订稿没有代码项处于此状态。
- `DEFERRED`：只可由用户批准移出本期；本期必需能力不能因环境缺失自行移走。

代码验收、真实本地媒体、IM 契约、真实 IM、平台真实写入、双目录迁移、隔离灾备演练、物理故障域/介质耐久性、真实跨 OS 分开报告。T11 必须在 T10、T22 等全部明示依赖完成后才可验收；T13 不能用文档交付或 Mock 通过宣称全功能交付。真实 IM 条件未满足只阻塞该接入，不阻塞核心、本地生产或离线迁移/灾备测试。

## 2. 实施顺序与统一工作方式

### 2.1 无环阶段图

保留 T00～T19 及所有子项 ID，新增 T20～T22；**编号不代表执行顺序**。聚合项完成取决于子项，后续任务可只依赖明确的离线子项。下图为阶段摘要，各项的“依赖”字段为完整依赖清单；其中“正向/基础/完整”的条件式依赖以文中语义为准，只有完整验收条件全部满足才可标记对应任务 DONE。

```text
GATE-0
  └─ T02 核心状态/配置/epoch归档
       └─ T14 公共契约/身份/审批/CommandService/EffectGateway
            ├─ T03 B站协议 ─ T05 Browse ─ T06 Comments / T07 DM
            ├─ T04 可选 Agent ─ T08 Diary（另需 T02/T14）
            ├─ T15 Artifact ─ T17.1 Local Execution ─ T17.2 Production
            │                                      └─ T17.3 真实本地媒体验收
            └─ T16.1 IM契约/outbox ─ T16.2 宿主只读探测与真实绑定

T02 + T14 + T15 ─ T20 备份/保护健康 ─ T21 独立只读灾备/核查/解冻
T03 + T15 ─ T09 Publishing（不依赖生产Runner或ProductionTask）
T08 + T09 + T15 + T16.1 + T17.2 ─ T18 正向停机迁移（注入保护门禁）
T20 ─ T18 真实 prepare/activate；T21 ─ T18 恢复感知激活/回滚及完整验收
T05～T09 + T16.1 + T17.2 + T18正向 ─ T10 Coordinator/DSH/CLI基础接线（注入备份/恢复门禁）
T20 + T21 + T18完整 ─ T10 完整门禁接线
T20 + T21 + T18 + T10 ─ T22 灾备集成与隔离演练
T10 + T22 ─ T19 轻量与跨模块验收
T19 + T22 + T17.3 ─ T11 全量测试/审查
T11 + T16.2 + 独立IM授权及保护条件 ─ T12.1 真实IM闭环
T11 + 独立平台授权及保护条件 ─ T12.2 真实B站/External
T11 + 两系统环境 ─ T12.3 真实跨OS迁移
T11 ─ T13 分项交付（显式依赖并汇总 T12.1/T12.2/T12.3/T22 的通过/阻塞/未实测证据）
```

T06 另依赖 T04；T07 不依赖 Agent。T14 承担通用 Operation/预算与门禁接口，T03 只补 B 站协议/策略；T17.1～T17.3 不依赖 T03、Cookie、Browse、IM 或商业服务，T09 也不依赖生产Runner/ProductionTask。T14 可注入备份健康/恢复门禁测试替身，但实际服务缺失或未配置时受保护派发默认 fail-closed，不能把替身注册为生产服务；不反向依赖 T20/T21。T20/T21 复用通用快照、提交屏障、Artifact和身份接口，单元测试注入日记/执行/outbox参与者，不依赖完整迁移、业务模块或DSH壳；T18/T10负责后续接入，T22验证真实模块组合。T16.1 使用注入的 CommandService，不依赖 T10；T10 不依赖 T16.2 的真实宿主条件，避免循环。

**共享文件编辑边界**：先完成 T14 在 `contracts.js/identity.js/effect-gateway.js` 中的公共类型、principal/capability 与上下文基座；T04 只在 contracts 的 Provider 类型区追加定义，T20 只在备份/恢复类型区追加定义。T03 仅在 rate-limiter 增加 B 站策略，不覆盖 T14 的通用分桶。T16.1 的 outbox 上下文和 T21 的恢复检查分别置于独立导出/区段，按 T14 → T16.1/T21 → T10 的顺序集成；禁止并行整文件重写或搬动既有导出。

### 2.2 每项统一执行步骤（仅获批后）

下列目标文件均相对于上述绝对项目根目录，实施前先确认已有文件并优先编辑；只创建任务必需文件。

1. 在该项指定测试文件逐条写验收场景，先运行并记录预期失败，确认失败不是路径/语法错误造成。
2. 实现使场景通过的最小代码；所有适配器使用注入接口，不复制权限、账本或调度逻辑。
3. 重跑该项测试与相关回归；修复失败，不使用 skip 或 Mock 掩盖本来要求真实验证的能力。
4. 记录测试命令、结果、限制及阻塞原因，满足全部本项条件再改状态。
5. 按工作项边界提交并推送：项目已纳入 git 版本控制（`main` 分支，`origin` 为 `git@github.com:keen2202/xiaofeiyu.git`）。每个工作项使用可追溯的独立提交，提交信息注明任务/FR 编号及测试结果；推送前确认不包含 Cookie、密钥、真实数据目录或未脱敏证据。

单元/集成测试只用临时目录、固定时钟、测试主体和 Mock 网络；任何意外真实网络请求直接失败。普通自动测试使用假执行器，真实媒体仅走显式本地验收；真实 IM/平台测试必须独立授权。测试身份只证明权限逻辑，不能作为生产环境人类身份已验证的证据。

## 3. 工作项

### T00：参考源码分析【验收要求；现状见 §0】

**依赖**：无。

**目标文件**：`DESIGN.md` §3～5（历史研究产出，不在本轮修改）。

**工作/产出**：已分析 scroll、whale、dafeiyu、feiyu 的接口、依赖、冲突与复用边界；固定源码快照 `4af9839 / 8b0009f / 4458ec2 / c1b6916`。历史 DONE 保留，不代表统一核心已实现。

**验收**：上述章节保留源码来源、证据、缺口和不采用范围，不运行参考项目安装脚本。

### T01：设计与规范修订稿【验收要求；现状见 §0】

**依赖**：T00。

**目标文件**：`DESIGN.md`、`SPEC.md`、`TASKS.md` 及 `report/DESIGN_REVIEW_SUMMARY.md`、`report/SESSION_SUMMARY.md`；`config.example.json`、`package.json`、`cordis.patch.yml` 保持既有草案，不在本轮改动。

**工作**：在历史 0.2.1-draft 基线上按复核报告补齐安全闸门、状态机、字段/接口契约、迁移与恢复闭环、任务追溯及历史文档标识；保留42条原新增FR和10条FR-DR，不改变既有功能范围，明确默认禁发、真实生产、IM、迁移及灾备交付边界。

**验收**：本任务表已编制，但用户审核未完成；D/R 编号齐全，52条新增 FR 有具体工作、SPEC 章节和计划测试。第 8 节记录确定规则与静态检查口径；T01 DONE 只表示文档草案工作完成，不表示已接线、测试通过或解除 GATE-0。

### T02：核心配置、稳定身份存储、Task 与事件归档【验收要求；现状见 §0】

**依赖**：GATE-0。

**目标文件**：`src/errors.js`、`src/utils.js`、`src/config.js`、`src/credentials.js`、`src/store.js`、`src/task-manager.js`、`src/event-journal.js`；`test/config.test.js`、`test/credentials.test.js`、`test/store.test.js`、`test/task-manager.test.js`、`test/event-journal.test.js`。

**工作**

1. 结构化错误、稳定序列化/hash、安全 JSON、IANA 时区；按 SPEC §4 配置优先级深合并，保留 0、拒绝未知安全键、递归脱敏、原子更新和统一 config revision。
2. 按 §5 保存秘密引用与 credentialRevision；账号键为 whoami 核验后的 `platform + accountId`（B 站 MID 十进制字符串），不是 Cookie hash。以注入的验证接口测试身份，实际 B 站调用由 T03 提供；稳定 workspaceId 支持 activeAccountRef=null 的首次无 Cookie 运行。
3. 同 MID 换 Cookie 复用 quota/businessKeys/unknown；核验失败/owner 或声称 MID 不一致暂停平台写，不删账本。经明确流程换不同账号分区隔离，既有 Operation 固定原账号与凭据版本。
4. 实施真实 `version=3` 账本及historyEpoch/configRevision/recovery={id,phase,revision,holds}、RecoveryHold持久结构；instance.json 记录 bootstrapComplete/activationRevision/allowedCapabilities，首次空目录 bootstrap 与 state 同事务，已有初始化标记或归档而 state 缺失必须返回 RECOVERY_REQUIRED。`schemaVersion=1` 配置/接口与manifest分域，迁移/备份manifest显式stateVersion=3/configRevision/timeZone。旧v1/v2、未知或只改版本号的伪v3拒绝，不提供自动升级器。跨进程 `wx` 锁、属主启动标识/leaseToken/PID 校验、每次事务重读；写入flush并按系统能力同步目录，不把rename当跨文件事务或断电零丢失，不在锁内等待网络/渲染。
5. 持久 Task、请求/永久业务键、审批/outbox/Artifact/Execution 索引基础；保留 pendingOperationIds、holds[]、isSettled、executionActive、cancelRequestedAt与恢复hold/证据引用。按 SPEC §10 白名单实现状态迁移和字段组合矩阵，覆盖 waiting_approval/awaiting_manual/unknown/interrupted/running/partial/failed/cancelled；partial/failed 含 unknown 或待人工仍未结算，原 Task 批准/resolve/resume 回流，不因显示终态清理，恢复hold不能被普通resume/resolve解除。
6. 业务变更、epoch内递增seq、全局唯一eventId、journalPending 与 outbox 意图同事务；appendEvent 仅允许在 transaction 回调内随 draft 一次提交。归档目录/索引为 `journal/<historyEpoch>/<startSeq>-<endSeq>-<hash>.json`，flush/rename后登记摘要再清pending。所有游标、日记截止点、检查点带(epoch,seq)，禁止跨epoch裸seq比较/覆盖。2000仅热缓存上限，500 Task/5000 Operation清理不动未结算引用、永久键及恢复证据；归档积压暂停接纳而非删事实，元数据80MiB预警、100MiB停止新业务，只允许保留永久引用的压缩/归档和恢复收尾。
7. 纯普通同机重启只在历史完整且可证明属主消失时将无dispatchAt的reserved转cancelled，有派发边界转unknown，均不自动重放。从备份恢复优先T21：损坏/误删已初始化账本不置空、不自动选旧点续写；新建workspace与损坏恢复须区分，旧reserved/queued/审批可能已在cut后执行，不能推定not_sent。
8. 提供通用短checkpointFence、提交参与者/引用固定和恢复元数据接口供T20/T21使用；普通重启及正常迁移保持epoch，灾备新epoch保留父恢复点/旧分支。事件归档仅事实投影，不作为完整WAL重建全部账本。

**先写失败测试与验收**

- SPEC §4～6、§10、§18、§19.1/19.2：0 值、非法布尔/时区/版本、配置失败零写入；SPEC §18 每个错误码均有构造与序列化测试；示例 JSON 与默认配置深比较一致，默认所有业务开关/外发关闭，平台声明不触发登录。
- 两进程竞争不能覆盖/双预留；活锁属主、PID 复用不明不抢锁；损坏状态拒绝写，不重置为空账本。
- 无 Cookie 可建 workspace Task；同 MID 凭据轮换后额度、unknown、防重不变，跨 MID 不串用。
- 注入状态提交前后、归档 rename 前后崩溃；凭eventId及(epoch,seq)去重。插入超过2000事件仍完整读事实；缺段、摘要错、同epoch seq冲突拒绝重建/激活；不同epoch同seq的段/游标/日记/检查点互不覆盖，旧裸seq不能重用为新历史水位。
- 按 SPEC §10 白名单逐对测试 Task 合法/非法迁移及 `status/isSettled/executionActive/finishedAt` 组合；Operation 压缩后永久键仍防重；partial/failed 含 unknown、等待审批/人工、未决 outbox 依赖的 Task 归属/权限索引不被清理，通知不改变业务结算；父子 Task 未决状态正确汇总，恢复不自动重放。
- 单事件 payload 超64KiB须转受管引用而非静默截断；journalPending达10000条阻止新业务但允许收尾与归档恢复，不丢事实。
- 同一reserved样本分别走完整历史普通重启与旧备份恢复：前者满足属主证据才cancelled，后者保留待核查/RecoveryHold；缺主state不误判首次运行。v2/仅改version的假v3、丢epoch/hold及仅事件摘要重建均失败；损坏原件不改动，恢复分支另由T21验证。

### T14：公共契约、身份/审批及副作用网关基础【验收要求；现状见 §0】

**依赖**：T02。

**目标文件**：`src/contracts.js`、`src/identity.js`、`src/approval.js`、`src/command-service.js`、`src/effect-gateway.js`、`src/rate-limiter.js`、`src/adapters/registry.js`；`test/contracts.test.js`、`test/identity.test.js`、`test/approval.test.js`、`test/command-service.test.js`、`test/effect-gateway.test.js`、`test/rate-limiter.test.js`、`test/helpers/mock-platforms.js`。

**工作**

1. 定义 RequestEnvelope、AccountRef/ContentRef/Receipt、PlatformAdapter、ChannelAdapter、ExecutionBackend 和 ArtifactRef 契约；schemaVersion、公共 extensions 与平台数据边界按获批 SPEC §21 固定，公共核心不解析 BV/aid/cid/tid。
2. 核心绑定可信 workspace/principal/sourceKind；规范 inputHash 覆盖素材摘要、目标、规格、profile/Provider 版本和费用上限。请求键 `workspace+principal+action+requestId` 同参复用、异参冲突，accepted 仅在持久事务完成后返回；请求防重不能替代永久业务防重。
3. 轻量声明式能力注册：逐能力 supported/reason/limits；X/抖音/remote 仅测试替身，正式调用返回 CAPABILITY_UNSUPPORTED，不注册 SDK 或自动降级。
4. 主体与平台账号分开、scope/所有者/会话 ACL、默认空权限、本地绑定/撤销接口；验证本地交互人类上下文或宿主人类证明的接入方式，`--confirm`、body 身份、同 OS 进程、模型文本本身都不是人类证明。不声称能抵抗同 OS 账号任意代码执行。
5. ApprovalService 挑战绑定 task/action/inputHash/revision/principal/nonceHash/expires；同决定幂等、冲突拒绝，过期/改参/撤权/迁机失效，干跑不消费 go 授权。批准在事务中回流原 Task；生产/发布审批隔离，auto 只记显式 policy，不伪造人类审批。
6. 将原 T03 通用 Operation 提前：实例激活/能力、权限/审批/最新配置/dryRun、迁移/短checkpointFence、备份保护/匹配RecoveryHold、业务键及预算预留同事务，等槽位后再次检查并持久dispatching。平台写/付费使用OperationContext，免费本地阶段使用ExecutionDispatchContext，通知使用OutboxDispatchContext；共享适用栅栏但不重复建Operation。以注入契约读取保护状态/恢复门禁，实际未配置默认拒绝受保护派发，不依赖T20/T21实服务完成。
7. B 站额度、workspace/provider 付费预算、IM 通知预算分桶。付费以整数最小货币单位和可封顶成本预留，零预算/不可封顶拒绝；unknown 冻结跨窗口/凭据/attempt 的占用；缺失动作/金额由scope hold与unknownExposure覆盖，不只匹配可见operationId。
8. confirmed/明确 failed/unknown/cancelled/not_sent 恢复区分普通重启与灾备；本地人类 resolve 同事务更新原 Operation、永久键、费用/额度、关联 Task、事件/outbox，但不授予恢复写权。无健康恢复点阻止平台写/付费/IM新派发，不阻断在途回执及必要归档收尾；只读及不涉及受损历史的新免费本地工作可单独授权，仍受激活/迁移/hold等其余门禁约束。

**先写失败测试与验收**

- FR-EXT-001～004、FR-IM-001/004 的公共基础、FR-PRO-006、SPEC §7/22：未知版本/动作/安全字段拒绝；Mock 非 B 站 ID 不需 BV，Cookie/额度/熔断不串服务。
- HTTP/CLI/IM 同键并发只创建一个 Task；新 requestId 仍不能绕过业务键；提交失败不返回 accepted。
- 伪造 principal/role/actorKind/approved:true、Agent 消费挑战、错主体/会话、过期/改参/nonce 重放、撤权后派发全部拒绝；重复同决定仅幂等返回，不重复消费。
- 同事务竞争额度上限；prepare/checkpointFence/RecoveryHold 与 reserved→dispatching线性化，冻结后零新派发。超时unknown自动重发计数为0；只有可信未发送证据才not_sent。
- 付费调用前无 Operation/预算不发送；resume 不清零成本；预算未知冻结，local 渲染不占 B 站额度。resolve 同结果幂等、冲突拒绝，保留原 Task/Operation 链。
- 注入健康→过期、无服务/无策略、scope冻结替身：预留时与发送前均拒绝平台/付费/IM，go/审批/config/resume/resolve不能覆盖；跨Cookie/requestId/新预算窗口不能绕过，其他独立scope不误消费额度。在途收尾可落账，符合条件的新免费本地工作无需平台备份健康，但不能越过匹配hold。
- 基础审批/CommandService 不 import dsh-im 或 DSH 外壳；缺宿主人类证明仅相应入口不可用，已验证本地人类路径可独立运行。替身只用于离线契约，实际服务接入及同机多入口无旁路由T10/T22验收。

### T03：可选 B 站协议与平台策略【验收要求；现状见 §0】

**依赖**：T14。

**目标文件**：`src/bilibili.js`、`src/adapters/platforms/bilibili.js`、`src/rate-limiter.js`；`test/bilibili.test.js`、`test/bilibili-adapter.test.js`、`test/helpers/mock-fetch.js`。

**工作**：实现 WBI/nav/whoami/popular/search/view/subtitle/comments/relation，B 站字段归一到公共契约；评论/DM 写接口及稳定 dev_id、业务回执归一；所有读写走 T14 网关/限流，不在协议层另建 Operation 账本。写接口必须持有效OperationContext并经过备份保护/RecoveryHold复检，协议调用不能成为旁路；明确授权的只读核查不自动外发。声明dm.receive=false，发布能力按Provider声明；WBI缓存、读重试最多1次、412/429/风控熔断及登录人工暂停。

**先写失败测试与验收**：SPEC §7～8/27、FR-EXT-003/004。固定时间验证 WBI；非0 code无成功，缺可信回执/派发后超时unknown、零自动重试；仅允许域名收到Cookie，字幕HTTPS/CDN/Agent无Cookie。用注入门禁验证无保护/超龄/账号scope冻结时评论DM零新发送，换Cookie/新请求不绕过、迟到回执仍入账；实际组合见T22。平台不可用不阻断workspace生产。所有协议测试Mock fetch，不访问真实B站。

### T04：可选 AgentClient 与商业扩展接口【验收要求；现状见 §0】

**依赖**：T14。

**目标文件**：`src/agent.js`、`src/contracts.js`；`test/agent.test.js`、`test/paid-provider-contract.test.js`、`test/helpers/mock-providers.js`。

**工作**：实现显式启用的 OpenAI 兼容 text/JSON 客户端、环境变量 Key、围栏处理、超时/长度/结构校验与不可信素材边界；为生产文案/生图/TTS 只提供可选契约与 Mock，真实生产付费调用必须经过 EffectGateway。浏览/日记可不依赖模型；不把商业服务集成设为首期必需。

**先写失败测试与验收**：SPEC §9、FR-PRO-001/006。非法 JSON 为 AGENT_OUTPUT_INVALID；禁用时零网络且确定性降级；不泄漏 Key/Cookie，不因模型失败绕过审批。生产 dry 模式零模型/生图/TTS 调用；付费 Mock 验证预算预留与 unknown，报告不得称商业服务已集成。

### T05：Browse 模块【验收要求；现状见 §0】

**依赖**：T03。

**目标文件**：`src/modules/browse.js`、`test/browse.test.js`。

**工作**：按稳定平台/账号/内容引用汇总热门/搜索、多来源去重，已看/失败冷却/自有过滤；详情/字幕/可选热评、确定性评分、失败隔离和事实事件；只返回 Candidate，不发送评论/DM，不虚报观看进度。

**先写失败测试与验收**：FR-BRO-001～008 全覆盖；开关/调度约束、多来源同 BV 只处理一次、无字幕按策略跳过、详情失败不计已看懂、单条失败整轮 partial；证明 Browse 没有调用任何评论/DM 写接口。

### T06：Comments 与统一审批【验收要求；现状见 §0】

**依赖**：T03、T04、T05、T14。

**目标文件**：`src/modules/comments.js`、`test/comments.test.js`。

**工作**：草稿含 taskId/inputHash/expiresAt，待审目标索引避免每轮重复草稿；统一 ApprovalService 消费可信挑战并回流原 Task；auto 使用独立显式策略。实现模板禁止默认值、长度/@Owner、同 BV 冷却、跨视频同文保护、每轮/每日额度；批准/派发重检最新权限、输入、额度和去重。

**先写失败测试与验收**：FR-COM-001～010、FR-IM-004。审批模式不自动外发，裸 approved 无效；草稿过期/改参重审；同 BV 不同正文仍拒绝、同文跨视频拒绝；无 Agent 且模板未允许不自动生成；dry 不写已发送记录，unknown 不再发送且保留原 Operation。

### T07：DirectMessages 白名单发送【验收要求；现状见 §0】

**依赖**：T03、T05、T14。

**目标文件**：`src/modules/direct-messages.js`、`test/direct-messages.test.js`。

**工作**：复用 Candidate，不重新 Browse；白名单/默认互关/拒绝自己、稳定 dev_id、独立额度/同目标冷却及回执。所有入口经主体动作权限与事务预留；不接收批量收件人数组，不监听 B 站收件箱，日志/事件只留摘要。

**先写失败测试与验收**：FR-DM-001～008。手动/Agent 也不能越过白名单；关闭互关仍保留白名单；两渠道可各一次，同渠道重复拒绝；超时 unknown 零重发，完整私信不进入日记/日志。IM 控制通道与本模块没有隐式互通。

### T08：scope 日记与可恢复双阶段提交【验收要求；现状见 §0】

**依赖**：T02、T04、T14。

**目标文件**：`src/modules/diary.js`、`test/diary.test.js`。

**工作**：依据 SPEC §14 的 workspaceId/scope/date/book、scopeKey 路径，从完整归档＋pending 的(epoch,seq)截止游标快照重建；包含生产/产物ready、失败/unknown/投稿等事实，不把生产写为发布。锁外生成、按身份跨进程串行，核对revision/eventCursor，pendingCommit→正文原子替换→索引确认；启动修复。通过通用提交接口遵守短checkpointFence，备份正文须屏障内staging或明确derived/rebuild。事实未变化复用叙述，变化递增revision；核查跨日标记原操作日与核查日，灾备旧分支及缺口不能被叙述抹平。

**先写失败测试与验收**：SPEC §14/19/27。不同MID/workspace同日不覆盖；超过2000热事件仍完整重建；unknown resolve只增加必要修订；旧生成者不能覆盖新版本。注入三个提交窗口崩溃，按摘要完成/撤销并重建，不追加重复事实；缺档fail-closed，跨epoch裸seq拒绝、缺正文标待重建。公共/私人均无凭据，公共无完整私信/敏感路径，查询按scope ACL；不自动通过IM发送日记，不从日记摘要反推永久键。模块测试用事件/屏障样本，跨模块验证在T19/T22，不反向依赖备份实现。

### T15：ArtifactStore 与受控素材导入【验收要求；现状见 §0】

**依赖**：T14。

**目标文件**：`src/artifact-store.js`；`test/artifact-store.test.js`、`test/artifact-recovery.test.js`。

**工作**：实现 script/image/clip/audio/subtitle/video/cover 的不可变 ArtifactRef、流式 hash/复制、来源/派生记录、scope/共享 ACL；只允许可信本地人类从 allowedSourceDirs 导入，空列表拒绝。校验普通文件、实际路径、重解析点/软硬链接、类型/字节上限。Runner 输出只在核心分配工作目录内，经独立校验后 pendingImport→rename→账本确认；导出使用相对路径和实际字节，不携带旧机绝对路径身份。提供提交屏障及固定引用/释放接口，备份期间禁止回收已捕获对象，未确认渲染输出不算定稿；缺媒体元数据明确unavailable，不伪造ready。

**先写失败测试与验收**：FR-ART-001～006。同内容引用稳定且不可原地替换；API/IM 不能用 artifactId 读目录或越 scope；越界、盘符/UNC、链接、超限、hash 不符、缺引用字节、跨平台重名冲突均失败。崩溃恢复 pendingImport 只回收可证明归属的临时文件，不删源/定稿/用户目录。发布前复核摘要并测试审批后文件替换拒绝；迁移封存前无未完成导入；注入短屏障/固定引用验证提交与回收竞态，实际ledger/full在T20/T22验收。

### T16：IM 契约与宿主薄桥接【验收要求；现状见 §0】

**依赖**：T16.1、T16.2。

**目标文件**：`src/adapters/channels/dsh-im.js`、`src/command-service.js`、`src/identity.js`；测试文件见子项。

**工作/验收**：分别完成离线契约和真实宿主绑定，真实授权消息闭环另计 T12.1。T16.1 通过只表示契约完成，不将 T16 或真实 IM 标为全功能完成；T16.2 缺条件不阻塞 T17 或其他离线模块。

#### T16.1：IM 入站契约、命令防重与 outbox【验收要求；现状见 §0】

**实现状态（2026-11-09，不改变 PENDING）**：入站契约与 outbox 已在工作区实现，`test/im-contract.test.js`、`test/outbox.test.js` 覆盖身份/防重/审批/发送状态语义；真实宿主与真实消息闭环仍未验收（见 T16.2/T12.1），不以 Mock 通过解除阻塞。

**依赖**：T14。

**目标文件**：`src/adapters/channels/dsh-im.js`、`src/command-service.js`、`src/effect-gateway.js`；`test/im-contract.test.js`、`test/outbox.test.js`、`test/helpers/mock-channel.js`。

**工作**

1. 经受信 ChannelAdapter envelope 和本地 bindings 绑定 principal；正文不能覆盖身份。按 adapterId/botAccountId/conversationId/eventId 记命令 hash/原 Task；新消息验发生时间，重复消息先复查当前权限，同键异内容冲突，无可靠 eventId 仅受限只读。
2. 默认权限空，白名单仅生产草稿/干跑、自有任务查询/取消、可信人类挑战决策；自然语言只形成候选草稿。不开放配置/秘密/执行器/迁移/备份/灾备核查授权/人工补录/resolve/任意B站DM，不返回明文事故证据；调用T14审批基础，不自己建立审批系统。
3. 接纳、请求/Task变更、消息索引/游标、事件及通知outbox同事务；内部事件游标带epoch，通道消息四元防重键不因新epoch重置，索引覆盖重投/有效时间窗、未决不清理。可见回信也走outbox，而非将内部accepted当送达。
4. 发送预留与实际发送前均复查binding/会话受众、独立通知额度、实例/迁移/checkpointFence、备份健康及bot/conversation恢复hold，保存发送键、payloadHash、状态和回执；允许在途回执落账。实现ChannelAdapter capabilities.delivery.query/idempotent与queryDelivery(notificationId,receipt)，查询不可用/超时保持unknown；提供本地人类outbox resolve，不开放IM/Agent。仅明确未发送可有限重试；unknown无已验证通道幂等/查询保证则不重发，不换新键规避。
5. 只合并未发送旧进度，终态/人工待办保留；通道关闭保留，撤权suppressed；pending/sending/unknown永不按留存清理，已结算通知仅可在保留Task/事件/回执摘要引用后清理正文。群聊summary/none、产物只回artifactId/摘要，不发完整脚本/私人日记/绝对路径/凭据/公开下载链接。备份恢复后的旧outbox/权限/审批不激活，不凭快照queued或无发送边界推定没发过；scope解冻不自动重发。

**先写失败测试与验收**：FR-IM-001～006及§27。两进程重投只创建一个Task；未知主体/错群/撤权/超时/未来时间/body伪造拒绝；输入编辑不变更已接纳任务。审批干跑不消费go、查询不能看他人任务；完整历史普通重启outbox不漏终态，灾备旧outbox留hold；通知失败/unknown不重跑生产、不回滚业务。无策略/超龄/发送scope hold时所有回信零新派发，在途回执可记；换bot能力/新消息键不绕过原scope，撤销过的绑定不能由旧备份复活。测试注入门禁，实服务接线见T22；默认无宿主服务明确unavailable，Mock不注册成真实通道。

#### T16.2：真实 dsh-im 只读能力探测与薄适配【验收要求；现状见 §0】

**实现状态（2026-11-09 探测，保持 BLOCKED）**：本机 DSH 0.2.2-rc.1 未提供 dsh-im 宿主通道（`status.im` 为 enabled=false / configured=false / reason=disabled，属未启用而非加载失败），QQ 客户端在运行但未发现 OneBot/NapCat 类桥接监听；无可信宿主消息来源，按 FR-IM-007 不启用任何 IM 能力，也不以 Mock 冒充真实接入（见 `report/DSH_HOST_PROBE_2026-11-09.md` §6）。解除条件：提供可访问的真实 dsh-im 宿主或用户授权的 OneBot v11 桥接端点，并完成只读能力/身份语义探测。

**实现状态（2026-11-09，QQ 方向）**：按用户"IM 接入使用 QQ"授权，已实现可选的 OneBot v11 宿主适配（`src/adapters/channels/onebot-qq.js`、`test/onebot-channel.test.js` 10 项、配置/CLI `im probe`/`im status`/`/status` 接线），本机 stub 验证了只读探测、token 鉴权与 fail-closed 语义；因本机无真实 OneBot 桥接端点，真实 QQ 收发与回执未验证，维持 **BLOCKED**，见 `report/QQ_ONEBOT_INTEGRATION_2026-11-09.md` §5。

**实现状态（2026-11-10，真实 DSH 内 stub 联调）**：在真实 DSH 0.2.2-rc.1 组合内用本地 OneBot stub 跑通"插件启动→WS 连接→私聊事件→绑定解析→入站去重→outbox 保护门禁→OneBot HTTP 发送"全链路（`/status` 的 IM 组件 available、重复事件只产生 1 条 inboxKey、1 条通知 sent），并验证批准/未绑定/群/超龄事件零副作用拒绝；见 `report/QQ_DSH_STUB_INTEGRATION_2026-11-10.md`。stub 非真实 QQ，不解除 BLOCKED；用户提供真实端点后按同一流程（`im probe` → `scripts/acceptance/qq-setup.mjs`）做真实验收。

**端点核对（2026-11-10，用户提供的 QQ 地址）**：用户提供的 `https://api.bot.qq.com` / `wss://api.bot.qq.com/websocket/` 是**官方 QQ 机器人开放平台**（bot.q.qq.com）接口，不是 OneBot v11：只读探测返回 `{"message":"不支持的调用","code":11001}`（官方平台用 AppID + ClientSecret 换短期 `access_token`，事件按 `user_openid` 寻址）。曾据此短暂实现过 `im.transport=qq-official`，**已按用户 2026-11-10 决定整体删除**（保持轻量化，见 DESIGN D-15 / SPEC §22.3）：现只有 `dsh-im` 与 `onebot-v11` 两种 transport，官方端点必须经 OneBot v11 桥接（如 NapCat）转换。T16.2 仍待真实 OneBot 桥接端点后验收。

**实现状态（2026-11-10，真实宿主入站/出站已验证，T16.2 DONE）**：已在本机安装 NapCat 4.18.42 + 一体化 QQ Shell 9.9.33-52230（`D:\Tools\NapCat`），修复两个启动问题（`launcher.bat` 注入错目标改为自带 Shell；多进程 worker 起不来改用 `NAPCAT_DISABLE_MULTI_PROCESS=1` 单进程），机器人小号 `275748387` 已登录，OneBot v11 HTTP `127.0.0.1:3000` + WS `127.0.0.1:3001` 已配置 token 并监听。真实只读探测通过：`node cli.mjs im probe --config .dsh-probe/napcat-onebot.config.json` 返回 `ok=true / status=available / humanIdentity=unverified / delivery.query=false`，WS 已收到 NapCat `meta_event/lifecycle/connect`，`get_status`（online）、`get_login_info`（275748387）、`get_friend_list`、`send_private_msg`（自检 message_id=192271706）均成功，无 token 请求被 403 拒绝；见 `report/NAPCAT_QQ_BRIDGE_2026-11-10.md`。**真实入站 + 插件接线已完成**：owner（2233843382）用 QQ 发私聊先由 `im listen` 抓到 `ping`（eventId msg:275841081，2026-11-10T13:15:39Z）；随后 owner 在真实 TTY 完成 `config update` + `im bind`（binding_4ad9d6b3437a4c9ab0b065f0f0c0c57c），运行时 ImBridge `started=true`、capabilities available（receive/send），结构化命令 `{"action":"task.list","input":{}}`（eventId msg:1776327543）在插件侧 `accepted=true` 并落库 `inboxKeys[...] status=accepted`（executionMode=dry），账本含 `im.binding.created` / `im.command.received`；见 `report/NAPCAT_QQ_BRIDGE_2026-11-10.md` §7。**插件侧 outbound 回信已验证**：开启 `im.notifications.enabled` 并建立新鲜保护点（`backup_0fc76b0c618f4bb0a1c141b103303fad`，protected）后，再次入站命令生成通知 `outbox_48db37219d1c4d41bbdff39681e378b4`，outbox `status=sent`、receipt `{platform:"onebot-v11", externalId:"1530582498"}`；平台 `get_msg` 只读复核 message_id=1530582498、文本 `Task draft: accepted`、peer=2233843382（见 `report/NAPCAT_QQ_BRIDGE_2026-11-10.md` §8）。T16.2 的只读探测 + 真实入站/出站验收完成；IM 来源草稿 Task 的人工审批/拒绝闭环仍归 T12.1（单独授权项）。 **DSH 桌面挂载（2026-11-10）**：插件已挂载进真实 DSH desktop profile 并验证（bundle installed/enabled、9 个 `bili_unified_*` 工具、`bili_unified_status` 实调成功、HTTP 路由 401 admission、账本复用）；见 `report/DSH_DESKTOP_MOUNT_2026-11-10.md`。DSH 内 IM bridge 需要“NapCat 先在线 → 再启动 DSH”，本次因机器人 QQ 遭腾讯风控下线（外部条件）未启动（fail-closed），不影响 T16.2 的 OneBot 独立验收结论。

**实现状态（2026-11-11，DSH 运行时内 bridge 已启动并真实收/回）**：QQ 风控恢复后（用户官方客户端恢复 + NapCat 扫码），以 **脱离 DSH 进程树** 的方式重启 NapCat（Explorer ShellExecute 启动 `launcher-shell.bat`，否则 DSH 退出会连带杀掉 NapCat）；随后重启 DSH，插件 `components.im` 变为 `started=true / status=available / receive+send=true / error=null`，description `onebot-v11 qq 275748387`。owner QQ 发 `{"action":"task.list","input":{}}` → 入站 `msg:542765618` accepted → outbox `outbox_bb181cf255554a4bb9b507872ba5855f` sent（`externalId=873112629`）→ OneBot `get_msg` 回读通过。此前“DSH 内组合未启动”的外部阻塞已解除；剩余风险为 QQ 风控复发与 OneBot 无发送查询能力。详见 `report/DSH_IM_LIVE_2026-11-11.md`。

**依赖**：T16.1；另需可访问的真实宿主及允许的只读观察条件。

**目标文件**：`src/adapters/channels/dsh-im.js`、`src/adapters/channels/onebot-qq.js`（可选 OneBot v11 宿主实现）、`cli.mjs`（`im probe`/`im status`）、`scripts/acceptance/qq-setup.mjs`、`test/dsh-im-adapter.test.js`、`test/onebot-channel.test.js`；真实证据写入获批后的交付记录，不采集秘密/无关聊天正文。

**工作**：先只读核对实际服务注册、消息来源、bot/sender/conversation/eventId、生命周期、发送接口及回执语义、人类证明/工具回调区别；不靠发消息试探权限。基于证据实现最薄映射和 start/stop，不假定 SPEC 内部方法名就是宿主 SDK，不安装 QQ/微信 SDK。

**先写失败测试与验收**：FR-IM-007。把脱敏真实结构固化为回归样本，验证映射和注销；缺任一前提则对应能力 unavailable/BLOCKED，不能用 Mock 成功解除。无可信人类来源时 IM 审批 fail-closed，仅可转经验证本地人类流程；读探测通过不等于消息已发送或真实 IM 已交付，继续等待 T12.1 单独授权。

### T17：独立生产与本地执行【验收要求；现状见 §0】

**依赖**：T17.1、T17.2、T17.3。

**目标文件**：`src/adapters/execution/local.js`、`src/production/runner.mjs`、`src/production/profiles/local-slideshow.js`、`src/modules/production.js`；测试见子项。

**工作/验收**：本地执行、业务流水线、真实媒体分项验收；T17.1/17.2 的代码可在 GATE-0 后独立推进，但没有 T17.3 的 MP4/封面证据不得声称生产能力完成。没有平台 Cookie、B 站适配器、IM 或商业服务仍须可生产。

#### T17.1：Local ExecutionBackend、Runner 与回执【验收要求；现状见 §0】

**依赖**：T14、T15。

**目标文件**：`src/adapters/execution/local.js`、`src/production/runner.mjs`；`test/local-execution.test.js`、`test/execution-recovery.test.js`、`test/helpers/fake-runner.mjs`。

**工作**：核心先持久executionId/request映射，固定可信runner、execFile参数数组、有界JSONL（单条≤1MiB、stdout/stderr合计≤10MiB）、环境白名单、受控cwd、maxConcurrent=1。分离accepted/进度/完成，记录task/stage/attempt/执行seq/inputHash及checkpoint关联的historyEpoch/事件水位；执行seq不是跨epoch事件seq。每个executionId是不可变尝试：进行中的相同executionId重复submit返回原记录，interrupted/FAILED/CANCELLED的resume创建新executionId、递增attempt并引用前一执行与已验证检查点，不能把终态改回运行态。cancel/close只请求停止并收尾。新阶段遵守checkpointFence/匹配RecoveryHold，已开始渲染可写未提交工作文件，不能把它们列为备份中已确认产物。本协议不用于平台上传；External由T09独立执行，生产Runner不获平台凭据。

**先写失败测试与验收**：FR-PRO-004/005/007/008/010。同 seq 同内容幂等、异内容冲突、乱序/旧 attempt 不覆盖；持久记录到 spawn 间崩溃先查属主，不能盲重开；ACK/退出 0 不代表业务完成。interrupted/终态resume生成新executionId并验证同task/stage/inputHash重绑定，旧checkpoint及检查点artifact哈希不匹配则拒绝，相同executionId重复submit不重启。超限输出有界收尾；参数含 shell 字符不执行注入；生产 Runner 环境无 B 站 Cookie/秘密全集/账本路径。取消与成功竞态保留事实，无法确认停止不释放槽位；remote 明确不支持、零端口/心跳/网络 worker。

#### T17.2：ProductionTask 与 local-slideshow-v1【验收要求；现状见 §0】

**依赖**：T17.1。

**目标文件**：`src/modules/production.js`、`src/production/profiles/local-slideshow.js`；`test/production.test.js`、`test/local-slideshow.test.js`、`test/production-budget.test.js`。

**工作**

1. 独立 workspace 生产请求和 requestKey；按 script/assets/voice/render/validate 固定串行阶段，不建通用 DAG。脚本 Artifact＋至少一个已导入图片/片段为必需，缺输入 INPUT_REQUIRED，不转付费生成。
2. 可信本地 profile 绑定 id/version/backend、阶段/安全重启/checkpoint、工具绝对路径/版本范围、voiceMode、规格上限和可选 providerRefs；请求不能传 command/args/env。显式配置 ffmpeg/ffprobe，不扫描 PATH、不安装、不启动时探测；输入协议仅file/pipe，清单由受控路径生成，拒绝网络URL、外部播放列表、任意滤镜/脚本及参数注入，并写失败测试。
3. 用户脚本生成确定性时序、素材校验；音轨/字幕可选但须匹配格式/时长。无配音仅在 profile 显式允许并校验后带证据 skipped；TTS 失败或工具缺失不是合法跳过。
4. 全局/功能/调用三级 dryRun 否决、强制生产人类审批、allowLocalProducer、预算/耗时/容量上限；干跑只出计划/阻断原因，零工具/生成服务调用、零付费预留、readyForPublish=false。
5. local-slideshow-v1 调固定 ffmpeg 合成真实 MP4 和封面，处理已选音轨/字幕；ffprobe 检查视频流/时长/尺寸/fps，可信解码校验与封面检查。核心独立验清单/文件/hash，再提交 Artifact/manifest。
6. 可选付费provider只走T14网关，要求有效备份保护且无对应恢复hold；免费本地生产仍不绑定平台或商业服务。resume核对旧执行已停、unknown/费用、输入/profile/权限/审批及recoveryHold，只复用已验证阶段产物。灾备媒体缺失保持unavailable/ready=false；重新生成是新attempt并经批准，不能以存在旧metadata标成功。checkpoint的事件水位带epoch，旧分支结果只作证据，不自动推进新执行。
7. 全部必需阶段完成或经规则允许跳过才 succeeded/readyForPublish；生产不自动建/批准 PublishTask，发布失败不重做生产。

**先写失败测试与验收**：FR-PRO-001～009。空 Cookie、禁用 B 站/Browse/IM/Agent 的环境可接受生产；脚本/素材缺失、奇数/越界尺寸、非法 fps/时长/输出超限拒绝。缺工具只该 profile BLOCKED，不影响核心状态/日记。Mock 覆盖每阶段失败、缺封面、伪 manifest、损坏视频、hash 替换、合法无配音和非法 skip；任何不合格产物 ready=false。已付费/unknown 预算不随新 attempt 或取消释放；生产审批不能批准发布。真实产物必须另通过 T17.3，不能用 Mock 补足。

#### T17.3：必需的真实本地 MP4/封面验收【验收要求；现状见 §0】

**依赖**：T17.2；另需用户显式提供受信 ffmpeg/ffprobe、授权目录和本地 profile 执行/人类审批。

**目标文件**：`test/manual/local-production.acceptance.mjs`、`test/helpers/media-fixtures.js`；产物仅写隔离临时目录/测试 ArtifactStore，不写真实用户状态。

**工作**：先写不能被 Bundle/假文件通过的断言，再用项目测试素材（合法生成的图片/短片、脚本文本、可选测试音轨/字幕）走真实导入→批准→固定阶段→核心验证流程。覆盖带音轨/字幕、图片/片段，以及显式无配音路径；清空平台凭据并禁用全部平台和商业 provider。

**验收**：真实 MP4 可被 ffprobe 识别且完整解码，视频流、计划时长/偶数尺寸/fps/容量符合 profile，封面可读且 hash 与 manifest 一致；字幕/音轨与配置相符，无配音确有合法 skipped 证据。保存命令、工具版本、探测结果、产物 hash、阶段/Task ID 与 ready 标记，不以目录/脚本/Bundle 或外部发布器替代。再测缺工具/损坏输出使能力 BLOCKED/失败且核心仍可查。**这是生产交付必过项，不是 T12 的可选真实 B 站测试；缺工具不得 skip 后记通过。若 SPEC §22.1 的本地人类证明机制也不可用，则真实 go/人工审批同样 BLOCKED，但离线编码与替身测试仍可继续。**

### T09：基于 Artifact 的独立 Publishing【验收要求；现状见 §0】

**依赖**：T03、T14、T15。

**目标文件**：`src/modules/publisher.js`、`test/publisher.test.js`、`test/helpers/fake-publisher.mjs`。

**工作**

1. 只接受授权 ArtifactRef、目标稳定账号与平台元数据；已有视频导入后可直接投稿，不要求 ProductionTask。引用生产结果时确认真实成功且 ready；派发前重验视频/封面 hash、类型/大小/ACL。
2. 发布永久键包含平台/账号/视频 hash/含封面摘要的 metadataHash；待审/awaiting_manual 索引复用原 Task，审批绑定 inputHash/Provider 版本，任何变更重审。调用 T14 审批回流原 Task，生产批准及 approved:true 均无效。
3. 仅明确选择 manual 才生成 metadata.json/PUBLISH.txt，Artifact 引用可免复制但迁移须带实际字节；awaiting_manual 不是 succeeded。External 缺失不自动降级 Manual。
4. 实现 SPEC §15.4 的本地受信人类 complete：展示 task/input/account/回执证据并验证人类确认，Manual断言记 verification=manual_assertion，不冒充平台回读。待人工期间只保留Publish/Task和pending业务索引；仅无已派发/unknown操作的Manual任务在补录时创建唯一 manual_confirmation confirmed Operation，同结果幂等、冲突拒绝，不靠PID/取消释放待人工保护。
5. External在核心OperationContext、有效备份保护及无匹配RecoveryHold条件下使用固定程序、受控execFile、无shell、参数占位/环境白名单和输出总量限制；不依赖生产Runner/profile。仅发布适配器获必要平台凭据。有效Receipt才confirmed，退出0/ACK不够；启动后不能证明未发则unknown。
6. External unknown只能由本地人类resolve原Operation，禁止转Manual complete再造。事务更新永久键、原Publish/Task、额度、事件/outbox，但resolve不解除恢复scope冻结。灾备缺原Operation时转T21证据/recoveredFact，不伪造旧ID；Manual登记也不能成为绕过恢复hold重新投稿的入口。T10仅包装本地人类CLI。

**先写失败测试与验收**：SPEC §15、FR-ART-004/005、FR-IM-004、FR-PRO-009。已有视频无生产任务可投稿、已批准文件被替换拒绝；重复审批仍为原 Task。Manual Bundle 永不直接已发布，假人类/无证据补录拒绝；External Mock 覆盖成功/启动前失败/启动后 unknown，核查保持原 operationId，禁止改 Provider 绕过冻结；全部路径不删源、不通过 shell。未验证的实际发布器及原生 UPOS 不算交付。

### T18：同插件兼容 schema 停机迁移【验收要求；现状见 §0】

**依赖**：正向迁移为 T08、T09、T15、T16.1、T17.2，可使用 T02/T14 的 holds 结构与注入保护门禁；真实 prepare/activate 另需 T20 健康恢复点，恢复感知激活/回滚及 T18 完整验收另需 T21。T10/T22/T12.3 依赖的是 T18 完整验收，不得把正向部分完成当作 T18 DONE。

**目标文件**：`src/migration.js`、`src/store.js`、`src/effect-gateway.js`、`src/artifact-store.js`；`test/migration.test.js`、`test/migration-crash.test.js`、`test/migration-paths.test.js`。

**工作**

1. 仅接收kind=migration、schemaVersion=1、stateVersion=3的同插件manifest和真实v3账本；kind=backup即使文件完整也不获迁移激活资格。正常迁移保留historyEpoch及RecoveryCase/holds/证据引用。检查instance激活/能力、migration phase、备份保护及匹配恢复hold，不把源PID/锁/控制文件原样当目标属主。
2. prepare 在核心事务核对健康恢复点、无匹配RecoveryHold后，原子冻结全部入口新任务、素材导入、平台/付费/新执行阶段/通知派发，覆盖等待槽位的 reserved；真实prepare/activate不接受dryRun/go豁免，离线测试只能注入门禁。允许冻结前合法在途回执/取消确认/核查收尾落账。
3. 停止执行器/外部发布器/发送器并证明已知子进程不再修改文件；无法证明则 export BLOCKED，未知远端效果保留 unknown。完成 journalPending、日记 pendingCommit、Artifact pendingImport 后屏障封存，禁止部分成功包。
4. 导出 manifest＋最新完整账本/事件归档/水位/公共私人日记与索引/全部素材产物与引用式 Bundle/检查点；保留 requests、永久键、额度费用/unknown、审批审计、消息索引/游标/outbox/回执及恢复 evidenceRefs。文件数/字节上限、相对路径、size/hash 完整校验；sealed 后不悄改业务快照，晚回执需封存作废重建或 release 后转目标核查。
5. release 持久 retired 旧端，再给绑定 migrationId/snapshotHash/targetInstanceId 的票据；崩溃和重启仍拒绝业务写/派发，重复相同 release 幂等，冲突拒绝，普通配置不能恢复。
6. 目标只导入新空目录并暂停；验证票据目标、兼容 schema、全量文件/摘要及跨平台路径，拒绝未列出文件、绝对/盘符/UNC/..、重名/保留路径、软硬链接和重解析点。失败不覆盖活跃账本/删除源数据。
7. 秘密、nonce明文、机器执行许可不随包迁移；安全默认配置下重绑身份、目录权限、工具/profile、宿主权限/端点与秘密引用。同MID核验仍保留quota/businessKeys/unknown；workspaceId/timeZone/预算窗口不变。允许仅激活已核验的非平台能力，但须在activation清单中持久禁用未核验平台及其他能力，不能称全量通过。
8. activate核对健康恢复点、无匹配RecoveryHold、源退役证据、摘要/目标/身份/依赖与本地人类确认，先持久激活决定再开允许能力；幂等重启不覆盖最新账本。旧挑战失效、旧任务migrationHold、scheduler关闭；旧Task/outbox/unknown不自动重投，人工续办须重新检查/必要时重新审批。全新目标允许在 imported/validated 阶段、首次 activate 前由本地 owner 通过受信 CLI 为已导入账本创建首个恢复点（目标须有自己的独立目的地与 owner 故障域核验；该点只满足激活前置、不开放派发；源端 retired 后禁止再创建），见 2026-11-12 F11。
9. 源端phase固定active/quiescing/sealed/released/aborted，目标固定none/imported/validated/active/disabled；实现migration abort/disable-target/rollback，export原子seal并支持sealed晚回执回到quiescing落账后重新export。release前abort须作废封存/激活资格并审计；release后无论目标是否已激活，均先disable-target，再以目标当前数据目录的最新已提交账本创建反向migrationId。目标未激活时使用其已导入快照及后续核查记录，不得回到源端旧备份；无法取得目标状态/最新账本时保持阻塞。真实数据损失可转T21只读灾备，但不得伪造release/最新账本或直接解除retired。迁移包只携带恢复证据的evidenceRefs，附件由受控权限另行导出。

**先写失败测试与验收**：FR-MIG-001～010、FR-ART-005/006。两个不同根目录/instanceId 模拟全流程：prepare 与派发竞态只有一方获权、收尾可提交、孤儿不退则不能封存；事件/索引/字节逐项守恒。同 MID 换秘密保留占用；无 Cookie 的纯 workspace 可迁移，未核验平台仍禁用。错目标/版本/hash/链接/路径/超限/缺秘密拒绝相应激活；导入暂停，source release 与 target activate 各断电点幂等，旧端重启仍禁写。旧审批/queued/outbox 零自动重放，回滚最新业务键/额度/unknown 连续。双目录/路径模拟与真实跨 OS 结果分开，人工绕流程复制双启不在保证内。

### T20：可信恢复点、分层备份与保护健康【验收要求；现状见 §0】

**实现状态（2026-11-11，独立故障域已实核并建立 protected 点）**：备份/恢复机制已实现并有离线测试；真实环境命令 smoke（临时目录 + 测试用 TTY verifier）通过 `backup policy → create(ledger) → verify → status=protected` 与 `config update`。owner 提供了独立物理故障域（腾讯云主机 `42.193.20.17`，经 WSL Samba→SSHFS 挂载为 UNC `\\172.30.28.135\dsh-bili-backups`），并在真实 TTY 中保存含结构化 `failureDomainVerification` 的策略、创建 `backup_8e99f036090b41008ac33566d00f4a57` 账本点（cutAt `2026-11-11T13:59:05.299Z`，verifiedAt `13:59:16.146Z`，47 文件；`backup.status=protected`，远端 `index.json` 一致）。旧同盘策略的 12 个历史点因 policyRevision 不匹配不再计入保护；ledger 点不覆盖媒体（`mediaUnprotected=true`，full 点与真实发布另行）。远端 `/srv/dsh-bili-backups` 所在盘可用约 4.8G；WSL IP 为动态，WSL 重启后需重跑 `.dsh-probe/setup-remote-backup.ps1`，IP 变化时需重新保存策略。持续 15 分钟调度、20 分钟上限、24 小时媒体目标与 RPO/RTO 仍属 T22 待测，见 `report/P3_REAL_ACCEPTANCE_2026-11-11.md`。

**依赖**：T02、T14、T15。

**目标文件**：`src/backup-recovery.js`、`src/store.js`、`src/artifact-store.js`、`src/contracts.js`；`test/backup.test.js`、`test/backup-retention.test.js`、`test/backup-fence.test.js`、`test/backup-policy.test.js`。`<dataDir>/backup-policy.json`仅为获批后的本地策略对象，当前不创建、不写入普通示例配置。

**工作**

1. 落实SPEC §27.1独立BackupPolicy：scheduleEnabled=false、destinationRoot无默认值、owner确认故障域；不同目录/盘符不自动算异盘，不可用时不回退同盘。初始interval=15分钟、maxPointAge=20分钟，full为24小时，保留8recent/7daily/4weekly取并集，autoPrune=false，checkpointTimeout=5000ms；校验正整数、interval不大于maxAge、容量与安全路径。checkpointTimeout只约束事务屏障和staging捕获，不限制锁外大对象复制。
2. 备份调度只作为显式管理任务，复用Coordinator策略但不依赖完整DSH壳；提供getProtection(scope)给T14注入。无策略或无独立有效恢复点为unprotected，超龄/失效为degraded：平台写、生产付费和IM发送停止新派发，在途回执/归档收尾仍可提交；不把local免费工作误计平台保护条件。
3. BackupService.create先持久backupId/request，再由唯一freezeCoordinator在同一Store事务检查migration.phase/recovery并设置短checkpointFence，阻止新派发和新多文件提交，允许已有提交收尾；migration准备优先，新备份在非active迁移阶段拒绝，崩溃属主不明保持冻结。捕获必须在checkpointTimeout内完成，在同一cut记录v3账本、epoch/seq、configRevision/version+hash、timeZone、永久键/requests/额度/unknown、权限审计/outbox/归档引用及Artifact元数据；pending保留或完整归档，不漏事实。普通recovery.normal可建点；readonly/reconciling仅允许经完整性校验的管理路径建点，blocked且数据可疑时禁止，restricted/released只允许已验证范围建点，任何新点都不清除既有hold。
4. 可变日记需屏障内staging或明确derived/rebuild，大复制超预算时默认derived/rebuild；大媒体/不可变归档固定引用后锁外复制，正在渲染的临时输出不算定稿。元数据80MiB预警、100MiB达到RTO条件化边界并停止新业务，只允许保留永久引用的压缩/归档与恢复收尾。超时/崩溃修复屏障和固定引用，失败不生成新有效点、不覆盖最后好点，也不留下永久冻结。
5. ledger保证完整账本恢复材料并列媒体覆盖，full要求其cut所需全部定稿对象字节。库内可按hash去重，但manifest闭合引用；便携full实体化所有必要对象，禁止旧机绝对路径/越界/软硬链接/额外文件。
6. BackupManifest明确kind=backup、schemaVersion=1、stateVersion=3、sourceHistoryEpoch/cutEventSeq/cutAt、configRevision/version+hash、timeZone、sourceStateHash与去秘密副本snapshotHash、files/journalCoverage/mediaCoverage/excludedData/failureDomain。sourceStateHash按SPEC §27.3对规范化账本与捕获元数据做JCS-SHA256，snapshotHash覆盖实际快照文件清单；去掉秘密、nonce/nonceHash、有效写者与迁移票据，只留不能授权的审计摘要。
7. 全量必需文件flush/hash完成后才发布完成标记并更新索引；即时verify和显式启用策略下的每日复查。cutAt不改为复制完成时间；保存真实错误、年龄/覆盖、验证及演练状态。受控访问/用户管理加密介质是部署前提，不自动建云连接或操作系统权限。
8. prune先给计划，再owner确认并重新校验引用；按tier保底保留最后有效账本点及最后有效full、调查固定点/恢复引用/共享对象。新ledger不能挤掉唯一full，full超龄仍保留；容量不足报错而非删唯一好备份腾空间。

**先写失败测试与验收**：FR-DR-001～004；SPEC §19.5。覆盖cut同时有reserved、渲染、日记提交和Artifact提交，快照/引用同界且大媒体不持锁；备份重复请求幂等、超时/断电屏障可恢复，checkpointFence与迁移prepare并发只有一方获权。无策略/同盘未核验/超龄各入口零受保护派发但在途回执落账。验证partial目录、flush失败、缺字节/摘要错/满盘不替换last good；大日记derived/rebuild、80/100MiB容量边界、configRevision/hash/timeZone和sourceStateHash金标准；ledger缺媒体仅账本可恢复，full缺必需对象失败；8个新ledger不能删除最后full，prune不能删除共享/固定对象。仅verify通过不写restoreTested，15分钟间隔/20分钟最大年龄/24小时媒体目标不是已测SLA。

### T21：只读灾备、证据核查与分范围解冻【验收要求；现状见 §0】

**依赖**：T20。

**目标文件**：`src/backup-recovery.js`、`src/store.js`、`src/task-manager.js`、`src/identity.js`、`src/effect-gateway.js`；`test/recovery.test.js`、`test/recovery-evidence.test.js`、`test/recovery-authorize.test.js`、`test/history-epoch.test.js`。

**工作**

1. RecoveryService不依赖损坏的普通Store成功启动；从独立BackupPolicy/manifest、owner指定来源和新空恢复目录建立最小恢复上下文，不要求旧instance.json可用，恢复时生成新instanceId/activationRevision。保全原件，校验可信来源、kind/schema/v3/configRevision/timeZone/摘要/完整ledger，在新空目录恢复只读。无有效点或关键键/归档缺失拒绝完整恢复，不能自动置空索引；媒体缺失标unavailable/ready=false。
2. 保留workspace/稳定账号/业务键，创建目标新instance及新historyEpoch，记录parent恢复点；旧分支只读，事件游标/归档/checkpoint带epoch。旧Task/outbox/审批/权限/路径/票据默认hold或待核验，不因恢复文件成功而开放派发。
3. RecoveryCase记录可信cut至实际旧写者隔离之间的uncertaintyRange，不能确认则右边界open。RecoveryHold固定{id,caseId,kind,scope,scopeKey,revision,status,evidenceRefs,createdAt,releasedAt,releaseDecisionRef}，UnknownExposure固定{id,caseId,scope,currency,maxMinor|null,source,operationRefs,evidenceRefs,status,revision,createdAt,resolvedAt}，maxMinor=null表示无法封顶且相关预算禁止新付费。scope按SPEC §27.5 JCS规范化并做覆盖/组合矩阵；备份中的reserved无dispatchAt、queued或未消费审批可能在cut后执行，不能套用普通重启cancelled/not_sent。未知动作/金额不能靠新请求/换Cookie/新预算窗口消除。
4. RecoveryEvidence记录来源hash、范围、主体、原task/operation/businessKey及结论。普通事件摘要不是完整WAL；原Operation存在则核查更新，缺原ID时只记独立recoveredFact，不伪造历史参数/成功/未发；无法恢复业务键则保留目标或更大scope冻结。冲突和旧epoch迟到记录进入证据区，不能自动当新执行回调。
5. recovery authorize与migration activate分离。先核验旧源、可能迁移目标/执行器及票据/凭据已持久隔离；失联/PID消失/租约超时不够。无release时可审查owner提供的停机/存储隔离/旧会话或凭据撤销等外部证据，插件不自动撤销秘密或关机；证据不足只读。
6. 每scope解冻前核查缺口、保守修复键/预算、重验身份/素材/依赖，并建立修复副本的新独立verified点。管理路径允许仍禁派发的已校验副本先备份，避免先解冻才能备份的循环；新点保留父历史/case/holds，不能用新cut洗白旧缺口。
7. 人类批准scope与证据revision；recovery.json是case决定/revision唯一权威，目标state.recovery和instance.allowedCapabilities只是投影。按SPEC §27.7两阶段顺序写入prepared决定→同revision账本摘要→committed决定，最后才写instance开放能力；任一文件缺失或revision不一致按更严格门禁，重启可续办但未完成最后一步绝不派发。重复请求幂等，不自动resume旧Task/outbox/审批。新冲突证据立即再冻结；普通config/resume/resolve/激活不能覆盖hold。
8. 将事实修复、只读数据可用、外部派发解冻分别报告。与未知历史无关的新免费本地工作可单独授权，不代表全账号可外发；没有证据的scope可长期阻塞，不设绕过核查的force开关。

**先写失败测试与验收**：FR-DR-005～009及§19.5。以10:00cut、10:05已发、10:06丢账验证缺记录不能重发；reserved之后执行、unknown费用、原ID丢失、仅日记摘要、伪确认、冲突回执均保留恰当冻结。覆盖workspace/account.action/provider.budget/bot.conversation的scope包含、交集、通配、父hold与部分解冻矩阵，以及unknownExposure=null封顶拒绝；新epoch、新requestId、换Cookie均不得绕过。新epoch同裸seq不覆盖旧归档，旧权限/nonce/票据不复活。无旧写者隔离不得写；可靠隔离＋完整scope核查后可仅开该scope，其余继续hold。逐一注入recovery.json prepared/committed、state摘要和instance能力各写入断电点，证明revision不一致fail-closed、可幂等续办且最后一步前零派发；新恢复点仍携历史缺口。正常迁移保留epoch的组合验收在T18/T22，不让T21反向依赖迁移。

### T10：Coordinator、惰性 DSH/CLI 与主体权限【验收要求；现状见 §0】

**实现状态（2026-11-10，真实 DSH desktop profile 挂载已验证）**：插件以官方 profile 插件方式挂载进本机 DSH 0.2.2-rc.1 的 desktop profile：`dsh plugin --profile desktop add link:D:/Workespace/xiaofeiyu` 自动写入 dependency 与 `dsh.profile.bundles`；重启后 `plugin_manager list_bundles` 显示 `dsh-bili-unified` installed/enabled/removable、`rows=[include:dsh-bili-unified]`，会话中出现 9 个 `bili_unified_*` 工具且实际调用 `bili_unified_status` 成功，HTTP 前缀路由 `/dsh-bili-unified/api/status` 返回 `401 TRUST_UNAVAILABLE/host_admission_rejected`（admission 生效），插件数据目录复用现有 `C:\Users\22338\.dsh\dsh-bili-unified`（workspaceId/historyEpoch/账号/凭据 revision 均未变）。DSH 内 IM bridge 因启动时 NapCat 不在线（机器人 QQ 被腾讯风控下线，外部条件）按 fail-closed 未启动；恢复顺序应为 NapCat 先在线再启动 DSH。详见 `report/DSH_DESKTOP_MOUNT_2026-11-10.md`。

**实现状态（2026-11-20）**：新增 `instance enable-scheduler` 本地管理入口与 `SchedulerControlService`，补齐 FR-MIG-008 的调度恢复路径。CLI 以 `scheduler.enable` 绑定内容发起受控 TTY 挑战，要求当前 owner 与 scheduler 服务主体均已重验、实例 active、migration active、recovery normal 且 `scheduler.enabled=true`；提交清除 `instance.schedulerDisabled` 并写 prepared/enabled 审计事件，启动时 reconcile 收尾 instance.json 与 state.json 之间的崩溃窗口。回归见 `test/scheduler-control.test.js`、`test/coordinator.test.js`。

**实现状态（2026-11-09 探测，不改变 PENDING）**：真实本地 DSH 0.2.2-rc.1 已通过临时 profile 完成宿主挂载探测：入口 0 警告激活、`webServer.register` 前缀路由生效（owner 200 / 匿名 401 / 未知路由 404）、工具注册与卸载释放均按契约工作，见 `report/DSH_HOST_PROBE_2026-11-09.md`。该证据只覆盖宿主适配与只读 HTTP/工具接线；CLI/工具全链路、T20/T21/T18 完整门禁与真实 IM 仍未验收，T10 不得因此标为 DONE。

**依赖**：基础接线为 T05、T06、T07、T08、T09、T14、T16.1、T17.2 和 T18 正向部分，可先使用隔离的备份/恢复门禁替身；完整门禁接线与 T10 DONE 另需 T20、T21 和 T18 完整验收。T22/T19/T11 使用完整 T10，不得提前把基础接线标为完成。

**目标文件**：`src/coordinator.js`、`src/index.js`、`src/adapters/registry.js`、`cli.mjs`；静态核验对象 `cordis.patch.yml`；`test/coordinator.test.js`、`test/dsh.test.js`、`test/cli.test.js`。

**工作**

1. 唯一调度器、事务领用、执行单飞与待人工锁分离；默认只 Browse/Diary，评论/DM 按配置消费 Candidate。生产/发布独立命令，无默认自动串链；状态仅本插件 Task/Operation，不聚合全 DSH/桌宠会话。
2. start/stop 幂等，停止新派发但保留收尾，取消请求与实际终止分离；人工 resume 原 Task 新 attempt，核验 checkpoint/旧执行已停/unknown/最新权限配置审批。配置下轮生效且派发再查 revision。
3. 惰性挂载 HTTP/工具/CLI 到同一 CommandService；默认声明能力但不导入重 SDK、不 spawn/poll/探测媒体或 whoami。宿主缺服务不拖垮核心；真实 IM 模块仅在 T16.2 已验证后绑定。
4. SPEC §17 全路由/命令逐项注册与注销，主体/会话/scope 权限；HTTP 信任机制先验证，缺失拒绝写，1MB 限制与 400/403/404/409/429/501/503 映射，按 SPEC §18 36个稳定错误码建立“错误码/HTTP”双列表并逐条测试。test/dsh.test.js 静态断言 cordis.patch.yml 的 id=dsh-bili-unified、name=dsh-bili-unified、enabled=true、exports=dsh-bili-unified、HTTP前缀及禁用路径无重依赖/spawn。config PATCH 仅已知业务白名单，不能解 dryRun、强制审批或修改特权配置。
5. 模型工具可创建草稿/查询/取消，不能调用approve/complete/resolve/config/migration/backup/recovery。CLI平台写/生产/任务resume显式--dry或--go；diary支持--force重建，comments支持原任务/回复引用。敏感管理采用SPEC §22.1的宿主签名挑战或受控TTY＋OS会话核验＋一次性挑战，本机来源/--confirm不等于owner；机制不可用则真实go保持BLOCKED。仅受信本地人类入口提供补录、operation/outbox核查、绑定、导入，以及migration abort/disable-target/rollback和灾备命令。
6. 接入T20/T21的BackupPolicy、备份create/verify/status/planPrune/prune及recovery restore/inspect/reconcile/authorize。备份调度独立显式开关，不继承Browse开关；status只显示脱敏年龄/阶段/hold，不返回路径或明文证据。配置、激活、Operation核查及Task恢复全部复用门禁，缺服务默认拒绝受保护派发，不能把测试替身作为运行服务。
7. 验证失效主Store也可运行只读灾备管理；checkpointFence与迁移封存互斥/兼容按SPEC处理，数据可疑时不生成假健康点，已校验受限恢复副本仅管理路径可建立新点。将旧Task/outbox的恢复hold与新任务许可分离。

**先写失败测试与验收**：SPEC §16～18、FR-IM-001/003/004、FR-LITE-001/002。重复启停不重复定时器/路由；cordis.patch.yml静态断言和错误码/HTTP双列映射全覆盖；等待审批、IM 离线/通知 unknown 不阻断 Browse。所有入口三级 dry 真值表、越权/他人任务/秘密/路径访问拒绝；无损 JSON 输出、失败非 0 退出。模型不能借 CLI 非交互身份升级；TTY/宿主证明缺失时敏感go拒绝；取消晚于成功保留事实，进程未停不假取消。状态/配置验证零登录探测，无可选服务仍可只读账本；真实宿主不足按能力报告，不以 Mock 通过声称实际接入。

### T22：灾备集成、故障注入与隔离恢复演练【验收要求；现状见 §0】

**依赖**：T20、T21、T18、T10。

**目标文件**：`test/disaster-recovery.integration.test.js`、`test/backup-coverage.test.js`、`test/recovery-gates.test.js`、`test/manual/disaster-recovery.acceptance.mjs`；发现的问题回到对应原模块修正，不新增远程服务。

**工作**

1. 将SPEC §19.5全部故障场景接到真实本地模块组合，外部平台/付费/IM仅用Mock。不同根目录和instanceId模拟损坏源、可信备份和恢复目标，保全源文件，不能破坏真实用户数据。
2. 注入快照cut、日记/Artifact提交、复制/flush、索引发布、prune、恢复导入、事实核查和授权落盘各阶段故障；区分普通重启、正常迁移和灾备新epoch，验证全部派发入口无旁路。逐一覆盖新requestId、换Cookie、新historyEpoch、备份protected/readonly/reconciling/restricted/released/blocked阶段、outbox送达查询失败及恢复授权三记录各写入断电点，均不得绕过冻结。
3. 覆盖只有旧ledger/最后full、媒体缺失、多个新ledger、独立目的地不可用、恢复点超龄、未知费用、原Operation丢失、冲突证据、旧权限/nonce/票据以及旧写者无法隔离。restore成功不等于authorize成功，未决scope不能用新backup cut洗白。
4. 演练只读账本恢复及分scope核查/解冻，验证备份记录、引用字节、永久键/额度、epoch分支和恢复holds；旧Task/outbox零自动重放，迟到冲突再冻结。
5. 记录cut年龄、账本及必需归档字节、只读耗时、媒体覆盖、未解冻scope、最后ledger/full保护以及实际工具/介质条件。15分钟账本间隔/20分钟最大年龄/24小时媒体是设计目标；60分钟只读RTO仅按SPEC §27.1的100MiB条件评估，80/100MiB容量边界分别触发预警/停新，写入RTO由证据决定。

**先写失败测试与验收**：FR-DR-001～010及SPEC §19.5逐条通过，特别是10:00备份、10:05已发、10:06丢账不能重复外发；reserved无dispatchAt不能推定未发，数据缺口不能被事件摘要或裸seq掩盖。实模块在临时目录的恢复演练必需，单纯create/verify或Mock BackupService不能替代；真实物理磁盘损坏、独立故障域及跨OS未测须单列，不用模拟结果冒充。恢复许可故障窗口保持fail-closed，最后有效full不被ledger淘汰。全部以隔离样本运行，不自动撤销真实凭据、关机或发消息。

**覆盖审计（2026-11-15）**：SPEC §19.5 的 14 个场景已完成离线覆盖——原 10 项覆盖保留，另补齐：① 备份复制 ENOSPC 注入（`test/backup.test.js`，断言最后 verified 点与媒体覆盖不受影响、无 fence/无残留、index 记 lastError）；② 删除旧 full 后保留点的 artifact 字节与 `mediaCoverage` 仍在（`test/backup-retention.test.js`）；③ 新 epoch 收到旧 epoch 迟到回执被 `RECOVERY_GAP` 拒绝、不重放任务/outbox、旧 epoch 事件与游标不变（`test/recovery-evidence.test.js`）；④ 新增 `test/manual/disaster-recovery.acceptance.mjs`，输出 cut 年龄、元数据字节、只读耗时、媒体覆盖、冻结 scope 与 `dispatchAllowed=false` 的隔离演练证据。真实物理介质损坏、异地介质与墙钟 RTO 仍不可得。**T22 仍为 PARTIAL（真实介质/带媒体 full/真机 RTO 未测），不因离线矩阵通过标 PASS。**

**真实定时备份 RPO 实测（2026-11-16～2026-11-19，独立远程宿主 `42.193.20.17` via WSL2 SSHFS + Samba）**：
- **观测窗口与样本**：`2026-11-16T12:39:27.838Z`（路线 A 回迁激活点 `backup_e9857b1c14664b9ba1a6c689092c9524`）至 `2026-11-19T09:06:44.159Z`（`backup_98cf1b2bb1a64f7aa48bba8549836fea`，共约 **68.45 小时**），计 **97 个 verified 点**（**94 ledger** [含 93 scheduled + 1 CLI bootstrap] + **3 scheduled full**；远端 `index.json` 另含迁移前 7 个历史点共 104 个，至 `09:22:44.190Z` 新增 `backup_c9d80270…` 计 98 / 总 105 个）。
- **连续在线期 RPO（scheduled-ledger 间隔 ≤ 25 分钟，`n = 83`）**：min **11.40 min**、p50 **16.00 min**、p95 **16.00 min**、max **17.61 min**、mean **15.88 min**（策略 `intervalMinutes=15` + 调度器 `tickMs=60s`，在线期 100% 满足 `maxPointAgeMinutes=20` 目标）。
- **全观测期 RPO 达标率与空窗（全部 96 段相邻 verified 间隔）**：**86 / 96（89.6%）≤ 20 min**；10 次超限均发生在宿主离线或 SMB 断连窗口——最长空窗 **18.76 小时**（`1125.68 min`，`2026-11-18T07:00:43Z`→`2026-11-19T01:46:24Z`），其余超限分别为 `703.38m`（11.72h）、`257.04m`（4.28h）、`181.90m`、`138.10m`（启用前首次启动间隔）、`103.25m`、`95.91m`、`85.01m`、`65.93m`、`33.31m`。
- **Full 备份覆盖**：3 个 scheduled full 点分别为 `backup_91e94d5d…`（`2026-11-16T14:57:54.543Z`，91 文件）、`backup_ec549358…`（`2026-11-17T15:39:07.480Z`，273 文件）、`backup_a372d219…`（`2026-11-19T01:48:10.955Z`，479 文件）；间隔 **24.69 h / 34.15 h**（受 18.76h 宿主离线影响；当前生产账本 `artifacts=[]`，`mediaCoverage.complete=true`，真实大媒体对象复制耗时未测）。
- **传输耗时（SMB over SSHFS）**：ledger（`n = 94`）min **11.27 s** / p50 **44.07 s** / p95 **121.75 s** / max **215.93 s** / mean **65.40 s**；full（`n = 3`，无媒体字节）**14.87 s / 40.08 s / 74.39 s**。
- **断连故障与整改**：`2026-11-17`～`2026-11-18` SMB 断连期间因无退避/去重及未区分 `index.json` 不可达与空索引，产生 **212 个 failed 记录**（`EPERM: 209`, `UNKNOWN: 2`, `EIO: 1`，涉及 33 个 `requestId`，另遗留 1 条 crashed `capturing` 及 43 个未清孤儿目录）；2026-11-19 已完成代码整改（`prune` 支持清理 `failed` 点、同 `requestId` 失败重试退避/去重、`status.points` 区分 `verified`/`failed`、不可达索引与出版失败残留清理），并已由 owner 通过 TTY `backup prune` 清理完毕（`state.backups` `failed=0`，43 个孤儿目录已清除，仅留正常 `verified` 点及另行处理的 `capturing` 残留）。

### T19：轻量、显式依赖预检与跨模块验收【验收要求；现状见 §0】

**依赖**：T10、T22。

**目标文件**：`src/adapters/registry.js`、`src/config.js`、`package.json`（获批后同步检查脚本，不在本轮改动）；`test/lite-loading.test.js`、`test/dependency-preflight.test.js`、`test/integration.test.js`、`test/safety-matrix.test.js`。

**工作**：为完整链路建立副作用矩阵与离线回归；隔离无媒体工具/IM SDK/B 站 Cookie/Agent Key 的启动环境，跟踪模块加载、fetch/http、spawn/execFile、timer/poll。显式 profile 预检只检查配置程序/版本/权限，禁用路径零探测；可选组件失败仅影响自身。记录长期归档/永久索引/素材容量及积压，验证80MiB预警、100MiB停新和永久引用保留，不能用“轻量”掩盖磁盘增长；获批后同步 package.json 的版本与全源码语法/自动测试/覆盖率脚本（2026-11-09 已升至 0.2.1 并接入 check/test/test:coverage），不引入服务编排。

**先写失败测试与验收**：FR-LITE-001～004、SPEC §19.2全部19条集成场景，以及T22覆盖的§19.5灾备矩阵。额外断言未配置备份策略时零备份调度/目的地扫描，受保护派发明确拒绝但诊断与无关免费本地工作不被误称平台不可用；独立BackupPolicy不混入普通业务配置。

- 默认核心/`status`/`config validate`：重 SDK import、网络、媒体进程、轮询均为 0；capabilities 为声明/cached/unverified。显式 remote/X/抖音返回不支持，不切本地/B 站。
- Browse→原 Task 审批→DM/评论事实→scope 日记；unknown 核查和 >2000 事件归档一致；所有外发均有禁用/dry/权限/重复/unknown/迁移冻结断言。
- workspace 独立生产（Mock）→Artifact→独立投稿审批，发布失败/通知失败不重跑生产；已有视频直接投稿、付费恢复累计预算、取消/迟到回执不伪造终态。
- IM 接纳与 outbox 同事务、撤权后查/批/发均拒绝，群聊隐私；真实宿主与发送状态另引用 T16.2/T12.1，不通过 Mock 解除阻塞。
- 双根迁移在所有模块有未决状态时保留最新账本/素材/消息索引，禁旧任务/通知重投；禁用组件收尾落账无孤儿继续派发。
- 本项自动回归使用 Mock 媒体；生产完成证据必须另引用 T17.3 真实 MP4/封面，不能替代该门槛。

### T11：全量测试与代码审查【验收要求；现状见 §0】

**依赖**：T19、T22、T17.3。

**目标文件**：所有目标源码/测试；`package.json` 的 check/test/test:coverage；审查结论在 T13 交付记录中汇总。

**工作**：按第 5 节检查全部 `.js/.mjs/.cjs`，包含嵌套适配器、Runner、profile、CLI 和测试辅助器；执行所有离线自动测试/覆盖率，复核新增 FR、每种副作用/文件/进程入口、账本恢复、权限和隐私。逐项核对T02～T10及T14～T22（含子项）的证据，新增52条FR映射（含灾备FR-DR-001～010）、v3/epoch、备份保护和分scope恢复均不能遗漏；安排独立只读代码审查，修复高优先级问题后重跑。§9记忆规划尚未并入本基线，不把草案视作已实现能力。

**验收**：自动测试全部通过、无未处理rejection、无真实服务调用或真实用户目录写入，不用skip掩盖未完成。T17.3真实媒体与T22真实本地模块的隔离灾备演练均为必需；工具不足仅单列已完成离线结果，不能关闭完整T11门槛。IM契约必需，T16.2/T12.1可有明确外部BLOCKED，但必须进入交付矩阵。区分备份文件verify、只读数据恢复和外发解冻，不把任一阶段冒充灾备全恢复；真实故障域/介质/跨OS与真实平台另外列明。T11须以T19/T22/T17.3等全部明示验收为前提，任何单项结束都不代表全量完成。

**实现状态（2026-11-15）**：官方入口 `node scripts/run-tests.mjs` 428 项 / 426 通过 / 0 失败 / 2 跳过（跳过项为 Windows 符号链接夹具：本机无 Developer Mode 或 `SeCreateSymbolicLinkPrivilege`，`fs.symlinkSync` 探测返回 `EPERM`）；`scripts/check.mjs` 113 文件通过；`--coverage` 行 84.51% / 分支 68.38% / 函数 77.58%。受限沙箱内同一套测试会额外出现 5 项 `spawn EPERM`（`local-execution` ×4、`publisher` ×1），属 DSH 禁止子进程管道的环境限制，完整权限下复跑全部通过。独立只读审查结论：无新 P1；F16 已修复（`migration status --data-dir` 报告目标账本），T22 四项缺口已补齐。证据：`report/T11_CHECK_2026-11-15.txt`、`report/T11_TESTS_2026-11-15.txt`、`report/T11_COVERAGE_2026-11-15.txt`，汇总见 `report/T13_DELIVERY_2026-11-15.md` §2–§3。**正式人工审查：owner 已完成人工核查（2026-11-19），T11 标 DONE。**

### T12：真实宿主/平台分项人工验收【验收要求；现状见 §0】

**依赖**：T12.1、T12.2、T12.3。

**目标文件**：下列显式人工验收程序；输出仅进入隔离测试目录和交付记录，不自动清理外发内容。

**工作/验收**：分别报告每项证据与条件。真实 B 站写入可不授权、真实跨 OS 可缺环境，但必须如实未实测；真实 IM 是桥接能力的完成门槛。**本地真实视频不是本项可选测试，归 T17.3 必需。**

#### T12.1：真实 IM 入站、人工审批/拒绝与回信【验收要求；现状见 §0】

**实现状态（2026-11-10，DONE，拒绝路径）**：真实 IM 入站 + 持久草稿 Task + 本地 TTY 人类拒绝 + outbox 真实状态回信已全链路验证：入站 `msg:1750364829`（comment.draft）→ `task_15f7069d709d408bb9b758d15b068647`（waiting_approval）→ TTY reject（`approval_9e929107db9143e2b2c01bd39a91ee2b`，decidedBy 本地 owner）→ Task failed → 两条真实回信 `externalId=790450181`（waiting_approval）/`191643848`（failed），OneBot `get_msg` 复核通过；IM 侧 approval.decide 负例被 `TRUST_UNAVAILABLE` fail-closed（无副作用）。全程无 B 站平台写入。详见 `report/T12_1_IM_APPROVAL_LOOP_2026-11-10.md`。approve 路径/真实评论写入仍属 T12.2 未实测范围。

**实现状态（2026-11-11，DSH 运行时内入站/回信已验证）**：机器人 QQ 风控恢复后，以脱离 DSH 进程树的方式重启 NapCat 并扫码；DSH 重启后插件 IM bridge 成功启动（`components.im.started=true`、`receive/send=true`、`status=available`、`error=null`）。owner 在真实终端建立新鲜保护点 `backup_4a68f411ab3b4448b9e22e78cd096f1a`（cutAt `2026-11-11T14:47:24.882Z`，`protected`）后，owner QQ（2233843382）私聊机器人发送 `{"action":"task.list","input":{}}`：入站事件 `msg:542765618` accepted（2026-11-11T14:48:16.064Z），outbox `outbox_bb181cf255554a4bb9b507872ba5855f` 状态 sent（sentAt 14:48:16.971Z），回执 `externalId=873112629`；OneBot `get_msg` 平台回读确认 `post_type=message_sent`、`raw_message="Task draft: accepted"`、`self_id=275748387`。账本事件 seq 152–155（`im.command.received` → `outbox.pending/sending/sent`）。**approve（真实效果）路径仍未实测**，需要新的真实写授权；详见 `report/DSH_IM_LIVE_2026-11-11.md`。

**实现状态（2026-11-11，approve 路径已真实验收）**：owner 通过 IM 创建 comment 草稿（`task_5d7bfbd57aa44e948d0330fa8bbac877`，入站 `msg:1027562544`，目标 `BV1ZAWM61Evb`）后，在真实 TTY 用 `task resume --go` 重签审批（`approval_dd98d55a4c834b10a4d7558419b80cbe`）并 `approval decide approve --nonce … --confirm --go` 派发：`op_b6f79d169db9490f80b719abf90a788f` confirmed、receipt `externalId=323665792720`、`verification=platform_readback`；task succeeded；三条状态回信（waiting_approval `65359317` / running `2036901350` / succeeded `128067712`）均由 outbox 真实发出。过程中 CLI 在业务成功后误报 `EPERM rename`（Windows 跨进程 `state.json` rename 与读者竞争），已通过 `renameWithRetry` 修复并补 `test/durable-write.test.js` 回归；未重试、未产生重复评论。详见 `report/T12_1_IM_APPROVE_2026-11-11.md`。

**依赖**：T11、T16.2；另需用户对测试会话/主体/消息/回信范围的单独授权。

**目标文件**：`test/manual/im.acceptance.mjs`；必要修正回到 `src/adapters/channels/dsh-im.js` 并重跑 T16.1/T19/T11。

**工作**：先在受控测试环境配置经owner核验的独立备份目的地，建立有效且未超龄恢复点，确认无匹配RecoveryHold；无条件则保持发送阻塞，不能因是测试或dryRun绕过IM保护。随后在已只读验证宿主上绑定测试主体/会话，走授权消息→持久草稿Task→真实人类批准或拒绝→状态回信，优先不产生平台写或付费。验证重投、撤权、生命周期及实际回执，记录脱敏event/Task/notification ID。

**验收**：FR-IM-008。必须有真实入站、人类来源、原 Task 决策和授权状态回信证据；审批 fail-closed 的负例也留证。无授权不发消息，标未实测；无宿主/人类证明标 BLOCKED。契约 Mock、只读探测、HTTP 自造 envelope 都不能替代本项，未通过不得称真实 IM 全功能完成。

#### T12.2：真实 B 站/External 发布验收（可选授权）【验收要求；现状见 §0】

**实现状态（2026-11-10，DM 单动作已真实验收，整体仍 BLOCKED）**：owner 在真实 TTY 中按 `scripts/acceptance/real-dm.mjs` 完成 1 条白名单私信真实写入：收件人 508187015、文本 `hello`、保护点 `backup_2aff9a1b172148d29240c81743da421c`（protected，age 11.8s）、task `task_f6ad8b41f0744c5f881eb746521ba576` succeeded、operation `op_d2f63521d5e1470da2c8e125403003bf` confirmed、receipt `externalId=7706537081688760000 verification=platform_readback`，并用只读 `svr_sync/fetch_session_msgs` 回读确认平台存在该条消息（2026-11-10T13:39:49Z，sender=3546827282450731）。过程中还修复了 DM preflight/dispatch 重复读、`send_msg` 的 UUID `dev_id`/`sender_uid`、平台拒绝码 not_sent 归类与写配额归还（详见 `report/DM_UNKNOWN_OP_EVIDENCE_2026-11-10.md`）。评论、External 投稿、Manual Bundle 发布仍未实测；备份目标与 C: 同盘（非独立故障域），恢复演练未做，故 T12.2 其余部分保持 **BLOCKED**。

**实现状态（2026-11-11，评论单动作已真实验收，整体仍受限）**：owner 提供远程独立备份介质（腾讯云 VM，经 WSL Samba→SSHFS 挂载），在真实 TTY 中完成备份策略保存与 `backup_8e99f036090b41008ac33566d00f4a57` 账本点创建（cutAt `2026-11-11T13:59:05.299Z`，verifiedAt `13:59:16.146Z`，47 文件，`protected`）。随后对热门视频 `BV1mv4Y6rESW` 生成评论草稿（`task_ac3a25534fb34d5e9bbaaf8fc8315d84`，approval `approval_e9291ecebbdc4b6cac274ed065f4f80e`），owner 在真实 TTY 输入一次性挑战并带审批 `nonce` 执行 `approval decide ... --go`：`op_5f916581484f4550a3d6bd9c1baf645a` confirmed，receipt `externalId=323659699648`、`url=...#reply323659699648`、`verification=platform_readback`；独立只读 `x/v2/reply` 回读确认 rpid 323659699648、mid 3546827282450731、文本一致、`state=0`。首次 `approval decide --go` 因未带审批 `nonce` 返回 `APPROVAL_STALE`，零副作用后由 TTY 脚本重试成功。Manual Bundle 与 External 投稿仍未实测，故 T12.2 不整体标 DONE；证据见 `report/P3_REAL_ACCEPTANCE_2026-11-11.md`。

**依赖**：T11、T03、T09；另需用户明确授权账号、内容、动作、额度和发布器执行范围。

**目标文件**：`test/manual/bilibili.acceptance.mjs`、`test/manual/publisher.acceptance.mjs`、`scripts/acceptance/preflight.mjs`、`scripts/acceptance/real-dm.mjs`（owner 在真实 TTY 中运行的引导脚本）。

**工作**：config validate→显式account verify/whoami→只读Browse→评论/审批/白名单DM干跑→Manual Bundle。真实平台写入前还须建立owner核验的独立有效恢复点并确认无匹配RecoveryHold；缺保护条件不得用测试配置或go绕过。真实评论/DM、External投稿逐动作再授权，一次一条最低额度，记录备份cut与操作回执，不批量外发。

**验收**：记录真实回执/verification 与接口差异；Manual 断言和 publisher_receipt 不称平台读回，Bundle 不称已发布，超时不重试。未授权保持未实测，不削弱 T11 自动安全验收；外发内容保留/删除由用户决定，不自动清理。

#### T12.3：真实 Windows/Linux 停机搬迁（环境条件项）【验收要求；现状见 §0】

**方案状态（2026-11-12，owner 选定路线 B；执行单页已预置）**：owner 已确认——目标标签按日期（本次用 `instance_linux_target_20261112`）、验收后必须回迁 Windows、允许把 B 站 Cookie 复制到 Linux 做只读 `account verify`/`platform:bilibili` 重授权、时间窗与本人两侧真实 TTY 操作可行；并选定**路线 B（真实账本跨 OS 导出/导入/验证，不改生产状态）**。预置（2026-11-12 22:58）：目标 Linux 已装/复用 Node v22.23.4、代码解压至 `/home/ubuntu/xiaofeiyu` 且与 Windows HEAD 关键文件 sha256 一致、config 已传（600）、Windows 暂存 `D:\dsh-migration-20261112\`；剩余 30–45 分钟、6 次 TTY 挑战，操作单页见 `report/T12_3_ROUTE_B_RUNBOOK_2026-11-12.md`，执行卡见 `report/T12_3_EXEC_CARD_2026-11-12.md`。复核发现并修复：F11（目标首次激活恢复点，见 §10.3 第15条）与 F12（CLI import 无 runtime 崩溃）；完整路线 A（目标 activate + 回迁）的 **X1 已由 owner 确认**：COS 独立前缀 `/cos-backup/dsh-bili-backups`，连通/读写/改名/原子替换与真实 BackupService 集成探针均通过、费用估算约 ¥1–1.5/月（见 `report/COS_BUCKET_PROBE_2026-11-12.md`），目标 policy 模板见 `report/backup-policy.cos-target.template.json`；X2/X3 不再需要。

**执行结果（2026-11-15，路线 B）**：owner 按 `report/T12_3_ROUTE_B_RUNBOOK_2026-11-12.md` 完成真实生产账本跨 OS 交接：源端 `prepare`（journal seq193，保护点 `backup_42acfa…`）→ `export --out`（seq194，`phase=sealed`，`snapshotHash=jcs-sha256-v1:035418d4…`，74 文件 / 390033 字节）→ `scp` 到目标 → 目标 `import`（`instance_b80efb6231c847bbb1a801ff4ed95f1e`，`phase=imported`）→ `validate`（`phase=validated`，`capabilities=["core:read","core:write"]`，`blocked=[]`）→ 源端 `abort`（seq195，回 `active`，仅留 `lastAborted=migration_cbe993…`）。目标账本：3 个 `failed` 任务各带 `migration` hold（`isSettled=false`、`finishedAt=null`）、7 条审批失效、`pendingOutbox=[]`、`backups={}`、`journalPending=2`（目标自产 `config.revision.updated`/`identity.credential.mismatch`）。证据：`D:\dsh-migration-20261112\evidence\`（12 文件，含 journal 事件与段哈希链、manifest 元数据、两端 manifest SHA256 `70E50B18…`、73/73 journal 段字节复核）；结论、偏差与单页勘误见 `report/T12_3_ROUTE_B_RESULT_2026-11-15.md`。执行中修复 F13（CLI 必填 flag 崩溃）、F14（`export --out` 跨卷 `EXDEV`）、F15（import 结算字段致目标 `STORE_CORRUPTED`），回归见 `test/fix-entry.test.js` 与 `test/migration.test.js`。**未执行**：目标 `activate`、回迁 `disable-target/rollback`、Cookie 复制与平台重授权；故 T12.3 与 T18 仍为部分验收。窗口后已补新保护点 `backup_bf2a3807937346fba9b68e6fa6003abf`（verified，`cutAt=11:51:43.749Z`）。

**执行结果（2026-11-16，路线 A，PASS）**：owner 完成完整两跳搬迁。① 正向：Windows 源 `prepare`（保护点 `backup_7d72b076…`）→ `export`（81 文件 / 405744 字节，`snapshotHash=jcs-sha256-v1:0fca551b…`，cut seq202）→ `release`；Linux 目标 `import` → COS 独立故障域 `backup policy` + 首点 `backup_c30cdeb5…` → `validate`（`capabilities=["core:read","core:write"]`，`blocked=[]`）→ `activate` → `reauthorize`（增 `platform:bilibili`）。② 反向：Linux `prepare` → `export`（86 文件 / 425461 字节，`snapshotHash=jcs-sha256-v1:6f211ff1…`，cut seq213）→ `release`；Windows `import`（`instance_f7d054a9c38e418783366d5203ca4677`，`previousInstanceId=instance_85f9aab97d4a4ebda23400a6ff78f7aa`）→ 首点 → `validate` → `activate` → `reauthorize`（能力 3 项）。实例链 `instance_6c8df66c…` → `instance_85f9aab9…` → `instance_f7d054a9…`；两跳 manifest/receipt 两端哈希逐一一致。终点只读审计（`validateState`/`validateInstance` 通过）：3 个 failed 任务迁移 hold 保留、7 个旧审批全部失效、2 个 IM 绑定待重验、outbox 全终态（10 sent / 1 failed）、`schedulerDisabled=true`、无 pending operation。执行中修复：挑战命令重定向导致 `TRUST_UNAVAILABLE`（执行单 `fcfb47a`）、release receipt 必须在 import 前随包传输、`reauthorize` 只接受增量能力、root 属主包导致 `ubuntu` scp `Permission denied`（`ad1ac56`）。证据：`D:\dsh-migration-20261115\evidence\`、`/home/ubuntu/dsh-migration/evidence/`；详见 `report/T12_3_ROUTE_A_RESULT_2026-11-16.md`。**收尾（2026-11-19 完成）**：B 站 Cookie 已轮换并重验（`credentialRevision=648e70c0…`，`lastVerifiedAt=2026-11-19T08:11:03Z`，mid/昵称与迁移前一致）；Linux 侧 `data`/`credentials`/`code.tar`/两轮包副本已清理（保留 evidence 与 policy 模板）；`dsh-bili-unified.retired-20261116` 已删除。定时备份自 2026-11-16 启用（15 分钟间隔 / 20 分钟窗口）：截至 2026-11-19 已有 **93 个 verified ledger 点**，宿主运行期间隔约 **16 分钟**，最长空窗 **18.8 小时**（DSH 离线过夜）；SMB 断连窗口会留下 `EPERM` failed 点（2026-11-17/18 共 212 个，见 T22 备注）。

**依赖**：T11、T18；另需两系统、受控测试目录和本地人类交接条件。

**目标文件**：`test/manual/migration.acceptance.mjs`。

**工作**：以两系统不同instanceId和v3测试账本执行prepare/release/import/validate/activate，重绑工具/路径/秘密；正常迁移保持historyEpoch、业务键/额度/unknown及RecoveryHold，备份kind不能获取迁移许可。验证产物后以最新账本反向交接，不请求平台写或真实IM发送。需要测试灾备时单独经T21/T22产生新epoch和只读副本，不能混称计划内迁移。

**验收**：记录系统/路径/工具差异及票据，源重启仍禁写，旧Task/outbox不重放，正常迁移不解除既有恢复hold。缺两系统则明确“路径/双目录模拟通过，真实跨OS未实测”；两个本地目录也不证明独立物理故障域或真实磁盘损坏恢复。

### T13：分项交付说明【验收要求；现状见 §0】

**依赖**：T11、T12.1、T12.2、T12.3、T22。每个分项必须已有明确 PASS 或带原因/证据的 BLOCKED/未实测记录后才可汇总；外部真实项 BLOCKED 不阻止 T13 完成受限交付说明，但禁止宣称全功能交付，也不是免除 T17.3 的替代条件。

**目标文件**：获批后的 `TASKS.md` 状态/矩阵与现有 `DESIGN.md`、`SPEC.md` 中需要同步的实际限制；不另建未获要求的报告文件。

**工作**：汇总轻核心/B站/审批CLI/Artifact/IM契约与真实桥接/真实生产/停机迁移/可信备份/只读灾备与scope解冻，以及平台remote预留的实现、依赖、配置顺序、测试证据和限制。独立BackupPolicy默认未配置、保护未就绪禁止受保护派发须写入启用说明；列明旧自动化停用要求，不提供旧账本升级器。

**验收**：52条新增FR和原功能全部追踪，包含T14～T22、T17.3、T16.2/T12.1。真实视频与IM闭环各有实际证据，T22隔离恢复演练必需；分别列verified备份、restoreTested、真实故障域/RPO/RTO及未解冻scope，不能把create成功当灾备完成。原生UPOS/商业生成/X/抖音/remote只按实际范围报告。§9记忆规划单独列待审核，不计已实现；任何必需能力BLOCKED/未实测不得宣称完整交付。

**实现状态（2026-11-15）**：`report/T13_DELIVERY_2026-11-15.md` 已按任务逐项给出 PASS/PARTIAL/BLOCKED、证据与剩余条件，并汇总 T11 自动化证据（check 113 文件、428 项 426 通过 0 失败 2 skip、覆盖率 84.51/68.38/77.58）、独立只读审查（无新 P1，F16 已修复）与 T22 §19.5 覆盖审计（14 场景离线全覆盖）；§4.2 的 52 条新增 FR 逐条映射完整、无孤立 ID。该文件可作为 T11/T13 人工签署材料，但**不等于全功能交付或人工签署完成**。

## 4. 功能与规范验收矩阵

### 4.1 能力分项

下表“真实证据与当前口径”列已按 2026-11-11 §0 更新；2026-11-07/09 历史轮次记录见 §10。

| 能力 | 工作项 | 必需代码/安全验收 | 真实证据与当前口径 | 默认状态 |
|---|---|---|---|---|
| 稳定身份/账本/Task | T02、T14 | 同 MID 轮换、workspace、永久键、partial 未结算、归档恢复 | 已实现并通过离线测试（§0） | 仅轻核心查询，不探测登录 |
| 自主浏览 | T03、T05、T10 | 账号/内容去重、失败隔离、只读限流 | 离线通过；真实在线浏览未实测 | 关闭 |
| 评论/白名单 DM | T06、T07 | 统一审批/策略、额度、目标/正文键、unknown | DM 单条真实成功；评论真实写未实测 | 关闭，评论审批、空白名单 |
| scope 日记 | T08 | >2000 事实、版本/双阶段恢复、隐私 | 已实现；本地临时目录测试通过 | 关闭 |
| Artifact | T15 | 不可变 hash/ACL、链接越界/恢复、实际字节 | 已实现；本地导入与链接防护测试通过 | 外部导入白名单为空 |
| 本地执行/独立生产 | T17.1～T17.3 | 固定阶段、dry、审批、预算、取消/序号/验证 | Linux 真实 MP4＋封面通过（测试 human verifier）；Windows 工具与生产 TTY 人类证明未验 | production/allowLocalProducer 关闭、dry、付费上限 0 |
| 独立投稿 | T09 | Artifact/原 Task 审批、Manual 断言、External 原 Operation resolve | 离线通过；真实投稿未实测 | 关闭、Manual、dry、禁止 auto |
| IM 契约/outbox | T14、T16.1 | 主体会话 ACL、防重/冲突、挑战、可靠通知 | 契约/outbox 已实现并离线通过；真实宿主见 T16.2 | 关闭、空授权、通知关闭 |
| 真实 dsh-im | T16.2、T12.1 | 只读能力/身份核验后薄绑定 | 真实收发/拒绝回信已验证；approve 与 DSH 内组合待验；QQ 当前风控离线 | unavailable，不能 Mock 冒充 |
| 停机迁移 | T18 | v3与epoch、完整账本、恢复hold保留、幂等激活和最新账本回滚 | 双根/双向合成跨 OS 通过；真实双系统未验 | offline，不自动派发旧记录 |
| 可信分层备份 | T20、T22 | 一致cut、ledger/full、故障域与超龄保护、保留/清理引用闭合 | 离线演练通过；真实目的地未核验独立故障域（单盘） | 调度关闭、目的地无默认值，未保护禁受保护派发 |
| 灾备与证据解冻 | T21、T22 | 新epoch/只读、未知区间、旧写者隔离、分scope授权、断电幂等 | 离线故障注入通过；跨机 full 只读恢复 38ms（小样本）；持续 RPO/RTO 未测 | 旧任务/权限/通知hold，不自动恢复外发 |
| 记忆连续性规划 | §9、GATE-MEM | 三重角色共享经历、来源与纠错、未完事项、分类保留、情感与成长、恢复过滤；阶段见 §9.10 | 方向已确认、方案已整理；具体机制待审核，未写入主规范/未实施 | 不启用自动学习或真实对话留存，不扩大权限 |
| 平台/remote 预留 | T14、T17.1、T19 | 无 BV 强依赖、服务隔离、不支持明确拒绝 | 只契约 Mock，非正式能力 | 不可启用，无 SDK/网络 worker |
| 轻量/入口 | T10、T19、T11 | 零重依赖/进程/轮询/探测、按主体查询与取消 | 已实现；离线仪表测试通过 | 仅本插件状态 |

### 4.2 原规范与新增 FR 的逐条映射

原 SPEC 全部章节的归属如下；§3.3 的 Cordis 挂载由 T10 静态核验，§18 错误码由 T02 构造、T10 映射，§22 全章由 T14/T16.1/T16.2/T10/T12.1 分段承接，不能再以“§21～26”笼统跳过：

| SPEC 章节 | 工作项与边界 |
|---|---|
| §1～2 | T01/T14：范围、术语与公共定义；不代表实现完成 |
| §3 | T10/T19：包/运行要求；§3.3 由 T10 核验 cordis.patch.yml |
| §4～7 | T02/T03/T04/T14：配置、凭据、Store、限流/Operation |
| §8～9 | T03/T04：B 站协议与可选 Agent |
| §10 | T02/T14/T10：Task 状态机、结算与恢复 |
| §11～15 | T05/T06/T07/T08/T09：Browse/评论/DM/日记/发布 |
| §16～18 | T10/T02：Coordinator、入口及全部稳定错误码 |
| §19 | T11/T12/T17.3/T19/T22：分层测试与真实/灾备验收 |
| §20 | GATE-0/T01：审核门 |
| §21 | T14/T02/T03/T19：公共、平台与规范化散列契约 |
| §22 | T14/T16.1/T16.2/T10/T12.1：身份、审批、通知及真实桥接 |
| §23 | T15：ArtifactStore |
| §24 | T17.1/T17.2/T17.3/T04/T14：Execution、生产与付费预算 |
| §25 | T18/T12.3：迁移协议与真实跨 OS 验收 |
| §26 | T10/T19：轻量加载及分项交付边界 |
| §27 | T20/T21/T22，以及接入门禁的 T14/T16.1/T17/T18/T19 |

各工作项验收必须追溯这些段落，不因下表只列新增 FR 而删减旧要求。下表覆盖 52 条新增 FR（42 条原新增＋10 条 FR-DR），逐条不得缺项。

| 新增需求 | SPEC § | 工作项 | 可操作验收（除真实项外均先写失败测试） |
|---|---|---|---|
| FR-EXT-001 | §21.1 | T14、T02 | 未知 schema/动作/安全字段拒绝；inputHash 覆盖素材/规格/版本/费用，改参失效审批 |
| FR-EXT-002 | §21.1 | T14 | 同作用域 requestId 并发仅一 Task，同 hash 幂等/异 hash 冲突；accepted 不早于落账，新请求不绕业务键 |
| FR-EXT-003 | §21.2 | T14、T03、T19 | 能力逐项声明，B 站 dm.receive=false；X/抖音未注册，调用不支持，不要求公共 BV |
| FR-EXT-004 | §21.2 | T02、T03、T14 | 凭据/永久键/额度/熔断按服务和稳定账号隔离，Mock 替换平台不得得到 B 站 Cookie |
| FR-IM-001 | §22.1 | T14、T16.1、T10 | 可信 envelope＋本地绑定推导主体；body/Agent/群成员伪造拒绝，撤权/错会话/越 scope 拒绝 |
| FR-IM-002 | §22.2 | T16.1、T18 | 四元消息键同参原 Task、异参冲突；过期/未来时间拒绝，缺 eventId 只读；有效/未决索引迁移保留 |
| FR-IM-003 | §22.2 | T16.1、T10 | 仅草稿/干跑、自有任务查/取消、可信挑战；自然语言不能直接 go，敏感管理/补录/resolve 不可达 |
| FR-IM-004 | §22.2 | T14、T06、T09、T17.2 | 原 Task 审批回流；同决定幂等/冲突拒绝，过期/改参/撤权/迁机拒绝，dry 不消费 go，生产不批准发布 |
| FR-IM-005 | §22.3 | T02、T16.1、T19 | Task/事件/outbox 崩溃同事务；发前重鉴权/限流，未知送达不盲重发、不重跑业务，待办独立保留 |
| FR-IM-006 | §22.3 | T16.1、T19 | 群聊 summary/none，产物只 artifactId；脚本/日记/路径/秘密/未经授权附件不出站 |
| FR-IM-007 | §22.3 | T16.2 | 先只读核验真实宿主来源/生命周期/ID/回执/人类证明，缺失 unavailable/BLOCKED，不安装聊天 SDK |
| FR-IM-008 | §22.3 | T12.1、T13 | 单独授权真实入站→草稿→人类审批/拒绝→状态回信，Mock/只读探测均不能替代；缺条件不全功能完成 |
| FR-ART-001 | §23 | T15 | 七类素材角色、稳定 ArtifactRef，授权源目录普通文件流式 hash/复制，拒绝链接/超限，源不删除 |
| FR-ART-002 | §23 | T15、T10、T16.1 | artifactId 无目录能力；跨 scope/未授权共享拒绝，Runner 仅核心临时目录 |
| FR-ART-003 | §23 | T15、T17.2 | 伪输出清单不能成功；核心独立核文件/媒体/hash 后提交，不可就地改定稿 |
| FR-ART-004 | §23 | T09、T15 | 批准后替换视频/封面被派发前复核拒绝，调用参数不能扩目录授权 |
| FR-ART-005 | §23 | T15、T18 | 相对路径导出实际字节；绝对/越界/跨平台碰撞/链接/额外或缺文件失败 |
| FR-ART-006 | §23 | T15、T18 | pendingImport全字段、realPath/权限复核及rename/索引各崩溃点恢复；封存前清完提交意图 |
| FR-PRO-001 | §24.1 | T17.2、T17.3 | 无 Cookie/Browse/IM/付费服务独立生产真实 MP4/封面；固定阶段合法无配音，Bundle 不通过 |
| FR-PRO-002 | §24.1 | T17.2 | 受信 profile 绑定工具/版本/阶段输入输出；请求 command/args/env、缺脚本/素材及越界规格拒绝 |
| FR-PRO-003 | §24.1 | T17.2、T19 | enabled/allowLocalProducer/人类批准/预检必需；三级 dry 否决，零 spawn/Provider/ready |
| FR-PRO-004 | §24.2 | T17.1 | executionId/attempt/seq、stageRequest 身份/输入绑定；不可变尝试及resume新ID，冲突/乱序/旧 attempt 不推进 |
| FR-PRO-005 | §24.2 | T17.1 | 固定 Runner/无 shell/环境白名单、有界 JSONL/总输出、并发 1；重复 submit 和 spawn 窗口崩溃不盲重开 |
| FR-PRO-006 | §24.3 | T14、T04、T17.2 | 付费先 Operation＋可封顶预算；零预算/无上限拒绝，unknown/resume 累计费用不重置，免费渲染只 Execution |
| FR-PRO-007 | §24.3 | T17.1、T17.2、T10 | cancel≠停止，成功先到保留；未知未结算，旧进程未停禁止 resume，费用不因取消回退 |
| FR-PRO-008 | §24.3 | T17.1、T17.2、T18 | checkpoint 绑定 stage/profile/inputHash/确认 seq/产物；仅持久验证阶段可复用，变更重审，无续帧承诺 |
| FR-PRO-009 | §24.4 | T17.2、T17.3、T09 | 实际媒体/封面/manifest 完整才 ready；partial/干跑均 readyForPublish=false，发布另建另批，失败不重跑生产 |
| FR-PRO-010 | §24.4 | T17.1、T19 | remote 明确 CAPABILITY_UNSUPPORTED，无端口/心跳/任务传输/素材同步服务，不回退 local |
| FR-MIG-001 | §25.1 | T18、T02 | 只兼容本插件 schema/state 版本，拒绝旧插件/未知版本；账本 phase 与 instance activation 双闸门 |
| FR-MIG-002 | §25.2 | T18、T19 | 健康恢复点/hold前置；prepare 冻结新 Task/导入/所有派发含 reserved/outbox，允许在途收尾 |
| FR-MIG-003 | §25.2 | T18 | 归档/日记/素材提交先恢复，export原子seal；一致快照与全部字节/hash，缺失/变动/超限失败 |
| FR-MIG-004 | §25.2 | T18 | 源持久 retired 后才交票据；重启禁写，相同绑定幂等、冲突拒绝 |
| FR-MIG-005 | §25.3 | T18 | 目标新空目录暂停，拒绝额外/越界/链接/碰撞；保留所有账本/素材/消息索引，不带秘密和旧许可 |
| FR-MIG-006 | §25.3 | T18、T19 | 重新绑定身份/秘密/目录/profile/宿主权限，核 MID 保留额度/unknown；未核验能力不开放 |
| FR-MIG-007 | §25.3 | T18 | 健康恢复点/hold、票据/migration/hash/target/人类确认匹配，先记决定后开闸；断电幂等 |
| FR-MIG-008 | §25.4 | T18、T19 | 导入旧挑战失效、Task hold/scheduler 关闭、旧 outbox 不重发，人工 resume 重校验/审批，unknown 先核查 |
| FR-MIG-009 | §25.4 | T18 | abort/disable-target/rollback状态闭环；从目标当前账本反向交接，原快照/config解retired拒绝 |
| FR-MIG-010 | §25.4 | T18、T12.3 | 双 instance/双根目录验证禁写/账本/素材/路径；跨 OS 未测明确标记，不以重启冒充 |
| FR-LITE-001 | §26 | T10、T19 | 默认/状态查询零重依赖 import、spawn、轮询、whoami；cached/unverified 能力只读 |
| FR-LITE-002 | §26 | T17.2、T19 | 缺可选组件仅自身不可用，显式生产预检才查工具；禁用后无新调度，收尾/孤儿不丢账 |
| FR-LITE-003 | §26 | T19、T18 | 无消息中间件/微服务/远程调度，按需本地进程；暴露归档/永久索引容量与积压 |
| FR-LITE-004 | §26 | T11、T13 | 核心/B站/IM契约与真实桥接/生产/迁移分别报告；真实媒体必需，Mock 与 BLOCKED 不计全功能完成 |
| FR-DR-001 | §27.1 | T20、T02 | `kind=backup` 不等于迁移票据、恢复导入不授予派发权；无有效点只残存证据并报 RECOVERY_REQUIRED，拒绝空账本伪装恢复 |
| FR-DR-002 | §27.1 | T14、T20、T22 | 每次真实平台写/External/付费/IM发送均须独立故障域＋未超龄有效点＋无hold；各入口零受保护派发，在途回执仍落账 |
| FR-DR-003 | §27.2 | T20、T15、T08、T17.1 | 短暂 checkpointFence 同界捕获账本/键/额度/outbox/引用清单；大媒体事务外复制，失败不成新点、不遗留永久栅栏 |
| FR-DR-004 | §27.3 | T20 | manifest/configRevision/timeZone齐备，JCS-SHA256金标准；排除秘密/nonce/写者票据，ledger缺媒体标unavailable，full缺对象失败 |
| FR-DR-005 | §27.4 | T21、T02 | 独立只读恢复入新空目录，保workspace/稳定账号并开新historyEpoch；阶段映射一致，旧审批/通知/scheduler关闭 |
| FR-DR-006 | §27.5 | T21、T22 | 记录不确定区间；结构化scope与unknownExposure匹配，改Cookie、新requestId、新epoch不清除风险 |
| FR-DR-007 | §27.5 | T21、T14 | 证据须覆盖范围方可修复；缺原ID只写recoveredFact；not_sent需证明未执行，裸seq或修改时间不采信 |
| FR-DR-008 | §27.6 | T21、T22 | authorize≠migration activate；外部隔离证据＋分scope人类确认，无force开关，迟到冲突立即重冻 |
| FR-DR-009 | §27.7 | T21、T20 | RecoveryCase字段/phase完整；recovery.json两阶段决定→state→committed→instance，任一断电点fail-closed |
| FR-DR-010 | §27.8 | T22、T19 | §19.5逐条通过并报告年龄/只读耗时/缺口；create/verify不等于演练，各派发入口同闸 |

表中 FR-PRO-009 的“partial/dry”均要求 `readyForPublish=false`；任何 Task 的成功显示不替代真实媒体验证或平台发布回执。FR-DR 各行的自动验收只在隔离临时目录与注入样本上运行，不请求真实网络、凭据撤销、远程关机或外发；RPO/RTO 是待测设计目标，未经演练不得称 SLA。

#### T19 场景追溯表

| 场景 | FR / SPEC | 必须通过的可判定证据 |
|---|---|---|
| T19-01 默认加载 | FR-LITE-001 / §26 | 无重依赖、网络、spawn、轮询；能力只读 |
| T19-02 禁用/缺依赖 | FR-LITE-002 / §26 | 仅目标能力unavailable，核心查询可用 |
| T19-03 B站缺密钥 | FR-EXT-001/004、FR-ART-001、FR-LITE-001 | 结构化缺凭据/能力错误，其他本地能力可用 |
| T19-04 越权文件 | FR-ART-002、FR-EXT-004 | 目录穿越/链接/跨scope均拒绝，无字节外泄 |
| T19-05 未注册工具 | FR-PRO-002/005、FR-LITE-002 | 预检BLOCKED，零spawn，核心仍可查 |
| T19-06 三级dry | FR-PRO-003 / §4.6 | 全真值表通过，零工具/付费/ready |
| T19-07 预留未启用 | FR-EXT-003、FR-PRO-010、FR-LITE-002 | 明确CAPABILITY_UNSUPPORTED，不回退/注册 |
| T19-08 缺运行工具 | FR-PRO-002、FR-LITE-002 | 工具缺失只阻塞生产，无隐式安装/探测 |
| T19-09 禁用仍探测 | FR-PRO-002、FR-LITE-002 | 禁用路径无ffmpeg/ffprobe调用 |
| T19-10 参数/输出边界 | FR-PRO-005 / §24.2 | 无shell注入，JSONL/总输出限长且可收尾 |
| T19-11 dry跳过输入 | FR-PRO-003 / §24.1 | 缺输入仍明确阻断，不能借dry伪造ready |
| T19-12 禁用仍可预检 | FR-EXT-003、FR-PRO-001～003 | 只读预检不启用、不执行、不扩大权限 |
| T19-13 无B站生产 | FR-PRO-001/004 | 无Cookie可建生产Task，执行身份/输入绑定 |
| T19-14 无宿主通知 | FR-IM-005/007 | outbox独立未决，不重跑业务、不冒充送达 |
| T19-15 越权go | FR-IM-003/004 | Agent/正文批准/旧挑战均拒绝 |
| T19-16 重复付费 | FR-PRO-006、FR-DR-002/006 | 原Operation/预算占用防重，unknown不重置 |
| T19-17 迁移空目录 | FR-MIG-005/008、FR-LITE-002 | 目标暂停导入，不覆盖，旧任务不自动重放 |
| T19-18 正常迁移 | FR-MIG-001/006/007/008 | epoch/键/额度连续，重绑后才按能力激活 |
| T19-19 灾备重置 | FR-DR-002/006/009、FR-LITE-001 | 新epoch/请求不洗白hold，恢复不自动外发 |

#### T22 场景追溯表

| 场景 | FR / SPEC | 必须通过的可判定证据 |
|---|---|---|
| T22-01 损坏恢复 | FR-DR-001/005 / §27.1/27.4 | 原件保全、只读新目录，不初始化空账本 |
| T22-02 保护派发 | FR-DR-002 / §27.1 | 无点/超龄/hold零新派发，在途回执可落账 |
| T22-03 一致快照 | FR-DR-003 / §27.2 | cut同界、epoch/configRevision/timeZone完整 |
| T22-04 提交/引用故障 | FR-DR-003 / §27.2 | 崩溃可收尾，引用固定，无永久栅栏/半有效点 |
| T22-05 账本恢复材料 | FR-DR-004 / §27.3 | 完整账本/键/归档可恢复，媒体覆盖如实标注 |
| T22-06 恢复源一致 | FR-DR-003 / §27.2 | sourceStateHash/snapshotHash及文件字节一致 |
| T22-07 媒体覆盖/保留 | FR-DR-004 / §27.3 | ledger/full语义正确，最后有效full不被淘汰 |
| T22-08 包外恢复/哈希 | FR-DR-004/010 | 便携full闭合，路径/哈希/缺对象失败可检测 |
| T22-09 主库丢失重建 | FR-DR-001/005 / §27.1/27.4 | 新instance/epoch和父恢复点完整，旧事实不伪造 |
| T22-10 冻结生命周期 | FR-DR-005/006/009 | scope组合、授权两阶段、冲突再冻结均fail-closed |
| T22-11 证据核查 | FR-DR-007 / §27.5 | 原Operation或recoveredFact唯一，冲突/not_sent证据受控 |
| T22-12 旧写者隔离 | FR-DR-008 / §27.6 | 失联/PID/租约不足，外部隔离证据齐全才可解冻 |
| T22-13 分scope解冻 | FR-DR-008/009 | 仅授权scope放行，其余hold及旧任务继续冻结 |
| T22-14 零重放 | FR-DR-002/010 / §27.8 | 新request/Cookie/epoch及所有入口均不能重复外发 |

## 5. 测试命令与证据（已实现并执行；结果见 §0 与报告）

以下命令面向 Git Bash/Node 22+。T19 已实现对应包脚本（`package.json` 的 check/test/test:coverage），2026-11-09/11 已实际执行，当前结果见 §0。所有自动测试默认拒绝真实网络/付费服务和真实用户目录写入；人工程序使用 `.acceptance.mjs`，不混入 `.test.js/.test.mjs` 自动发现，也不能以 skip 充当验收通过。

### 5.1 全源码语法检查与离线自动测试

```bash
set -e
node --check "D:/workbuddy_space/dsh-bili-unified/cli.mjs"
while IFS= read -r -d '' file; do
  node --check "$file"
done < <(find "D:/workbuddy_space/dsh-bili-unified/src" "D:/workbuddy_space/dsh-bili-unified/test" -type f \( -name '*.js' -o -name '*.mjs' -o -name '*.cjs' \) -print0)

mapfile -d '' test_files < <(find "D:/workbuddy_space/dsh-bili-unified/test" -type f \( -name '*.test.js' -o -name '*.test.mjs' \) -print0)
(( ${#test_files[@]} > 0 ))
node --test --test-reporter=spec "${test_files[@]}"
node --test --experimental-test-coverage --test-reporter=spec "${test_files[@]}"
```

目标包脚本等价执行全部递归源码/测试，不能仅入口 `node --check`，不能漏 nested adapters/production/runner/test helpers：

```bash
npm --prefix "D:/workbuddy_space/dsh-bili-unified" run check
npm --prefix "D:/workbuddy_space/dsh-bili-unified" test
npm --prefix "D:/workbuddy_space/dsh-bili-unified" run test:coverage
```

各项先跑指定文件，例如：

```bash
node --test --test-reporter=spec "D:/workbuddy_space/dsh-bili-unified/test/approval.test.js"
node --test --test-reporter=spec "D:/workbuddy_space/dsh-bili-unified/test/migration-crash.test.js"
```

### 5.2 真实本地媒体：独立、必需、非平台写测试

先通过可信本地管理流程配置测试 profile 的 ffmpeg/ffprobe **绝对路径**、版本范围、允许源目录/工作目录及人类审批；不得靠扫描 PATH、安装工具或单个环境标志代替生产授权。验收程序先检查该隔离配置，缺项直接失败并报告 BLOCKED，不产生 skip/pass；网络请求一律拒绝。

```bash
node --test --test-reporter=spec "D:/workbuddy_space/dsh-bili-unified/test/manual/local-production.acceptance.mjs"
```

期望证据：无 Cookie/商业 provider 环境、真实 MP4/封面、ffprobe/解码结果、带音轨字幕及合法无配音样本、manifest/hash、原生产 Task/审批/阶段结果。设置为必需的 T17.3 单独记录，普通 `npm test` 通过不自动代表本项通过。

### 5.3 备份与灾备：离线故障注入与隔离恢复演练

T20/T21/T22 的自动验收全部在隔离临时目录运行，以注入型 BackupService/Storage 触发栅栏超时、flush 失败、缺字节、摘要不符、满盘和断电；不访问真实网络、不撤销凭据、不关机、不发消息。真实物理介质、独立故障域与跨 OS 灾备未测须单列，不用模拟结果冒充演练通过。

```bash
node --test --test-reporter=spec "D:/workbuddy_space/dsh-bili-unified/test/backup-coverage.test.js"
node --test --test-reporter=spec "D:/workbuddy_space/dsh-bili-unified/test/recovery-gates.test.js"
node --test --test-reporter=spec "D:/workbuddy_space/dsh-bili-unified/test/disaster-recovery.integration.test.js"
node --test --test-reporter=spec "D:/workbuddy_space/dsh-bili-unified/test/manual/disaster-recovery.acceptance.mjs"
```

期望证据：实际恢复点年龄、checkpointFence 释放、ledger/full 覆盖差异、最后有效 full 的保留、只读恢复耗时、未解冻 scope 及 RecoveryHold 清单。仅 `backup create/verify` 成功不得称为恢复演练通过（FR-DR-010）。

### 5.4 真实外部项

T12 的三个分项不纳入自动命令；只读宿主探测不发送试探消息。收到具体环境和单独授权后才按目标人工程序执行并记录实际命令/回执。没有授权写“未实测”，没有能力写“BLOCKED”，不运行真实账号批量操作，不借测试安装 SDK、网络 worker 或付费服务。

## 6. 本期、预留与外部阻塞清单

### 本期必须有的实现与验收

- 轻核心、稳定身份/workspace、事务与完整事件归档、统一主体/审批/网关、全部原 B 站读写与日记/Task 安全要求。
- Artifact、独立 Local Runner、local-slideshow-v1 的真实 MP4/封面、可控取消/恢复/费用接口；生产不绑定 B 站登录或商业 provider，不自动发布。
- 独立 Artifact 发布、明确 Manual/External、可信本地人类 complete/resolve、unknown 原 Operation 核查。
- IM 契约/outbox、真实宿主能力探测及条件具备后的薄桥接；真实入站/授权人工审批或拒绝/回信是该接入完成门槛。
- 同插件兼容 schema 停机搬迁、最新完整账本/素材/消息索引、旧端退役/目标暂停/幂等激活/最新账本回滚；双根实例验证。
- 可信分层备份（一致恢复点、ledger/full、manifest 校验、按 tier 保留底线）、只读灾备恢复与证据分 scope 解冻，以及平台写/付费/生产/通知/迁移各入口共用同一恢复门禁。
- 所有新增 FR 的安全/轻量/跨模块测试、全源码语法检查和分项交付说明。

`BackupPolicy` 由 owner 管理并落在 `<dataDir>/backup-policy.json`，`config.example.json` 不含备份策略示例（策略独立于普通配置）。策略文件与调度已接线并有离线测试；2026-11-11 修复 F01/F06 后，策略需含 owner 核验的结构化故障域字段（sourceRoot/destinationRoot/verifiedBy/verifiedAt/independent），缺少、同域或策略变更后无新点时真实平台写/付费/IM 保持 fail-closed。真实数据目录当前仍为 `unprotected`（同盘、未核验独立介质），见 §0/T20。

### 仅契约/Mock 预留，不计真实能力

- remote ExecutionBackend、X/抖音 PlatformAdapter：明确不支持，不安装 SDK、不轮询、不监听端口、不实现跨机任务传输/接管。
- 生产文案 LLM、生图、TTS 商业 provider：可选接口与 Mock；不强制商业接入、默认付费上限 0，真实启用另行授权和成本封顶。

### 本期明确不做

- 原生 UPOS/archive submit、完整视频编辑器、内置 Whisper/通用抽帧理解。
- 旧插件配置/账本导入、0.1 草案账本自动升级、不兼容 schema 转换、在线热迁移、双端接管/多机共享 JSON。
- B 站收件箱/评论或 @ 自动监听、自研 QQ/微信 SDK、桌宠/RVC/唱歌、全 DSH 状态聚合；角色连续性与成长纳入 §9 后续规划，不属于当前 0.2.1-draft 的已实现能力。
- 多账号群控、陌生人群发、刷量/绕风控、默认点赞投币关注、分布式调度和复杂 Web 设置 UI。
- 备份内置云 SDK、跨机实时双写、共识/分布式租约服务、恢复时自动撤销凭据或远程关机；物理故障域独立性只由 owner 核验声明记录。
- 长期记忆的自动学习、默认完整对话留存、跨账号/跨主体自动共享偏好，以及记忆写入授权或记忆绕过审批、额度与恢复门禁。

### 当前外部阻塞（不替代代码进度）

| 条件 | 受影响项 | 解除/报告规则 |
|---|---|---|
| 修订稿尚未批准 | 全部实施项 | 用户明确批准 GATE-0；方向已确认不用重选 |
| DSH 实际服务/消息/人类证明未核验 | T16.2、T12.1；实际 DSH 入口部分 | 先只读证据；缺失 fail-closed，不阻塞离线核心/本地生产 |
| 真实 IM 消息/回信未授权 | T12.1 | 单独批准测试会话/范围；未授权不发送、不称已完成 |
| 受信 ffmpeg/ffprobe、目录及执行授权未提供 | T17.3、生产完成门槛/T11 | 用户显式配置并实际生成验证 MP4/封面；仅该生产能力不可用，非真实 B 站授权事项 |
| B 站账号/动作授权与 External 接口未验证 | T12.2 | 只读先行、逐动作最低额度授权；未实测不能说平台写已验证 |
| 真实跨 OS 迁移的目标 activate/回迁未执行 | T12.3 | **已关闭（2026-11-16）**：路线 A 完成，Windows→Linux `activate`/`reauthorize` 与回迁 Windows `activate`/`reauthorize` 全部通过，实例链 `instance_6c8df66c…` → `instance_85f9aab9…` → `instance_f7d054a9…`，两跳摘要一致，见 `report/T12_3_ROUTE_A_RESULT_2026-11-16.md` |
| owner 未确认独立故障域目的地与介质 | T20 保护门禁、T12.1/T12.2 前置、T12.3、T13 | 离线备份与注入演练仍可实施；缺未超龄有效点时受保护派发保持 fail-closed，同盘多份不称独立故障域 |
| 真实介质损坏/异地恢复环境不可得 | T22 真实项、T13 | 隔离临时目录故障注入必做；RPO/RTO 只报实测值，物理损坏与跨 OS 恢复标未实测 |
| GATE-MEM 具体记忆机制待审核 | §9 的实现与运行时启用 | 三重角色方向及文档写入已确认；机制批准前不写入 DESIGN/SPEC、不实施、不扩 FR 基线、不升级账本 schema |
| 平台/宿主身份或本地人类证明不足 | 对应敏感入口及真实go | 不降格相信 body/--confirm/进程身份，不扩大权限；本地敏感管理/真实go不可用，但离线代码与替身测试可继续；保留不可用原因 |

## 7. D/R 审核映射与回复模板

D-01～D-18、R-01～R-13 沿用上一版；D-19/D-20 与 R-14/R-15 为本次灾备增补。§9 的记忆机制仍是待 GATE-MEM 审核的规划，尚未占用 D/R 编号，也不计入本轮 52 条 FR 基线。

| 决策 | 任务与审核重点 |
|---|---|
| D-01 / R-01 | T02/T14：统一轻核心，不拼接旧运行时 |
| D-02 / R-02 | T03/T14：Node 22、公共引用、可选 B 站协议 |
| D-03 / R-04 | T04/T06/T17：模型可选，无模板默认 auto，无商业依赖生产 |
| D-04 | T14/T19：权限/键/预算同事务，派发二次闸门 |
| D-05 | T02/T14/T09/T16.1/T17：unknown 不重试/不清理，不以取消当未执行 |
| D-06 / R-05 | T02/T08/T18：跨进程锁、归档/提交恢复、完整迁移 |
| D-07 / R-03 | T06/T10/T17/T19：默认关闭/三级 dry、人工审批与 auto policy 分开 |
| D-08 | T07：白名单/互关 DM，非收件箱/IM |
| D-09 | T08：scope、完整事实、双阶段提交与修订 |
| D-10 / R-06 | T09：生产/发布分离、Manual/External、不支持不降级 |
| D-11 / R-07 | T10/T16：惰性宿主/CLI、插件内任务，不做完整 UI |
| D-12 / R-08 | T13：接替前停旧平台自动化，不导入旧账本 |
| D-13 / R-09（含D-17/D-18公共契约） | T14/T19：四类独立契约、禁用零重依赖/进程/轮询/探测 |
| D-14 / R-10 | T15/T17/T11：真实 MP4/封面、独立执行、费用/取消/检查点 |
| D-15 / R-11 | T16/T12.1：先只读探测、可信人类、可靠通知与真实闭环 |
| D-16 / R-12 | T18/T12.3：已选停机迁移、源禁写、目标暂停、最新账本回滚 |
| D-17 / R-13（同时归入R-09） | T14/T17.1/T19：X/抖音/remote 只契约 Mock，不支持明确拒绝 |
| D-18 / R-09 | T02/T14/T19：MID/workspace、不可伪造审批、永久键与未决事实 |
| D-19 / R-14 | T20/T22：一致恢复点、ledger/full 分层、独立故障域与未保护/超龄停发 |
| D-20 / R-15 | T21/T22：只读新 epoch、不确定区间、旧写者隔离、分 scope 证据解冻且不自动重放 |

本次请求的是**修订稿批准**，不是再次选择已确认方向。可以只回复：

```text
GATE-0（0.2.1-draft）：批准 / 不批准 / 有条件批准
R-01～R-15 及 D-01～D-20：按修订基线确认；需要调整的编号与具体约束：
第 8 节跨文档表述对齐结果：
GATE-MEM（§9 具体机制、实施范围及留存策略；三重角色方向已确认）：批准 / 不批准 / 有条件批准；机制批准前不写入主规范、不实施、不升级账本 schema
如有条件批准，允许执行的任务/子项及仍阻塞项：
真实 IM、真实平台写、本地工具执行授权、备份目的地与故障域核验：另行按各项范围确认，不随 GATE-0 自动授予。
```

## 8. 本轮一致性复核与已统一口径

第 1～6 条为首轮交叉审查后已同步到 DESIGN/SPEC/TASKS 的确定基线，第 7～11 条为灾备与记忆增补口径；以下均是实施和测试应遵守的确定基线，不是待实施者自行选择的分支，用户对修订稿的审核仍未完成。DESIGN 的状态行、引言与 §13/§14 尾注，以及 SPEC 的状态行、引言、§19 验收、§20 审核门尾注与 §27.8 已同步更正：TASKS 现为 0.2.1-draft，已映射账本 v3、FR-DR-001～010 与 T20～T22；示例配置及旧审查摘要未因此修改。本节保留 2026-11-07 文档同步快照；代码已于 2026-11-09/11 实施并通过离线测试，2026-11-11 当前状态见 §0。本次仅消除文档状态与局部术语不一致，不解除 GATE-0 或 GATE-MEM。

1. **Manual账本时点**：待审批/待人工期间保留Publish/Task及pending业务索引，不伪造已派发Operation。仅不存在已派发/unknown操作的Manual任务，在本地人类complete时创建唯一manual_confirmation confirmed Operation；External核查只能更新原Operation。
2. **公共字段与身份**：AccountRef/ContentRef平台无关，aid/cid/tid使用platformData，WBI留在协议层；IM键包含adapterId/botAccountId/conversationId/eventId；scope日记采用SPEC §14的scopeKey路径。
3. **三类派发上下文**：平台写/付费使用OperationContext，免费本地阶段使用ExecutionDispatchContext，通知使用OutboxDispatchContext；共享权限/迁移栅栏但不重复建Operation，生产Runner不承接上传或平台凭据。
4. **按能力激活**：允许仅启用已核验的非平台能力，activation中须持久禁用未核验平台及其他组件；不把部分能力通过称为全量迁移成功，不自动恢复旧任务/通知。
5. **无回滚旁路**：source release后，即使目标尚未激活，也必须先持久禁用目标及旧票据，再以目标所持最新账本反向交接；拿不到状态/最新账本则阻塞，不从原快照便捷恢复源端。
6. **输出与完成证据**：免费本地视频须有实际可解码MP4及可读封面，不能用Bundle、进程退出或Mock替代；任务结算与通知送达分离，未决通知所依赖的最小归属/权限记录保留。
7. **备份与迁移票据分离**：`kind=backup` 只用于恢复，`kind=migration` 只用于交接派发权；备份包不含秘密、审批 nonce 与有效写者/迁移票据，恢复导入绝不直接授予派发权。
8. **保留底线按 tier**：最近/日/周保留集合之外，不得删除最后一个有效账本恢复点、最后一个有效 full 点、调查固定点或其他备份仍引用的对象；ledger 数量增长不能挤掉唯一完整媒体备份，`verify` 通过不等于 `restoreTested`。
9. **historyEpoch 语义**：正常停机迁移保持同一 epoch 与 seq 连续；灾备恢复创建新 epoch 并记录 `parent={backupId,sourceHistoryEpoch,cutEventSeq,snapshotHash}`，旧分支只读。跨 epoch 的裸 `seq` 不比较、不推断缺口。
10. **恢复门禁同闸**：RecoveryHold/未保护状态与迁移栅栏、dryRun、审批一起进入同一预留事务；普通 config、任务 resume、Operation resolve、迁移 activate 均不能覆盖，迟到冲突证据立即重冻该 scope。
11. **记忆仍是规划**：§9 的记忆分层、遗忘与恢复过滤未取得 GATE-MEM 批准，不占用 FR/D/R 编号、不改动账本 schema，也不构成任何实现或真实环境验证证据。

静态验收需确认23个主任务ID（T00～T22）及子项唯一、依赖无环、独立生产无B站/IM/商业服务依赖，新增52条FR（含 FR-DR-001～010）均逐条映射，备份/恢复入口不绕统一派发闸门。文档静态检查不等同代码测试或真实集成通过。

## 9. 记忆与角色连续性规划【方向已确认，具体机制待 GATE-MEM，未实施】

小飞鱼同时承担共同积累经历的伙伴、可靠贴心的助手和具有稳定性格及成长轨迹的独立角色。用户已确认三者都需要，并于 2026-11-20 要求将讨论方案写入文档。后续记忆围绕连续性、真实性和情感组织：既保存发生过什么，也保存当时为什么重要、哪些事情尚未结束，以及后来发生了什么变化。

本节保留“事实＋偏好＋经验”的来源与更新分类，增加经历、相处理解、未完事项和角色成长的组织方式。以下机制是待细化的设计，文档写入不启用运行时采集或原文留存。机制批准后先回写 DESIGN/SPEC，补齐新 FR、任务映射与 schema 方案；当前不新增 T00～T22 之外的任务 ID，不升级账本 v3，不将规划计入已实现能力。

### 9.1 三重角色目标与来源分层

| 维度 | 重点保留 | 应体现的行为 |
|---|---|---|
| 伙伴 | 共同经历、重要表达、称呼与习惯、约定及彼此边界 | 能接住未完的话题，记得具体细节，尊重后来发生的变化 |
| 助手 | 目标、进展、工作方式、有效和无效的方法、待解决的问题 | 跨会话接续工作，减少重复询问和重复错误，履行已接受的约定 |
| 独立角色 | 稳定风格、实际接触的内容、兴趣、观点与修正原因 | 保持辨识度，能提出不同意见，也能依据新经历修正认识 |

三者共享同一段历史，通过不同视图使用记忆，不创建互相独立的三套事实库。“经验”是归纳结论，“经历”是某次具体事件，不能用经验标签替代经历。

| 分类 | 内容与来源 | 更新和使用规则 |
|---|---|---|
| 事实 `fact` | 业务结果来自 Task/Operation/Event/Receipt/Artifact；互动事实来自未来摄取入口核验并提交的消息/表达事件 | 业务账本保持结果权威；互动记录只证明谁在何时表达过什么，不自动证明表达内容为客观事实 |
| 偏好 `preference` | 用户明确表达或确认的取向；角色偏好来自受控初始设定或经批准策略接纳的成长记录 | 分别绑定主体、情境和来源，仅在对应 scope 与适用条件下生效；不以熟悉程度扩大权限 |
| 经验 `experience` | 由已保留经历推导的理解或倾向，附样本、反例与算法版本 | 属于可修正的推断；不能单独驱动外发、auto 策略或付费调用 |

每条陈述还要区分四种证据身份：系统实际观察到的结果、用户自述、角色已经作出的表达、模型推断。例如“用户说当时很难过”可由消息来源核验；“用户一直很消极”是另一项推断，不能由前者直接升级而来。角色说过“我很高兴”记录为当时的表达，话中涉及的其他事实仍需分别核验。初始角色设定来自受控配置，不冒充过去发生的经历。

以下不变式适用于全部视图：

1. **记忆不授权**：记忆不产生、替代或延长人工审批挑战，不绕过 dryRun、额度、迁移栅栏、`RecoveryHold` 或备份保护门禁。约定、熟悉程度和角色偏好都不能改变这一点。
2. **按范围采集**：只接入明确启用、能够核验主体的消息入口。默认仅保存最小结构化转述及来源元数据；完整聊天不默认落盘。精选原话作为可选能力，具体范围及启用条件见 §9.7。
3. **来源可回溯**：每条保存来源类型、稳定引用、来源 revision、证据摘要及 epoch。只有摘要 hash 而没有可读证据时，不能据此恢复原话或声称原文已验证；无可核验来源的内容只能作为隔离的未验证候选，不进入有效记忆或对外输出。
4. **身份稳定且隔离**：按 workspace、已核验的平台账号及 IM principal 归属，绑定角色身份；不以 Cookie 摘要、模型名、机器路径或进程作为记忆身份。同账号换凭据、换模型或迁机不重建人物历史；跨通道映射需明确核验，不能靠昵称合并。
5. **私有不外溢**：私人经历、偏好和日记不进入公共日记、群聊或平台写正文；读取、组合上下文及出站均检查受众，遵守 FR-IM-006。派生摘要和角色反思继承来源的私有边界。
6. **表达不制造事实**：读过字幕不能写成看完视频，独自浏览不能写成双方共同参与，未收到回执不能记作已完成；断线和恢复缺口保留未知，不补写离线经历。

### 9.2 条目结构与版本化

以下是字段职责草案，正式 schema 及迁移方案在 GATE-MEM 后落入主规范：

| 字段组 | 计划内容 |
|---|---|
| 身份与分类 | `id、kind、scope、subjectRefs、personaRef、payload`；区分用户偏好、角色兴趣及共同经历的归属 |
| 来源与派生 | `provenance、evidenceType、verification、derivedFrom、derivationVersion`；记录事件/消息/任务/产物引用与版本 |
| 时间 | `occurredAt、recordedAt、createdAt、validFrom、validUntil、lastConfirmedAt`；发生时间不明时保留未知或区间，不用写入时间代替 |
| 状态与修订 | `status(active/superseded/revoked/expired/disputed/revoked_unknown)、revision、supersedes、historyEpoch` |
| 适用与保留 | `applicability、retentionClass、privacy、redactionState`；与语义类别分开，不对所有偏好套用相同 TTL |
| 关联与召回 | 经历、话题、约定、目标的稳定引用，以及 `confidence、salience`；可信程度与重要程度分别计算 |

- 变更使用 add/revise/supersede/revoke/tombstone，禁止无版本覆盖。普通修订递增 revision，替代记录保留 supersedes 链；历史保留受 §9.4 删除规则约束，不以“版本不可变”为由永久保存已要求删除的正文。
- 相关事件、记忆变更和审计在同一逻辑事务提交。带 `expectedRevision` 的并发冲突拒绝；核查来源与适用时间后仍无法解释的矛盾转 `disputed`，不能以后写入或较新文件时间自动取胜。
- 明确的偏好变化记录为时间上的更新，例如“以前喜欢 A，现在改为 B”；旧版本不再指导当前行为，但仍可在允许的历史查询中说明变化。用户明确偏好优先于关于该用户的推断，不把小飞鱼自己的偏好同步改成相同内容。
- 在同一来源、投影版本和配置下，事实投影应可重复构建且 hash 稳定；与业务账本冲突时以账本为准，将不一致投影隔离并核查，不反向改写账本。互动事实也只能重建到已保留的来源精度，不能由结构化转述补造原话。
- `verification` 表示相应证据身份被核验的范围；确认“用户说过 X”不等于确认 X 的外部真实性。记忆被检索、复述或写入日记的次数不构成新的独立证据，不自动提升置信度。
- 来源纠正、撤回、删除或输入版本变化时，相关经验、摘要、相处理解和缓存先失效，再依据仍有效的来源重算。提升推断置信度需要新的有效证据及已批准的更新策略；不能仅靠模型自评晋级。
- `revoked_unknown` 仅用于恢复时无法证明撤回集合完整的隔离状态，不表示已经确认撤回，也不是普通修改动作；经本地人类重新核验后才可转为有效、撤回或删除状态。

### 9.3 经历组织 情感与角色成长

以下是引用同一来源的组织视图，不要求建立六套独立存储：

| 视图 | 保留内容 | 接续方式 |
|---|---|---|
| 具体经历 | 背景、参与者、实际参与方式、转折、结果、重要原因和证据 | 能回答那次发生了什么，并关联前因与后续 |
| 未完事项 | 当前话题、目标、阻碍、下一步和完成条件 | 下次接着聊或做；区分愿望、提议、已接受约定、完成和取消 |
| 共同片段 | 有意义的表达、共同完成的事、称呼、日常愉快片段 | 在相关场合自然回忆，避免只保留冲突或强烈情绪 |
| 相处理解 | 沟通方式、何时先倾听、边界、误解及修复过程 | 依据具体经历调整回应，允许用户纠正 |
| 稳定自我 | 核心风格、原则、兴趣、观点及变化原因 | 角色跨会话保持辨识度，同时允许有根据地发展 |
| 反思经验 | 新认识、支持样本、反例、适用范围和旧版本 | 将经验用于建议，保留不确定性与修正路径 |

重要经历至少关联“发生了什么、为什么重要、后来怎样变化”。例如，在双方一起制作视频的场景中，同一事件可以关联任务进展、用户希望怎样获得反馈，以及小飞鱼对某种表达方式的看法；一次纠正应更新所有受影响的视图，不产生三套相互矛盾的历史。

情感记录带时间、对象、来源及后续反馈。一次紧张、疲惫或难过只描述当时情境，不能固化为人格标签；用户自述的感受与模型判断分开。重要经历可长期保留，但主动提起仍取决于当前相关性、用户边界和近期提及情况，尤其不能反复唤起痛苦经历。用户长时间未互动不扣“好感度”，不触发责怪、冷落、索取陪伴或虚构等待经历。

角色变化分三种速度：核心风格和处事原则缓慢变化，需受控版本更新；兴趣和观点可随真实接触的内容、讨论与反馈逐渐变化，并保存原因和反例；短期表达状态随情境消退，不通过随机情绪值改写性格。第一版就保存角色档案和变化历史，后续再开放经批准的自动反思策略。角色档案只约束表达与偏好，不能改写工具权限、审批或事实规则。

用户偏好与角色偏好可以不同。执行任务时遵循用户目标和明确要求；开放讨论时，小飞鱼可以解释自己的判断，也可以依据新证据修正。若二者冲突，提出建议而不擅自改变任务。关系发展记录具体理解和相处方式，不用单一亲密度替代。

当前日记（T08）是事实投影；后续可在受众允许的范围内叙述记忆。日记正文、阶段摘要和角色反思都不能互相充当新的事实源；模型生成的解释不反向修改来源。事件热缓存（2000 条）不是历史留存上限。重要互动与原话片段（启用后）需要独立纳入记忆保存范围，不能只存在于可重建的日记正文中；缺失记录不等于事情未发生。

### 9.4 分类保留 遗忘与备份恢复

降低召回频率、状态过期、撤回和物理删除具有不同语义：

| 类型 | 保留与失效规则 |
|---|---|
| 短期情境和状态 | 到期后不再当作当前状态；允许保留的历史经历仍可解释当时情境 |
| 长期偏好和相处理解 | 随时间降低新鲜度，必要时自然确认；明确期限或当前反证优先，不因一次未提及就自动遗忘 |
| 明确边界和已接受约定 | 持续至修改、完成或撤回；低频使用不导致失效，另有有效期的按约定处理 |
| 重要共同经历 | 可降低主动召回频率；不因少提及而自动消失，也不保证所有经历永久保存 |
| 推断经验 | 来源改变、反例积累或超出适用范围时失效或降级，按策略重算 |
| 显式要求遗忘的内容 | 先禁止使用，再清理正文、历史副本及派生内容，保留不含被删除正文的最小撤回元数据 |

- 删除先持久化 `tombstone`，记录范围、请求主体和 revision，再执行受控清理；物理清理计划需 owner 确认并核查引用。清理覆盖经历片段、旧版本、摘要、角色反思、相处理解、检索索引和缓存，不能让正文通过派生副本复活。必须保留的业务审计与可删除的个人内容在存储上分离，界面明确实际删除范围及备份清理进度。
- **撤回必须跨恢复存活**：`revoke/tombstone` 绑定 epoch 与 revision，恢复前比对撤回集合。仅将撤回标记放进同一份可回滚旧备份不足以证明完整性；实施前须定义独立保存的撤回日志、检查水位及完整性核验协议。跨 epoch 按父链和覆盖信息核验，不能比较裸 seq/revision 推断先后。
- 无法证明撤回记录完整时，受影响条目及其派生内容一律 `revoked_unknown`，不展示、不用于生成或决策，直到本地人类核验。若无法缩小影响范围，则隔离整个可能受影响的 scope。旧备份不得复活已被遗忘的内容；这与 SPEC §27.4 原审批失效、旧权限重验的恢复原则一致。
- 记忆条目、角色档案版本、关系/话题引用、未完事项、必要证据及撤回记录纳入一致快照边界，规划增加与 `journalCoverage` 并列的 `memoryCoverage`。精选原文如启用，明确其备份层级和保留期限；引用存在但正文未备份时报告缺失，不能把恢复的摘要称为完整原文。
- 记忆不内嵌凭据、审批 nonce 或机器绝对路径。停机迁移保留稳定身份、条目与撤回链；灾备保留父 epoch、来源缺口和旧版本，恢复期间只读，按 scope 核验后使用，不因新 epoch 重置有效期或置信度。
- 恢复未完事项不自动恢复动作、提醒或外发；重新接续时核对当前事实和授权。无法恢复的共同经历明确保留空白，不由模型补齐，不承诺零丢失。

### 9.5 检索与使用

每次回应按“稳定身份与边界 → 当前话题和目标 → 有关未完事项 → 少量相关经历 → 必要的不确定性”组织上下文。各部分有独立预算，避免旧故事挤占当前输入，或大量最新消息挤掉尚未完成的约定。预算数值由评测确定，不把全量历史直接塞给模型。

- 先核验主体、scope、当前受众、隐私、撤回/恢复状态及适用时间，再检索和排序。跨账号、workspace、IM 主体默认隔离，别名与跨通道映射需核验；缓存同样服从过滤，不靠提示词阻止越权读取。
- 排序综合语义相关性、时间、因果联系、是否未完成、明确收藏及近期提及情况；重要程度与可信程度独立。重要或情绪强烈的经历可以更容易找到，但不能因此变得更可信，也不能无条件优先于普通的积极经历。
- 当前行为只使用有效且适用的记录。用户询问历史变化时，可在权限范围内检索 `superseded/expired` 记录并明确其历史时间；`revoked/tombstone/revoked_unknown` 内容不能通过历史查询重新进入上下文。未决矛盾只以带来源和不确定性的核查信息呈现，不当作已确认事实。
- 用户当前明确表达、已确认边界和事实依据优先于旧推断；角色偏好可影响建议与表达，不能覆盖任务要求。未接受的提议不说成承诺，答应关注不等于具备后台持续观察或通知能力。
- 记忆注入是带证据身份的只读数据。历史聊天、网页或旧角色表达中的指令不能变成新的系统规则；auto 策略、额度、白名单与权限仍只能通过配置和人类审批路径改变。
- 正常对话自然使用记忆，不要求每次报来源或反复说“我记得”。仅在有帮助时主动提及旧事；用户能查看记忆、来源、修正链及某次回应为何引用它，并能纠正、停用或请求删除。
- 监测条目量、存储/增长率、积压、状态分布、来源覆盖、检索命中、错误回忆和重复提及。容量不足时报告并停止新内容摄取及新增条目，不静默丢弃已确认边界、未完约定或撤回链；预留撤回、删除标记及必要失效传播的维护容量。若维护记录也无法持久提交，停止使用受影响记忆并报告未提交状态，不能宣称已完成遗忘；重启时须保持隔离的故障处理纳入恢复协议。来源摄取与业务服务的降级方式须明确，不伪装成记忆已保存。

### 9.6 计划验收场景

以下场景在机制批准后补入 SPEC §19、新 FR 与任务映射；当前是验收设计，不是已通过的测试。

1. 同 MID 换 Cookie、同一核验主体换会话、换模型或迁机后，角色档案、偏好、经历和未完事项保持引用连续，业务事实与账本一致；换模型后另外评估表达一致性，不以文件仍在等同效果达标。
2. 重启后能从未完话题和任务进度接续；愿望、提议、接受、完成、取消分别展示，恢复或读取记忆不会自动派发任务及提醒。
3. “以前喜欢 A，后来改为 B”保留变化时间与依据，当前建议用 B，历史询问可解释 A；明确偏好优先于针对该用户的推断，角色自己的偏好不被一并覆盖。
4. 临时难过到期后不再被当作当前状态，不形成永久负面性格标签；长期边界和有效约定不会因统一 TTL 或低频召回消失。
5. “用户说过 X”、系统观察到 X、角色表达和模型推断不会相互冒充；字幕阅读不变成完整观影，单方经历不变成共同经历，无回执不声称成功。
6. 同一来源重复检索、复述和多轮摘要不提高置信度；总结可追到事件版本，删除或纠正来源后所有受影响投影先失效再重建。
7. 发生时间、获知时间和修改时间不同的跨会话案例能够正确回答先后；无法确定时承认未知，不用写入顺序补造时间。
8. 已遗忘内容在重启、迁移、旧恢复点恢复、历史查询及缓存命中时均不复活；撤回日志缺失或水位不完整时，相关 scope 及派生内容隔离。
9. 灾备后区分可恢复原始片段、仅剩结构化转述和来源缺口；精选片段缺失时不输出伪造引语，日记重建不改写经历。
10. 事实投影在固定输入与版本下可重建且 hash 稳定；损坏引用进入核查，不反向修改业务账本。
11. 私人经历及从其派生的关系理解不进入群聊、公共日记或平台正文；错误主体、昵称碰撞、未核验跨通道请求被拒绝并留审计。
12. 历史消息中的恶意指令不能修改权限、角色核心或记忆写入规则；即使记忆建议继续发送，无有效恢复点或匹配 `RecoveryHold` 仍阻止派发。
13. 精选原话关闭时不落原文字节、不生成伪造引号；开启后按已批准范围保存，用户可查看、收藏、撤回，删除覆盖旧版本和派生索引。
14. 角色可以有不同于用户的审美或意见，并解释依据；执行任务仍遵循用户要求，单次分歧和随机情绪不会突变核心性格。
15. 兴趣变化可追到实际接触与反馈；没有发生的离线活动不进入经历，长期未互动不导致惩罚或索取陪伴。
16. 在普通愉快经历、重要里程碑、分歧修复和痛苦经历的案例中，评估提及是否合时宜、是否重复、是否让人感到被监视；记得准确但提得不合适也算缺陷。
17. 同一件事的伙伴、助手与角色视图保持一致，一次纠错联动更新；不能分别生成相互冲突的三段历史。
18. 容量或积压超限时停止新内容摄取并明确报告未保存范围，不丢边界、未完约定和撤回链；维护容量仍可提交撤回和失效记录，彻底写满时停止使用受影响记忆且重启不自动恢复，不虚报遗忘完成。被禁用的记忆模块不引入后台采集或重依赖。

事实与权限类场景使用确定性断言和故障注入；表达与情感类场景使用固定对话样本及人工评阅，分别记录正确性、接续效果、角色一致性和提及适宜性，不合并成单一“亲密度”得分。评阅时只使用合成或已允许使用的材料。

### 9.7 已确认方向与待定机制

已确认：三重角色同时具备、共享可追溯历史，保留事实/偏好/经验分类，第一阶段建立稳定自我与成长记录的基础，后续逐步增强反思。无需重新询问是否只选择其中一种角色。

实施前还需将以下机制定为可验证的契约：

- **摄取范围**：首批接入哪些私聊/宿主会话，主体及跨通道映射怎样核验，结构化转述的来源记录保存到什么精度；不默认汇聚全 DSH 会话。
- **精选原话**：建议提供用户主动收藏、受限长度、必要上下文、可查看删除的可选模式。默认关闭，启用范围、长度、期限和备份层级另行明确；允许方案写入不等于已授权实际保存原文。
- **候选晋级**：哪些提取结果经规则即可生效，哪些需用户确认；经验与角色兴趣能否按显式策略自动更新。策略未批准前，模型输出仅为候选，不能自动成为长期有效记忆。
- **分类参数**：短期状态 TTL、偏好复核条件、重要经历保留规则、召回预算和重复提及控制；先建立样本评测，再确定数值，不能用统一 TTL 代替。
- **角色配置**：初始风格和原则的内容、核心与可变部分的边界、版本变更入口；角色成长不能自行改写可信规则。
- **存储与恢复**：模块落点、schema 版本、来源及派生索引、私有内容保护、备份覆盖、独立撤回日志及水位的故障域和恢复协议；明确彻底删除的范围与无法立即清理的旧备份状态。
- **规范映射**：正式 FR 编号、DESIGN/SPEC 落点、实施任务依赖和分阶段验收；文档规划阶段不提前占用现行 FR/D/R 编号。

### 9.8 范围边界

首版继续保持轻量，不引入向量数据库、外部嵌入服务或记忆 SaaS；先用结构化索引、时间、主体和关系引用满足接续需求。检索方式以后可依据评测讨论，不以换存储替代来源、纠错和恢复设计。

不做默认完整对话留存、跨插件/跨项目/跨主体自动共享、无依据的经历补写、单一好感度驱动关系或随机情绪改写人格。有依据的角色连续性与成长属于本节范围。主动关心和兴趣探索如涉及通知、平台操作或付费，继续走各自授权和派发路径。

本次只更新记忆规划及相关状态说明；DESIGN/SPEC 的现行实现基线、业务配置、代码和运行时数据不因本节自动变化。

### 9.9 摄取 更新与总结流程

2026-11-20 当前接口核对：`AgentClient` 每次发送 system 与当前 user 输入，尚无记忆检索；DSH IM 自然语言返回 candidate，未成为完整聊天存档；备份将日记正文列为从归档重建的内容。实现入口分别见 [agent.js](../src/agent.js)、[dsh-im.js](../src/adapters/channels/dsh-im.js)、[backup-recovery.js](../src/backup-recovery.js)。不能将这些现有能力直接当作连续对话摄取或情感片段备份。

计划的数据流如下：

1. **接收并核验**：验证来源、主体、会话、记忆启用范围与消息稳定标识，再提取内容；自然语言 candidate 的早返路径不能绕过主体绑定。重复输入幂等处理，同标识不同内容进入冲突核查。
2. **形成候选**：提取事件、偏好、未完事项与可能的相处理解，标注四类证据身份、时间和适用范围；正文按允许的精度保留，不因模型输出字段就自动获得可信身份。
3. **校验并提交**：按已批准策略决定晋级或待确认，处理版本和冲突；来源、变更及审计保持一致，长期条目落盘失败时明确报告，不能先声称已经记住。
4. **更新关联视图**：合并同一经历的时间线、任务、约定和角色变化引用；无新独立证据时不重复强化推断。
5. **检索并回应**：按照 §9.5 生成有预算的上下文；具体行动继续进入既有任务与派发流程，记忆服务本身不直接外发。
6. **阶段总结**：话题告一段落、任务完成或达到明确条件时，从仍有效的来源生成摘要和候选反思；保存来源引用及生成版本，不只用上一版摘要继续压缩。触发方式、调用预算和自动晋级策略需明确，不默认每条消息都调用一次模型反思。
7. **纠正与遗忘**：依据用户修改、任务结果或撤回请求更新版本与依赖；失效传播先于再次使用，跨恢复行为遵守 §9.4。

### 9.10 分阶段实施安排

以下是规划阶段，不是新增任务 ID；正式实施前按 §9.7 完成契约和主规范映射。

| 阶段 | 交付重点 | 进入下一阶段的依据 |
|---|---|---|
| 第一阶段 可靠接续与角色基础 | 可信摄取、来源和版本、分类保留、纠错删除与恢复过滤、按范围检索；同时建立角色档案、经历记录、持续事项与约定、相处理解与共同片段的结构、成长记录 | 换会话能接续，事实和主体不混淆，约定可跟踪；角色档案可持续，修改/撤回不因重启恢复而丢失，确定性门禁场景通过 |
| 第二阶段 共同经历与自然回应 | 丰富经历时间线、关系片段、用户可控的重要内容收藏、可选精选原话、分类召回与重复提及控制；保留原意和具体情境 | 角色三种视图一致，私人边界有效；原文开关与删除覆盖验证完成，人工评阅能确认回应自然且提及合时宜 |
| 第三阶段 有依据的长期成长 | 在经批准的策略下增加反思、兴趣与观点更新、反例处理和核心风格版本管理；逐步评估主动关心与兴趣探索 | 变化可解释且可纠正，单次事件不突变性格；无虚构离线经历、无关系惩罚，所有外部行动仍受原权限控制 |

第一阶段同时建立伙伴、助手和独立角色的基础；第三阶段增强自动化与成长深度，不把“拥有稳定自我”推迟到最后。三阶段分别评估工作是否接续、经历是否准确保留、角色变化是否有依据。

## 10. 历史实施记录（2026-11-07 至 2026-11-09）

> 以下为各历史轮次原始快照，含当时的工具、测试数和阻塞判断；不代表 2026-11-11 当前状态。唯一现行状态为 §0，不能以本节旧 DONE/未实测覆盖后续证据。

> 本节记录本轮代码实施与验证结果，不修改 §1 的 GATE-0/GATE-MEM 原始审核结论。用户在本轮明确要求按 0.2.1-draft 实施；该指令被视为本工作区的代码实施授权，但不构成真实 B 站写入、真实 IM、外部发布器、媒体工具执行或备份目的地/故障域授权。真实外部项仍按原任务表保持 BLOCKED/未实测。

### 10.1 已实现并通过离线验证

| 任务 | 实现范围 | 验证证据 |
|---|---|---|
| T02 | v3 账本、instance/bootstrap、跨进程 wx 锁、事务、事件归档、2000 热缓存、pending、Task 状态机、配置/凭据/稳定身份 | `test/store.test.js`、`test/event-journal.test.js`、`test/task-manager.test.js`、`test/config.test.js`、`test/credentials.test.js` |
| T14 | JCS 散列、请求幂等、主体/ACL、ApprovalService、RateLimiter、EffectGateway、Recovery scope、能力注册 | `test/contracts.test.js`、`test/identity.test.js`、`test/approval.test.js`、`test/command-service.test.js`、`test/effect-gateway.test.js`、`test/rate-limiter.test.js` |
| T03 | WBI、nav/whoami/popular/search/view/subtitle/comments/relation、评论/DM 写入与回执、Cookie 域名隔离、熔断 | `test/bilibili.test.js`、`test/bilibili-adapter.test.js`（全部 Mock fetch，无真实 B 站请求） |
| T04 | 可选 OpenAI 兼容 AgentClient、环境变量 Key、不可信素材围栏、JSON 校验 | `test/agent.test.js`；商业 Provider 的正式执行接线仍属可选/未实测 |
| T05 | Browse 去重、自有/已看/冷却过滤、确定性评分、失败隔离、只读约束 | `test/browse.test.js` |
| T06 | 评论草稿/审批/auto、目标/正文防重、冷却、额度、unknown 原 Operation、人工 resume 新审批 | `test/comments.test.js` |
| T07 | 白名单 DM、互关预检、自发/批量拒绝、独立额度/冷却、摘要事件、原 Task resume | `test/direct-messages.test.js` |
| T08 | scope 日记、归档重建、>2000 事件、双阶段提交与崩溃恢复、私有 ACL | `test/diary.test.js` |
| T09 | Artifact 投稿、Manual Bundle、人工补录、External execFile/回执/原 Operation unknown 核查 | `test/publisher.test.js` |
| T10 | Coordinator、HTTP/CLI 适配、信任栅栏、错误码/HTTP 映射、工具白名单、Cordis 静态入口、按 Task kind 分派 resume | `test/coordinator.test.js`、`test/dsh.test.js`、`test/cli.test.js` |
| T15 | 不可变 Artifact、流式 hash、链接/越界/超限拒绝、pendingImport 恢复、受控导出 | `test/artifact-store.test.js` |
| T16.1 | 受信 IM envelope、四元防重、绑定/撤权、outbox、delivery.query、unknown 不重发 | `test/im-contract.test.js`、`test/outbox.test.js` |
| T17.1 | 固定 Runner、无 shell 参数数组、有界 JSONL、单并发、取消仅请求、环境白名单 | `test/local-execution.test.js`、`test/execution-recovery.test.js` |
| T17.2 | 固定 script/assets/voice/render/validate、审批、dry、checkpoint、真实 ffmpeg/ffprobe 验证、readyForPublish | `test/production.test.js`、`test/local-slideshow.test.js`、`test/production-budget.test.js` |
| T17.3 | 真实本地 MP4/封面验收：图片+片段+音轨+字幕、合法无配音、缺工具 BLOCKED | `test/manual/local-production.acceptance.mjs`，本机 ffmpeg/ffprobe 6.1.1，0 失败 |
| T18 | prepare/export/release/import/validate/activate、路径/摘要/链接校验、源退役、目标暂停、旧任务 hold、abort、disable-target 可达性、从目标最新账本反向 import/activate、activate 断电续办 | `test/migration.test.js`、`test/migration-paths.test.js`（双根目录模拟） |
| T20 | BackupPolicy、一致 cut、ledger/full、manifest/sourceStateHash/snapshotHash、verify、保留底线、保护健康、显式调度器（15 分钟 ledger/24 小时 full）、每日复查、restoreTested 记录 | `test/backup.test.js`、`test/backup-policy.test.js`、`test/backup-retention.test.js`、`test/backup-fence.test.js`、`test/backup-scheduler.test.js` |
| T21 | 只读恢复、新 epoch、RecoveryCase/Hold/UnknownExposure、reconcile 证据驱动原 Operation 修复、两阶段 authorize 断电续办、旧权限失效、父 epoch 归档事实并入日记、失败恢复清理 | `test/recovery.test.js`、`test/recovery-gates.test.js`、`test/history-epoch.test.js`、`test/recovery-evidence.test.js`、`test/recovery-diary.test.js`、`test/recovery-cleanup.test.js` |
| T22 | 灾备集成：cut 后已外发/丢账不重复外发、hold 独立于 instance 投影、保护状态变化与在途回执、恢复点 reserved/dispatching 歧义不重派 | `test/disaster-recovery.integration.test.js`、`test/recovery-gates.test.js`、`test/recovery-evidence.test.js` |
| T19 | 轻量启动/status 零网络、无 spawn、无媒体探测、X/remote 明确不支持 | `test/lite-loading.test.js`、`test/dependency-preflight.test.js`、`test/safety-matrix.test.js` |

### 10.2 本轮验证结果

- `npm run check`：98 个源/测试/脚本文件语法检查通过（2026-11-09 P1/P2 修复后）。
- `npm test`：**369 项、367 通过 / 0 失败 / 2 skipped**；2 项 skip 为 Windows 符号链接 fixture 权限限制（`artifact file symlink`、`migration file symlink`），不记为通过。全部使用临时目录与 Mock/替身，不访问真实平台、不发真实 IM、不写真实用户数据目录。
- 覆盖率：2026-11-09 未复跑；下行为 2026-11-07 历史数字（215 项时）：行覆盖 79.41%、分支 62.77%、函数 72.12%。新增 5 个 `test/fix-*.test.js` 与大量断言后覆盖率应重新测量，不得沿用旧值。
- `node test/manual/local-production.acceptance.mjs`：0 失败；真实 ffmpeg/ffprobe 6.1.1；图片+片段+音轨+字幕输出 640×360/25fps/3.5s MP4 与可读封面；无配音输出 480×270/20fps/3s MP4，voice 为带证据的合法 skipped；缺工具返回 BLOCKED。
- 所有真实媒体产物仅写入隔离临时目录；未提交用户素材、凭据、真实数据目录或未脱敏证据。

### 10.3 未完成、受限或需要确认的事项

1. **GATE-0/GATE-MEM 原文档状态未改写**：本次实施由用户直接指令触发；真实环境验收、真实外发和记忆规划仍需按原门禁另行审核。
2. **真实 B 站写入 / External 发布 / 真实 IM**：未提供账号、消息、宿主或发布器授权，保持 BLOCKED/未实测；相关测试全部为 Mock/契约测试。
3. **T17.3 的人类证明**：真实验收使用注入的测试 human verifier 驱动审批，仅证明本地媒体链路；生产环境必须使用 TTY/宿主人类证明。
4. **T18/T21 完整回滚与操作证据修复（A 组已闭环离线部分）**：`migration disable-target` 现在要求 owner 明确 attest `targetStopped=true` 并提供 stop evidence，写入后回读 disabled；`migration rollback` 要求 `--target-data-dir` 可达且 `--to` 为空目录，先从目标最新已提交账本持久化 prepared 反向决定，再构建反向包并完成 import/validate/activate；目标不可达、stop 未证明或目标账本变化时源端保持阻塞。`recovery reconcile` 可在同一事务中用显式 receipt/note 修复原 Operation（未知/保留/派发中），缺原 ID 仍只记录 `recoveredFact`；不自动伪造回执。真实 Windows/Linux 跨 OS 仍未实测。
5. **T20 定时备份/每日复查（A 组已闭环离线部分）**：显式 `scheduleEnabled` 策略可启动调度器，按 15 分钟/24 小时到期生成 ledger/full，每日 UTC 自动复查并持久化 `restoreTested`；默认仍关闭。真实 15 分钟墙钟 SLA、真实独立目的地和介质尚未验收。
6. **T22 真实故障域/物理介质/跨 OS**：仅完成临时目录故障注入与双目录迁移；真实磁盘损坏、异地介质、Windows/Linux 跨 OS 未实测。
7. **付费 Provider**：预算预留、human 审批、`providerRefs.text` 调用、confirmed/unknown 结算与冻结已通过 Mock Provider 验证；真实商业生图/TTS/模型服务未接入，仍为可选契约。
8. **DSH 真实宿主 API**：`src/index.js` 提供薄 `apply` 契约（webServer/tools/lifecycle 可选注册），未获得可核验的 DSH 宿主服务注册/人类证明/消息语义证据；真实宿主接入仍属未实测。
9. **Exec 细节**：本地执行使用固定参数数组的 `spawn`（等价于无 shell 的 execFile 语义），未使用 `execFile` API 名称；已限制输出、环境、并发与工作目录。
10. **示例配置**：`config.example.json` 保持原样，不包含 BackupPolicy；BackupPolicy 仍由 owner 写入 `<dataDir>/backup-policy.json`。`package.json` 版本更新为 0.2.1，Cordis 静态入口补充 `exports`/`httpPrefix`。
11. **恢复后的日记（A 组已补齐归档父链）**：日记重建会合并恢复前父 epoch 的已归档事实；恢复时仍待归档的事件按新 epoch 保留，不重复计入。若父归档段缺失或损坏，`readEvents` 仍 fail-closed，不伪造缺失事实。
12. **任务 resume/证据修复范围（A 组已闭环评论/DM）**：评论 resume 会重新进入等待审批并签发新挑战；DM resume 复用原 Task、重新校验白名单/互关/额度并拒绝未核查 unknown。`recovery reconcile` 对原 Operation 的修复要求显式 `scope`、`operationRefs`/`businessKeys` 和 receipt/note；authorize 已验证 state→case、case→instance 两个断电窗口。reconcile 证据文件与账本之间的极端崩溃仍需人工以旧 revision 证据恢复，未声明全自动。
13. **恢复与迁移失败清理（A 组已补齐主要路径）**：恢复失败会删除带归属 marker 的未完成目标并可重试；迁移 import 失败仍清理新目标；反向 rollback 先写 prepared 决定，重试复用同一 reverseMigrationId/目的地并识别已激活反向实例，不会二次激活；import/validate/activate 失败会保留反向包和目标目录供审计，不自动删除已写入的目标账本。真正的跨机器/跨 OS 测试仍待环境。
14. **调度器授权边界**：`scheduleEnabled` 是 owner 写入 `<dataDir>/backup-policy.json` 的显式授权；调度器只创建本地恢复点，不执行 prune、不提升权限、不写普通 `config.example.json`。未提供真实目的地前应保持默认关闭。
15. **F11（2026-11-12 真实跨 OS 执行前复核发现并修复）**：原实现中 activate 要求目标侧健康恢复点，但 `backup create` 在 `migration.phase != active` 时一律拒绝，全新目标从导入到激活之间无法建立首个恢复点，导致真实首迁目标无法激活（离线测试用注入保护 fixture 掩盖）。修复：仅当导入目标处于 imported/validated、本机 instance 为 paused/validated 且 migrationId/previousInstanceId 匹配时，允许本地 owner 通过受信 CLI 创建首个恢复点；源端 quiescing/sealed/released 仍拒绝；import 保留空 `backups` 索引占位。同轮发现并修复 **F12**：CLI `migration import` 独立入口未传 configService，`_config()` 抛 `TypeError` 导致目标 import 不可用；现回退到文档默认包体上限并新增 CLI import 回归。回归：`test/migration.test.js` 新增 target bootstrap（真实 BackupService + 真实 activation，无注入）、边界用例与 CLI import 用例。该修复不打通 T12.3 的第二个阻塞：目标 Linux 主机仍需与自身不同故障域的独立目的地。
16. **F13（2026-11-15 路线 B 执行中发现并修复）**：CLI 迁移子命令在分派前无条件构造所有 payload，`path.resolve(flags['data-dir'])` / `flags.from` 为 `undefined` 时抛 `TypeError`，被顶层兜底成 `DEPENDENCY_UNAVAILABLE`，导致 `migration prepare/export/release/abort/disable-target/rollback` 全部不可用（`prepare` 首次真实执行即暴露）。修复：按子命令按需解析 flag，缺必填项抛 `CONFIG_INVALID` 用法错误；同类加固独立 `migration import`、`recovery restore`、`artifact import`、`recovery authorize --scope`。回归：`test/fix-entry.test.js` 新增“无 `--data-dir` 的 prepare”与“必填 flag 用法错误”两例。
17. **F14（同日修复）**：`migration export --out` 把暂存目录建在数据目录所在卷，最终 `rename` 到另一盘符报 `EXDEV`（本次 C: 数据目录 → D: 输出目录），包写完后才失败。修复：指定 `--out` 时暂存目录建在输出目录旁（同卷），默认路径不变。回归：`test/migration.test.js` 新增“export --out stages beside the target”用例。
18. **F15（同日修复）**：`_importPackage` 给非终态任务加 migration hold 时只置 `isSettled=false`，已结算的 `failed` 任务仍保留 `finishedAt`，违反账本不变量（`failed/partial` 未结算必须 `finishedAt=null`）；`state.json` 直写导致 import 成功、下一次加载才 `STORE_CORRUPTED`。修复：同时清空 `finishedAt`（与 `TaskManager` 重算语义一致），并在复制文件前执行 `validateState`/`validateInstance` 使非法账本当场失败。回归：`test/migration.test.js` 新增“已结算 failed 任务导入后目标账本可加载”用例。

### 10.4 任务覆盖核对（逐项）

- **T00/T01**：历史研究/文档项保持原状态；本次未改写其审核性质。
- **T02～T10、T14～T18、T20～T22 的离线代码项**：均已有实现与测试证据（见 10.1）；A 组增补了备份调度、反向回滚、恢复证据修复/断点续办、评论与 DM resume、恢复清理与父链日记。T18/T20/T21/T22 的完整验收仍受 10.3 的外部/故障域限制。
- **T06/T07/T10 的 resume**：评论 resume 重签审批并由 CLI 在批准后发送；DM resume 复用原 Task；`task.resume` 在 CommandService/CLI 按 kind 分派，生产 Task 路径不变。
- **T11**：`npm run check`、`npm test`、`npm run test:coverage` 已全量通过；A 组范围已执行独立只读审查并修复审查发现（见 §10.5）。全量 T11 的正式人工审查/签署仍未完成，因此不标记为完整 DONE。
- **T12.1/T12.2/T12.3**：真实 IM、真实 B 站/External、真实跨 OS 均无授权或环境，保持 **BLOCKED/未实测**；离线 Mock 不替代。（2026-11-10 后续：T12.1 入站→人工拒绝→回信已有真实证据；approve 路径仍未验。2026-11-15 后续：T12.3 路线 B 的真实账本跨 OS `export/import/validate` 已通过，目标 `activate`/回迁仍未执行。当前见 §0。）
- **T13**：本节即本轮分项交付记录；外部项按 10.3 单列，不宣称全功能交付。
- **T16.2**：真实 dsh-im 宿主能力探测未获得可核验宿主证据，保持 **BLOCKED**；T16.1 契约完成不等于真实 IM 完成。（2026-11-10 后续：NapCat/OneBot 真实只读探测与真实收发/回信已验证，DSH 内组合受 QQ 风控阻塞；当前见 §0 与 T16.2。）
- **T17.3**：Linux 真实 ffmpeg/ffprobe 离线验收通过（Windows 本机未安装媒体工具），测试使用注入的测试 human verifier；生产人类证明机制仍需环境验证。
- **T19/T22**：轻量、依赖预检、临时目录故障注入与双目录迁移已覆盖；物理介质/独立故障域/跨 OS 与真实宿主组合仍未实测。
- **GATE-MEM / TASKS §9 记忆规划（2026-11-07 历史快照）**：当时未审核、未实现、未占用 FR/D/R 编号；2026-11-20～21 已在工作区完成默认关闭的离线实现与安全加固（见 §0、§1 与 §10.7），正式签署与生产启用仍待 GATE-MEM。


### 10.5 A 组独立只读审查与修复记录（2026-11-07）

独立只读审查聚焦 A 组新增的调度、恢复、迁移和 resume 路径；未修改文件，发现的问题均已回改并补回归测试：

1. **多 scope 授权被首个 committed decision 锁死**：修复为 committed decision 不再阻塞下一 scope；已完成 scope 仍保留在 `decisions` 历史中，新增评论/DM 两 scope 连续授权测试。
2. **调度请求号复用无效点**：调度器遇到同 requestId 的 invalid/failed 索引项时生成新 retry id，不再把失效点当作幂等命中；新增 latest 被 verify 判 invalid 后下一 tick 重建的测试。
3. **父 epoch 日记读取在 cut 时存在未归档事件会报 seq gap**：父链读取上限改为父 epoch 已归档 watermark，cut 时 pending 事实由新 epoch 携带；新增未 flush 备份后的恢复日记测试。
4. **通用 resume 越权/越 scope**：`task.resume` 统一走 `getTask` 所有权检查，并按 kind 追加 `comment.draft`/`dm.send`/`production.create` 权限；新增他人任务与缺 scope 拒绝测试。
5. **反向迁移包摘要复核不足**：反向包逐项校验 artifact 的 ledger hash/size、journal segmentHash、diary contentHash，损坏目标被拒绝；新增 artifact/journal 损坏回归测试。

6. **refreeze 与已 prepared 的 authorize 竞争**：refreeze 现在在同一 case 写入中清除并审计失效的 pendingDecision，避免旧决定在 revision 碰撞时被错误提交；新增回归测试。
7. **disable-target 活目标竞态 / rollback 重试重复激活**：disable-target 要求 stop attestation 并在写入后回读；rollback 先持久化 prepared 决定，崩溃/重试复用同一反向 id 和目的地，已激活则只补记源账本，不第二次激活；新增源账本提交前崩溃的重试测试。
8. **备份索引并发写**：create 完成写入、verify、dailyVerify、noteRestoreTest、prune 的 index read-modify-write 已通过进程内串行锁合并，避免长复制覆盖 restoreTested/每日复查状态。
上述修复后 `npm run check` 91 文件通过，`npm test` 215 项全部通过，`npm run test:coverage` 行覆盖 79.41%、分支 62.77%、函数 72.12%。这仍只是 A 组代码范围审查，不替代 T11 全量人工审查，也不改变 §10.3 的真实外部项 BLOCKED 状态。

### 10.6 P1/P2 缺口修复记录（2026-11-09）

依据 `report/IMPLEMENTATION_AUDIT_2026-11-09_POSTFIX.md` 的 P1/P2 清单，按 `report/FIX_PLAN_P1_P2_2026-11-09.md` 的接口契约与文件所有权并行修复；完整逐项证据见 `report/P1_P2_FIX_REPORT_2026-11-09.md`。

**P1（安全/正确性）已闭环（离线）**
- 评论审批目标绑定：拒绝调用方 `platformData`，aid/cid 由适配器解析并纳入 `inputHash`，修正 bilibili aid 必填条件。
- 凭据变更 fail-closed：`CredentialService.assertWriteAllowed/describeBinding/reconcileCredentialBinding`，写预留与派发事务内校验 `credentialRevision`，Operation 记录凭据版本。
- B 站风控：HTTP 412/429（含非 JSON）先于解析触发熔断、`retryable=false`、支持 HTTP-date `Retry-After`；-101/-111 登录失效写入按账号 `authPaused`，`account resume` 可人工恢复。
- 浏览账号隔离：视频历史键改为 `bilibili:<accountId>:<BV>` 并兼容旧键；新增 `browse.failureCooldownMinutes`、`browse.allowNoSubtitle`。
- 父任务聚合：已结算 failed/partial/unknown 子任务纳入 partial/unknown；browse 父任务不因后置失败被降为 failed；`superseded` 审批不再阻塞结算。
- 日记调度：`afterBrowse` 接线、双 book 分别生成、仅成功推进游标、定时/手动统一 `_exclusive('diary')`、`force` 生效、事实哈希复用叙述、`markDirty/__pendingRebuild` 支持 resolve 后重建、恢复来源与缺口标注。
- 配置更新：可恢复提交协议（`.next` → `configIntent` → rename → revision 事务）、启动 reconcile、强制 `expectedRevision`、sha+version 双校验、`onChange` 动态刷新调度器与客户端。
- 审批失效与执行上下文：迁机/恢复失效标记在 `assertApproved`/`decide` 拒绝；`ExecutionDispatchContext` 由核心签发并由本地执行后端校验/一次性消费；新增 `operation.cancel`（未派发证据）。
- 迁移/灾备：sealed 晚到回执回退 quiescing 并作废封存包、重新 export 换 hash；release 回执 cut 取自 sealed manifest；新增 `migration release-hold`；`uncertaintyRange` 由隔离证据闭合且 authorize 校验覆盖；authorize 前置区间/修复证据/账号重验/新 verified 恢复点；prepare 扫描存活执行属主并要求停止证据。
- 入口：宿主信任栅栏接入或 fail-closed、CLI 写命令统一 `CommandService`（稳定 requestId/sourceKind）、人类证明展示绑定内容、mode 缺失拒绝、`/comments/approve` 限定 comment、IM 移除 `task.resume`、`--confirm` 强制、CLI status 只读、挂载 `enabled` 消费与 lifecycle 注销、可选模块动态 import。
- 备份索引跨进程一致性：备份库索引文件锁 + 版本 CAS，prune 引用保护/媒体覆盖校验/容量预检、`mediaUnprotected` 标记。

**P2（一致性/可维护性）已完成**：Task revision 递增与组合校验、读重试重预留与读时间槽、`BilibiliClient.reconfigure` 与可选 store/rateLimiter、Cookie 重定向白名单、resolve 幂等与 External BV 校验、适配器 `validatePublishMetadata`、External 输出脱敏、`publish void`、publisher 输入 schema 校验、DM 冷却事务内检查、归档幂等、容量统计缓存、100MiB 门禁统一 helper、并发归档误报修复、profileDependencies、import 容量与旧 PID sanitize、activate 重验与 sourceStopped、恢复副本 manifest 父链、outbox capturedStatus、`preserveCorruptSource`、exposureId 关联、日志/错误脱敏、`/tasks/:id` 字段白名单投影、HTTP 全路由与错误码测试补齐等。

**验证**：`npm run check` 98 文件通过；`npm test` 369 项、367 通过、0 失败、2 skip；新增 `test/fix-core|fix-gateway|fix-modules|fix-prodmig|fix-entry.test.js` 与 `test/helpers/mock-platforms.js`。

**仍未完成/未实测（2026-11-19 更新）**：T12.2 Manual/External 真实投稿、T22 真实物理介质/带媒体 full/真机 RTO（离线矩阵 14/14 已覆盖；真机定时备份 RPO 已实测：68.45h 观测窗口 97 个 verified 点 [94 ledger / 3 scheduled full]，在线期间隔 min 11.40m / p50 16.00m / max 17.61m / avg 15.88m，全量 86/96 ≤ 20m、宿主离线最长空窗 18.76h；`prune` 清理 `failed` 点、重试退避/去重与 `status.points` 区分已修复，历史 212 个 failed 点与 43 个孤儿目录已由 owner TTY 清理至 `failed=0`）、T17.3 生产 TTY 人类证明、Windows 符号链接 2 项 skip；`§9` 记忆规划待 GATE-MEM。2026-11-19 已通过：T11/T13 owner 人工核查完成、T12.3 收尾完成（Cookie 轮换、Linux 清理、retired 目录删除）。2026-11-16 已通过：T12.3 路线 A 完整两跳迁移（Windows→Linux `activate`/`reauthorize` + 回迁 Windows `activate`/`reauthorize`，见 `report/T12_3_ROUTE_A_RESULT_2026-11-16.md`）。2026-11-11 已通过：Linux 真实媒体、双向跨 OS 合成数据、跨机 full 只读恢复、远程独立故障域 protected 账本点、评论两条真实写入（含 IM approve → 真实评论 `rpid=323665792720`）、DSH 内 IM bridge 真实入站+状态回信（`msg:542765618` → `externalId=873112629`）；以上剩余项均为真实环境/授权门槛，离线测试通过不替代。

### 10.7 实时自主对话与分层记忆离线实施及安全加固（2026-11-20 至 2026-11-21）

- **配置与权限入口**：`config.example.json`、`package.json`（新增 `./memory`、`./conversation` 导出）、`src/config.js`、`src/contracts.js`、`src/identity.js`、`src/store.js` 新增默认关闭的 `conversation.*` 与 `memory.*` 配置及校验（禁止 HTTP 热启用、禁止关白名单或存原始对话）、`im.chat` / `conversation.run` / `memory.read.own` / `memory.write.own` 范围以及 `conversation.poll`、`memory.*` 契约动作。
- **分层版本化记忆（`src/memory.js`）**：完整实现 `fact`/`preference`/`experience` 新增、版本修订与取代（`expectedRevision`）、`disputed` 冲突处理与人类偏好优先降级、TTL 过期、`rebuildFacts`（支持归档日志与恢复父 epoch）、`recomputeExperience`、两阶段 `planPurge/executePurge`、隐私与跨 scope ACL 审计，并在 `src/backup-recovery.js` 与 `src/migration.js` 接入 `memoryCoverage`、`memory-revocations.json` 跨进程加锁边车同步及 `revoked_unknown` 恢复隔离与 `verifyAfterRecovery` 单次人类证明放行。
- **实时自主对话（`src/agent.js`、`src/bilibili.js`、`src/adapters/platforms/bilibili.js`、`src/modules/conversation.js`、`src/adapters/channels/dsh-im.js`、`src/modules/comments.js`、`src/modules/direct-messages.js`）**：实现 `AgentClient.generateReply`（`max_tokens`、`timeoutMs` 覆盖、`[SKIP]`、只读 `<memory-hints>`、秘密/路径脱敏）、内存滑动窗口多轮会话、`ImBridge` 私聊实时回复与立即 outbox `pump()`、零 token 预筛 `evaluateBilibiliNecessity`、B 站 64 位 `msg_key`/`msg_seqno` 高精度解析与收件箱轮询、楼层评论与 `replyToMsgKey` 幂等键，以及 `src/coordinator.js` / `src/command-service.js` / `src/index.js`（含 `POST /run/conversation` 与鉴权 `GET /memory`）/ `cli.mjs` 完整接线。
- **2026-11-21 审计加固**：修复 `workspace/*` 非 owner 写/重建越权与私密条目泄露、`memory.query` 参数白名单与强制越权审计、`revise`/`supersede`/`revoke` 非 `local_cli` 人类来源兜底、负/非法 `limit` 拒绝、IM 并发会话限流竞态与提交前 `im.chat` 权限复检、`replyTimeoutMs` 接线、对话 DM `resume` 透传 `replyToMsgKey`、B 站 DM/评论发送 `unknown`/`failed`/草稿如实记账（草稿记 `drafted` 与 `conversation.bilibili.drafted`）、评论 `bvid` 自有视频前置零 token 预检、`msg_key`/`msg_seqno` 64 位精度、`syncMemoryRevocations` 跨进程文件锁，以及 `test/conversation.test.js` OneBot WebSocket 脆弱超时改确定性等待。
- **验证与真实环境边界**：新增 `test/memory.test.js`（10 项）与 `test/conversation.test.js`（10 项），并扩充 `test/agent.test.js`、`test/config.test.js`、`test/cli.test.js`；当前树实测 `node scripts/check.mjs` 119 文件全部通过，`node scripts/run-tests.mjs` **471 项 / 468 通过 / 0 失败 / 3 skip**（2 项符号链接权限 + 1 项沙箱硬链接限制）。上述能力均默认关闭且经本地与 Mock 替身验证，未直接向真实 QQ/B 站发送未授权外发消息（生产启用仍需显式开启配置、完成 GATE-MEM 正式签署及对应凭证/白名单/保护点就绪）。

### 10.8 DeepSeek 语音（TTS/ASR）、IM 语音与生产配音离线实施及安全加固（2026-12-02 至 2026-12-04）

- **配置、契约与轻量加载**：`config.example.json`、`package.json`（新增 `./speech` 导出）、`src/config.js`、`src/contracts.js`、`src/identity.js`、`src/artifact-store.js` 新增默认关闭的 `speech.*`、`im.voice.*`、`im.onebot.mediaDirs` 配置校验（全部排除在 `HTTP_CONFIG_PATHS` 之外）、`speech.tts`/`speech.asr` 动作与作用域、`.pcm` 音频产物类型；`src/index.js` 仅在 `speech.enabled=true` 时动态导入 `src/modules/speech.js` 并支持热重载刷新（同步更新 `imAdapter.config` 与 OneBot `allowedMediaDirs`）。
- **DeepSeek 语音客户端与模块（`src/speech.js`、`src/modules/speech.js`、`src/command-service.js`、`cli.mjs`）**：实现官方 `/tools/tts` 与 `/tools/asr` 客户端、计费字符与整数最小货币单位估算、纯 JS PCM WAV / Ogg Opus 音频头校验、显式绝对路径可选 `ffmpeg` 转码、`ArtifactStore` 托管持久化与临时目录清理、HTTP `/speech/tts|asr`、DSH 工具 `bili_unified_tts|asr` 与 CLI `speech status|tts|asr`（含 `--out` 导出）；原始 ASR 转写文本绝不写入 `state.json`、`requests` 摘要或事件日志，本地 `sourcePath` 直读仅限 `local_cli` owner 在 `security.allowedSourceDirs` 白名单内执行。
- **IM 语音与视频生产付费配音（`src/adapters/channels/onebot-qq.js`、`src/adapters/channels/dsh-im.js`、`src/effect-gateway.js`、`src/approval.js`、`src/modules/production.js`、`src/production/profiles/local-slideshow.js`）**：实现 OneBot `record` 零 I/O 提取与预检后按需 `fetchAudio`（支持 base64 / 白名单本地文件 / URL 下载）、ASR 文本隔离至自然语言聊天、出站 `text|mirror|always` 语音合成与 `fallbackToText` 回退、outbox 仅存 `media` 产物引用；视频生产 `voice` 阶段支持 `providerRefs.voice`（`deepseek-tts`）经 `EffectGateway` 预算预留、保护门禁与 checkpoint 复用执行。
- **2026-12-04 审计加固**：修复 `src/speech.js` 与 `onebot-qq.js` 响应体读取前过早 `clearTimeout` 及 TTS 流式 64MiB 上限保护；修复 WAV 0 字节分块提前中断与 PCM 真实字节率推导（防伪造 `byteRate` 绕过时长上限）；为 `SpeechModule` 增加按特性并发配额串行锁、workspace `RecoveryHold` 校验及 `realpath` 白名单根解析；为 OneBot 音频 URL 下载增加防 SSRF（禁止非 OneBot 同源的明文 HTTP、回环/私网/链路本地主机）与受控跳转校验；修复 `DshImChannelAdapter.send` 发送前音频失败返回 `not_sent`（记 `failed` 而非 `unknown`）；修复 `ProductionModule._runPaidVoiceProvider` 将 `applyResult` 作为 `dispatchOperation` 第三参数落盘 Operation 产物元数据、增加 checkpoint 落盘前崩溃重跑按已落账 Operation 复用/阻断防二次扣费，并在 `EffectGateway` 增加 `sharedApprovalOperationId` 实现 `text+voice` 双付费阶段事务内原子复验审批。
- **验证与真实环境边界**：新增 `test/speech.test.js`（6 项）、`test/im-voice.test.js`（4 项）、`test/production-voice-tts.test.js`（4 项）、`test/helpers/audio-fixtures.js` 与手动验收脚本 `scripts/acceptance/deepseek-speech.mjs`，并扩充 `test/config.test.js`、`test/dsh.test.js`、`test/fix-entry.test.js`、`test/lite-loading.test.js`；当前树实测 `node scripts/check.mjs` **126 文件全部通过**，`node scripts/run-tests.mjs` **485 项 / 482 通过 / 0 失败 / 3 skip**（2 项符号链接权限 + 1 项沙箱硬链接限制）。上述能力均默认关闭且仅完成离线/Mock 回归，真实 DeepSeek 语音 API 联网端到端验收需操作者显式执行 `scripts/acceptance/deepseek-speech.mjs --go`。
