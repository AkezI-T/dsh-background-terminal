# dsh-background-terminal

让 DeepSeek Harness（DSH）里的 Agent 在同一个终端中持续工作。开发服务器可以一直运行，Agent 可以先处理别的事，等日志里出现指定内容时再回来。

例如，在一个已经安装好依赖的 Vite 项目里，直接对 Agent 说：

> 用后台终端启动 `npm run dev`，任务名叫「本地预览」。看到 `Local:` 后把地址发给我，保留服务。后面如果出现 `Internal server error`，提醒我一次。

之后可以接着说：

> 查看「本地预览」最近 100 行日志，只列出包含 `error` 的行和前后各两行。

> 预览结束了，关闭「本地预览」所在的终端。

这三步共用一个 Shell。工作目录、环境变量和前台进程都能跨对话回合保留。只需要一次命令的最终结果时，使用 DSH 的普通命令或后台 Job 即可。

> [!WARNING]
> 默认后端 `node-pty` 以 DSH 宿主进程的权限运行，**不受会话文件沙箱隔离**。即使会话设为 `workspace-write`，终端命令仍可能修改工作区外的文件。仅在可信项目中运行已授权的命令。任务要求沙箱隔离时，请使用具备相应隔离的执行工具。

## 安装与首次使用

1. 将仓库克隆到一个长期保留的目录。安装指定版本可运行：

   ```sh
   git clone --branch v2.0.1 https://github.com/AkezI-T/dsh-background-terminal.git
   ```

2. 在 DSH 的 **插件 → 添加插件** 中选择本地目录，指向刚克隆的 `dsh-background-terminal` 根目录。按安装结果提示启用插件，若提示需要重启，再重启 DSH。
3. 打开会话，确认标题栏出现 **后台任务** 图标。让 Agent 在后台终端运行 `node --version` 并报告退出码。命令完成后，终端会进入空闲状态，可继续使用或关闭。

**运行环境**：插件声明 Node.js 22.19 或更高版本，依赖 `node-pty` 原生模块。随包配置使用 PowerShell，Windows 优先查找 PowerShell 7，也支持 Windows PowerShell 5.1。Linux 或 macOS 上使用 Bash 时，在本地安装前将 [挂载配置](cordis.patch.yml) 中的 `shellDialect` 设为 `bash`。

## 从悬浮面板管理任务

将鼠标移到会话标题栏的 **后台任务** 图标上，面板向下滑出；指针移到面板内可继续操作，移出后自动收起。触屏可点按图标，键盘可用 `Esc` 收起。关闭面板后，正在执行的任务继续运行。

主会话汇总当前在线团队成员的任务，子会话只列出自身任务。每个 Agent 的终端工具也只能操作自己创建的终端。

| 场景 | 面板操作 |
| --- | --- |
| 查看运行进度 | 查看成员、运行时间和输出量。计时每秒更新，任务状态约每 3 秒同步一次。 |
| 排查异常 | 展开「只读日志」查看最近 100 行，按需刷新。查看日志不会改变 Agent 下次读取的位置。 |
| 停止前台程序 | 选择「中断命令」，等待状态更新。默认 Windows 后端发送 Ctrl+C，Shell 可继续使用。 |
| 释放整个终端 | 选择「关闭终端」并确认。若显示「清理失败」，检查错误并重试关闭。 |
| 回看结束的任务 | 点击已经收成一行的任务，查看成员、退出码、命令记录和日志。 |

### 怎样判断任务结果

**命令结束和终端退出是两个时刻。** 例如，`npm run build` 返回退出码 `0` 后，构建已成功，承载它的 Shell 仍可显示「空闲」。展开「命令记录」可以看到这次构建的用时和退出码。

终端结束后，摘要显示「刚刚」「2分钟前」等相对时间，历史用时停止增长。

| 摘要 | 判断依据 |
| --- | --- |
| 已完成 | 终端正常退出，退出码为 `0`，最后一条命令没有明确失败。 |
| 执行失败 | 终端自然退出时返回非零退出码，或最后一条命令明确失败。 |
| 已终止 | 终端被关闭或由信号终止。 |
| 启动失败 | 终端创建、初始化或启动过程失败。 |
| 结果未知 | 终端已退出，缺少足以判断成功或失败的退出信息。 |

直接执行 `exit` 可能只留下终端退出码。此时摘要可以显示「已完成」，命令记录会注明「未记录命令退出码」。判断具体构建是否成功时，优先查看该次命令的结果与产物。

## 给 Agent 和工具调用方

插件注册五个工具，并在宿主提供技能服务时加载 [background-terminal 技能](skills/background-terminal/SKILL.md)。下面的 JavaScript 示例使用 DSH 的 `run_code` 工具环境，按顺序执行。普通对话直接使用开头的自然语言示例即可。

| 工具 | 什么时候用 |
| --- | --- |
| `background_terminal_state` | 查看当前 Agent 的终端、实际隔离级别、最近命令和剩余通知次数。 |
| `background_terminal_exec` | 启动 Shell 并执行首条命令，或携带 `sessionId` 在空闲 Shell 中执行下一条。 |
| `background_terminal_read` | 继续读取新输出，或按行数、关键词、命令代次查看日志快照。 |
| `background_terminal_write` | 向正在运行的程序发送输入，例如回答安装器的提示。 |
| `background_terminal_signal` | 中断前台程序，或关闭整个终端。 |

### 1. 选择终端，等待服务输出地址

先调用 `await tools.background_terminal_state({})` 查看现有终端。以下示例假设当前目录是已安装依赖的 Vite 项目，且没有合适的空闲终端。

```js
const preview = await tools.background_terminal_exec({
  command: 'npm run dev',
  label: '本地预览',
  waitFor: 'Local:',
  watch: ['Internal server error'],
  waitMs: 15000,
})
const { sessionId, commandGeneration } = preview
inspect(preview)
```

`waitFor` 命中后可提前返回。`waitMatched: true` 表示日志中出现了目标文本，服务能否响应仍需另行确认。`waitExpired: true` 表示本次等待到期，原命令可能还在运行。此时继续查看同一个 `sessionId`，避免重复启动服务。

`watch` 和 `waitFor` 都按区分大小写的字面量匹配。`watch` 每条命令最多设置 8 项，同一内容首次命中时通知所属 Agent，通知中的下标从 0 开始。需要在命令结束时接收通知，可设置 `notifyOnExit: true`。两种通知共享每个终端 8 次的额度。

### 2. 定位一次命令的日志

```js
const state = await tools.background_terminal_state({ sessionId, history: 5 })
inspect(state.history, state.matchedWatches, state.noticesRemaining)

const errors = await tools.background_terminal_read({
  sessionId,
  generation: commandGeneration,
  tailLines: 100,
  contains: ['error', 'ERROR'],
  contextLines: 2,
})
inspect(errors.text, errors.lossy, errors.truncated)
```

同一个 `sessionId` 可以执行多条命令。`commandGeneration` 是命令在该终端中的序号；把它传给 `read` 的 `generation`，就能把查询限定在对应的输出时段。

- **追踪新输出**：只传 `sessionId`，可加 `waitMs` 等待新内容。普通读取与 `exec` 返回的内联输出共享游标，读过的内容会跳过。
- **回看已有输出**：`generation`、`tailLines`、`contains` 触发只读快照。`peekTail` 可单独按字节查看末尾，不能与这些筛选条件混用。
- **判断日志是否完整**：`truncated` 表示本次结果受限，`lossy` 表示较早内容已被覆盖。默认每个终端保留最近 256 KiB 清洗后的输出，命令历史只保留最近 20 条元数据。

### 3. 中断或关闭

结束预览并释放终端：

```js
inspect(await tools.background_terminal_signal({ sessionId, close: true }))
```

若还需要当前目录和环境变量，改用 `signal: 'SIGINT'` 中断前台程序。检查 `commandStateTrustworthy`、`commandRunning` 和 `interrupt`，确认 Shell 可以接收下一条命令后再复用。中断导致结束标记丢失时，`reset: true` 会放弃上一条命令的退出码；它本身不会停止进程。

## 常见问题

**为什么命令已经完成，仍然没有空位？**

每个 Agent 默认最多持有 4 个活动终端，空闲 Shell 也占名额。复用空闲终端，或关闭已经用完的终端。正常清理后，每个 Agent 默认保留最多 4 条结束记录，保留时间为 5 分钟。宿主重启后无法恢复原来的 Shell。

**怎样确认终端的权限？**

查看面板中的隔离标记，或读取 `background_terminal_state` 返回的 `enforcement`。`confined` 表示经过宿主沙箱；`windows-pty-unconfined`、`pty-unconfined` 和 `unconfined` 均应按无沙箱隔离处理。输入到交互程序的内容也使用该终端的权限。

**启动时找不到 Shell 怎么办？**

检查 `shellDialect` 和系统中已安装的 Shell。自动发现失败时，在 [挂载配置](cordis.patch.yml) 中提供与方言一致的 `shellPath` 绝对路径，再重新加载插件。Windows 受限会话下使用 PowerShell；默认直连后端支持 Ctrl+C 中断，不支持前台 `SIGTERM`。

## 开发与反馈

在仓库根目录执行 `npm ci` 安装依赖，`npm test` 运行测试。配置项及默认值见 [配置解析器](lib/config.mjs)。提交 [问题报告](https://github.com/AkezI-T/dsh-background-terminal/issues) 时，请附 DSH 和插件版本、操作系统、Shell 类型及已脱敏的复现步骤。

[MIT 许可证](LICENSE)
