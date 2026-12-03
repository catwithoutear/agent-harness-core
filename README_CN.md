# Agent Harness Core

面向仓库感知 AI 工作流的通用多客户端 agent harness core。

English: [README.md](README.md)。

本包提供可复用的工作流契约、change workspace 工具、memory 契约、skills、subagents、hooks、slash command prompts 以及客户端投影工具。它是与项目无关的 core layer：产品、组织、代码库、构建和领域知识应放在 overlay 或目标仓库中，而不是放在本包里。

## 提供内容

| Surface | 用途 |
|---|---|
| `harness-project` | 将 core harness 资产投影到仓库或用户作用域。 |
| `harness-change-doc` | 创建、定位、索引和更新受规约管理的 change workspace 文档。 |
| `harness-change-validate` | 验证 change workspace 和 memory 契约。 |
| `harness` | 包辅助命令，包括 `harness manifest`。 |
| `harness.manifest.json` | 可安装资产、客户端目标和能力的事实源。 |
| `skills/` | 分类存放的 source skills；运行时 skill 目录会被投影为扁平结构。 |
| `skills/workflow/workflow-control/references/role-contracts/` | 角色契约的唯一来源；各客户端 agent 文件由这些 source 渲染，并按需加载。 |
| `rules/` | 稳定的工作流契约。 |
| `hooks/intents/` | 会被渲染为客户端特定 hook payload 的 hook intent 描述。 |
| `commands/harness/` | 支持 command projection 的客户端使用的 slash command prompt source。 |
| `templates/` | 通用 change、memory 和 spec 模板。 |

## 安装到仓库

使用 `harness-project` 完整安装 harness。Skill-only installer 可以安装单个 skill，但不会安装 rules、tools、templates、subagents、hooks 或 project memory。Commands 也不属于 skill-only 安装路径。

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,claude,opencode,omp,zcode,antigravity \
  --content rules,templates,skills,subagents,hooks
```

默认投影模式是真实物化复制。只有在明确进行本地 harness 开发，并且目标仓库可以依赖 source checkout 时，才使用 `--mode symlink`。

写入目标仓库前先使用 `--dry-run --json`：

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex \
  --content rules,templates,skills,subagents,hooks \
  --dry-run --json
```

验证已安装投影：

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex \
  --content rules,templates,skills,subagents,hooks \
  --verify --json
```

## ZCode 投影

ZCode 是一等投影目标。下面的路径和能力以已安装的 ZCode Desktop 3.10.2 及其内置 CLI 0.16.5 为准。ZCode 公共 Hooks 文档可能落后于这个已安装运行时；不能根据该页面推断其他版本的支持范围。

| 内容 | 项目目标 | 用户全局目标 | 行为 |
|---|---|---|---|
| Skills | `.agents/skills/<runtimeName>/` | `~/.agents/skills/<runtimeName>/` | 使用共享公共路径；不复制或链接到 `.zcode/skills`。 |
| Commands | `.agents/commands/<runtimeName>.md` | `~/.agents/commands/<runtimeName>.md` | 共享 command source，按字节复制。 |
| Subagents | `.zcode/agents/<runtimeName>.md` | `~/.zcode/agents/<runtimeName>.md` | 使用 ZCode front matter 和 canonical role body；覆盖更新时保留已有模型与思考程度元数据。 |
| Hooks | `.zcode/config.json#hooks` | `~/.zcode/cli/config.json#hooks` | 只合并受管理的 JSON；adapter 位于对应作用域的 `.zcode/harness/hooks/`。 |

Skills 和 commands 有意使用共享的 `.agents` 路径。Codex 和 ZCode 同时选择同一个 skill 时，projector 记录两个逻辑消费者，但只执行一次物理物化；不会在 `.zcode/skills` 下创建副本。

ZCode 对共享 command 文件保持字节不变。已安装 CLI 能发现嵌套 command，例如 `harness:route`，并保留其 description 和 argument hint。它会警告 canonical front matter 中的 `name` key 未知；保留该 warning，因为共享 command 必须与其他客户端保持一致。

当前 Native Hook 支持仅覆盖以下五个 intent：

- `session-bootstrap`、`active-change-guard` 和 `projection-health-check` 使用 `SessionStart`，adapter 只注入上下文。
- `tool-safety-guard` 和 `regulated-structure-guard` 使用 `PreToolUse`，matcher 为 `Bash|Write|Edit|ApplyPatch`，adapter 只注入上下文。
- ZCode 没有受支持的原生事件对应 `pre-compact-handoff`，因此该 intent 保持 unsupported。

Adapter 只输出 `additionalContext`。如果 `hooks.enabled` 缺失，只有在显式选择 Hooks 时 projector 才会将其设为 `true`。已有的 `hooks.enabled: false` 保持为 false，并产生 `configured-disabled` warning。项目级 Hook 的 trust 和 admission 仍由 ZCode 管理；projector 只写入声明，不会 grant 或 revoke trust。

## Antigravity 投影

Antigravity 复用公共的 `.agents/skills/<runtimeName>/`（项目级）与 `~/.agents/skills/<runtimeName>/`（用户全局）技能路径，不在 `.gemini/config/skills/` 下生成重复副本。Subagents 渲染到独立的单层 `.agents/antigravity/agents/<runtimeName>.md`（项目级）或 `~/.agents/antigravity/agents/<runtimeName>.md`（用户全局），使用 Antigravity 原生 front matter（`subagent: true`、`mainAgent: false`、`model: inherit`、`commandExecutionPolicy: auto|sandbox` 与映射后的原生 `tools:` 白名单），避免与旧格式 `~/.agents/agents/*.md` 冲突。Antigravity 不投影原生 commands 和 hooks。

## 可选第三方与元治理技能

使用 `--content skills` 时，core workflow skills 会默认安装。`skills/third-party/`
下的工具型技能（`category: "third-party"`）与 harness 元治理/研究技能（`category: "meta"`）
均默认按需启用（`enabledByDefault: false`），以精简目标仓库的首轮技能索引；在已部署
仓库中，仍可通过 `ask-harness` 按需读取 `.harness/core/skills/` 下的 `meta` 技能。

安装全部可选第三方或元治理技能：

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex \
  --content skills \
  --skill-categories third-party

npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex \
  --content skills \
  --skill-categories meta
```

只安装指定第三方技能：

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex \
  --content skills \
  --skills glab,redmine
```

只有当目标需要一次性接收所有默认和可选技能时，才使用
`--include-optional-skills`。新增 third-party skills 必须保持项目无关，并在
`harness.manifest.json` 中声明 `enabledByDefault: false`。

## AI 安装提示词

当你希望 AI coding agent 安装 core harness 时，将下面其中一段提示词复制给它。运行命令前替换占位符。

### Project Scope

```text
Install Agent Harness Core into this repository.

Use a real copy install, not symlinks. First inspect the current git status and
do not overwrite unrelated user changes. Then run a dry-run:

node <agent-harness-core>/bin/harness-project.js \
  --target <repo> \
  --clients codex,claude,opencode,omp,zcode \
  --scope project \
  --content rules,templates,skills,subagents,hooks,commands \
  --mode copy \
  --conflict backup \
  --dry-run --json

Explain the planned targets, conflicts, and unsupported-client warnings. If the
plan is acceptable, run the same command without --dry-run. Then verify by
replacing --dry-run --json with --verify --json.

Keep generated runtime files as projection outputs. Edit source assets and
rerun the projector instead of hand-editing projected files.
```

### User Global Scope

```text
Install Agent Harness Core into my user-global agent environment.

Confirm this is intended because global assets affect every repository for this
user. Do not project repository rules or templates globally. Use a real copy
install, not symlinks. Use <state-target> only for projection state; do not
choose an unrelated repository unless it is acceptable to write
.harness/projection-state.json there.

First run:

node <agent-harness-core>/bin/harness-project.js \
  --target <state-target> \
  --clients codex,claude,opencode,omp,zcode \
  --scope global \
  --content skills,subagents,hooks,commands \
  --mode copy \
  --conflict backup \
  --dry-run --json

For Codex, command prompts project to ~/.codex/prompts/ and are deprecated
personal shortcuts; prefer skills for shared reusable behavior. If the dry-run
is acceptable, run the same command without --dry-run. Then verify by replacing
--dry-run --json with --verify --json.
```

## 现有 ZCode 角色与 DSH 委派

使用 `harness-deploy` 技能选择最小授权部署范围、核对实际加载目录、保留外部备份并检查技能和角色是否重复。技能复用现有 projector 或所属 overlay 的部署工具。

经当前安装源码确认，ZCode Desktop 和 DSH 能读取共享 `.agents/skills` 根，技能通过 Codex 投影一次。ZCode 原生角色刷新独立于通用四客户端 projector：

```bash
node bin/harness-native-roles.js --client zcode --agents-dir ~/.zcode/agents --dry-run --json > zcode-plan.json
node bin/harness-native-roles.js --client zcode --agents-dir ~/.zcode/agents --from-plan zcode-plan.json --json
node bin/harness-native-roles.js --client zcode --agents-dir ~/.zcode/agents --verify --json
```

应用前检查计划、已有正文及 ZCode Desktop 实际 storage 目录。工具保留 canonical name/description 以外的元数据，拒绝过期计划；多文件失败会报告已更新、失败、未处理角色及备份映射。

DSH 通过原生 subagent 委派，不再需要宿主插件：自 2.0.0 起移除 `harness-roles`
bundle、`subagent_<role>` 工具与 `lib/dsh` 入口，因为把角色契约交给宿主原生委派
即可，无需注册。

任务明显匹配某个角色时，打开
`skills/workflow/workflow-control/references/role-contracts/<role>.md`，把该契约
传给宿主的 subagent / teammate 设施。契约包含目标、输入、证据义务、权限边界、
输出契约与完成标准；具体流程由宿主提供。需要静态 agent 文件的客户端
（Codex、Claude、OpenCode、OMP、ZCode）仍由 `harness-project` 从同一份契约渲染。

从旧 bundle 迁移：先从 profile 移除 `harness-roles` 条目及其依赖，再升级 Core，
以免 profile 指向已删除的入口。用 `dsh --profile <profile-name> --dump-config`
确认不再有角色工具。

`--conflict backup` 将快照保存到 `~/backup/agent-harness-core/`，不会在发现根创建备份。
原生刷新复用同一快照所有者，每份私有快照记录 original→saved。保留映射用于恢复，交付后清理已检查的计划文件。
部署时明确选择客户端，避免更新已经停止使用的客户端。

## User-Global Agent Constitution

可复用的 user-global instruction template 位于 `templates/user-global/AGENTS.md`。

这个模板仅作为文档提供。它不会列入 `harness.manifest.json`，不会由 `harness-project` 投影，也不会自动写入任何 user-global `AGENTS.md`。

仅在用户明确要求安装或更新 global agent instructions 时使用它：

```text
Install the Agent Harness Core user-global constitution into my user-global
agent instructions.

Read templates/user-global/AGENTS.md first. Compare it with my existing
user-global AGENTS.md or equivalent global instruction file. Propose the exact
merge, explain conflicts or duplicated rules, and wait for confirmation before
writing any global file.
```

## Change Workspace Design Packs

使用一个工作循环，按任务需要准备材料。方案已明确的局部修改可以在简短计划中说明目标、源码范围和验证，无需另写不需要 design/pack 的理由或任务文档。实质方案决策尚未明确时，按 `rules/loop-contract.md:Solution Decision Record` 处理，再开展依赖它的实现。pack 用于解决实际的归属、依赖顺序、生命周期/失败行为或交接问题，也适用于项目明确要求的情况；需要的设计和任务应经过实质审阅。

审阅用户要求的范围，包括任务提交和必要上下文。代码/设计维度作为调查提示；普通审阅不要求逐维度 N/A、全量单元盘点、源码收据或正式 gate。明确选择的正式审阅保留其指定覆盖范围和证据责任。详见 `workflow-control` 和对应 multi-lens 技能。

Solution design 决定行为和边界。需要 pack 时，它将已接受的方案映射到归属、依赖、运行/失败流程和测试。文件存在或结构校验通过都不等于获得批准。方案决策改变时，应回到 solution design 并重新检查依赖它的证据。

legacy proposal workspace 必须先通过迁移进入 structured layout；不要把 pack 或 task-slice writer 当作隐式迁移手段：

```bash
harness-change-doc --state-root /path/to/repo migrate <change-id> --dry-run
harness-change-doc --state-root /path/to/repo migrate <change-id> --apply
harness-change-validate --state-root /path/to/repo --change <change-id>
```

dry run 会列出 legacy source、archive destination 和将处理的 structured path。apply 会将顶层 legacy review、timeline、task 的精确字节保留到 `.changes/archive/<change-id>/legacy/`，创建 index 和 migration provenance，再删除与 archive 一致的旧入口。archive 或 generated file 存在内容冲突时，会在删除旧入口前停止。进程中断后重新执行 apply 即可；所有顶层 legacy source 都移除后，重复 apply 不再改写 workspace，因此会保留后续编辑。迁移期间只允许一个 writer。它不会创建 implementation-design pack 或 task slice。

只有在上述 validation 成功、solution-design review 已就绪且 trigger 适用时，才创建 pack：

```bash
harness-change-doc --state-root /path/to/repo add-implementation-design <change-id>
```

生成的 `implementation-design/` pack 会区分 `Subsystem` 的 capability 或 runtime 边界与 `Module` 的代码组织边界，然后记录 code topology、file/class mapping、runtime flow、error model、implementation order、constraints 和 traceability。完成 pack 后先审阅，再推导 task slices。

## Self-Host The Core For Codex

本仓库可以从 source assets 安装自己的 Codex-facing runtime projection。使用同一套 harness 开发 harness 本身时，这很有用。

```bash
node bin/harness-project.js \
  --target . \
  --clients codex \
  --content rules,templates,skills,subagents,hooks \
  --conflict overwrite \
  --json
```

然后验证：

```bash
node bin/harness-project.js \
  --target . \
  --clients codex \
  --content rules,templates,skills,subagents,hooks \
  --verify --json
```

self-hosted projection 会创建运行时文件，例如 `.agents/skills/`、`.codex/agents/`、`.codex/hooks/`、`.changes/templates/`、`.rules/` 和 `.harness/projection-state.json`。Core 不选择或安装持久知识提供方；该决定由目标仓库拥有。修改 source directories 和 manifest，然后重新运行 projector；不要手动编辑已投影的 runtime files。

## Slash Commands

core package 在 `commands/harness/` 下提供 workflow command prompts。`harness-project --content commands` 只会投影到 `harness.manifest.json` 中明确声明支持 command surface 的客户端。

| Prompt | 用途 |
|---|---|
| `harness route` | 选择最小且正确的 skill、command、agent、hook 或 projection path。 |
| `harness workflow` | 在非平凡任务上运行 evidence-gated workflow loop。 |
| `harness plan` | 将已确定的 design artifacts 转换为有边界的 task slices 和 validation gates。 |
| `harness verify` | 选择、运行并报告最小可信 validation loop。 |
| `harness review` | 以 evidence-first findings 和 gate decisions 审阅目标。 |
| `harness handoff` | 为另一个 agent 或未来 session 生成紧凑 handoff packet。 |

这些 prompts 不替代 skills。它们负责把模型路由到正确的 skill 或 command，并让不同客户端上的执行形状保持一致。

不同客户端的 command 支持并不一致：

| Client | Projection target | Invocation |
|---|---|---|
| Claude | `.claude/commands/harness/*.md` 或 `~/.claude/commands/harness/*.md` | `/harness:workflow` |
| OMP | `.omp/commands/harness-*.md` 或 `~/.omp/agent/commands/harness-*.md` | `/harness-workflow` |
| Codex | 仅 global：`~/.codex/prompts/harness-*.md` | `/prompts:harness-workflow` |
| OpenCode | 尚未 file-projected；OpenCode 使用 `opencode.json` 的 `command` entries | 使用 projected skills |
| ZCode | `.agents/commands/harness/*.md` 或 `~/.agents/commands/harness/*.md` | `/harness:workflow` |

Codex custom prompts 已被 Codex 标记为 deprecated，应视为 personal shortcuts，而不是主要的共享 workflow surface。OpenCode command support 需要 config merge semantics 后，core 才能安全投影。

## Development

仓库工作使用 linked worktree 中的 task branch；branch 命名、worktree 布局、集成与合并前验证见
[`rules/worktree-branch-policy.md`](rules/worktree-branch-policy.md)。

运行默认测试：

```bash
npm test
```

直接验证 manifest：

```bash
node bin/harness.js manifest --json
```

修改 source assets 后，handoff 前推荐运行：

```bash
npm test
node bin/harness.js manifest --json
PROJECTION_TARGET="$(mktemp -d)"
node bin/harness-project.js --target "$PROJECTION_TARGET" --clients codex --content rules,templates,skills,subagents,hooks --conflict overwrite --json
node bin/harness-project.js --target "$PROJECTION_TARGET" --clients codex --content rules,templates,skills,subagents,hooks --verify --json
rm -rf "$PROJECTION_TARGET"
STATE_ROOT="$(git rev-parse --path-format=absolute --git-common-dir)/.."
node bin/harness-change-validate.js --state-root "$STATE_ROOT" --change <change-id> --schema "$PWD/schemas/change-workspace.schema.json"
git diff --check
```

干净检出没有可验证的投影，必须先物化一个目标。交接前用显式 canonical
state root 和 change id 校验你将要提交的变更：
`$(git rev-parse --path-format=absolute --git-common-dir)/..` 无论在主检出还是
linked worktree 中都能解析到共享检出。`--all-active` 只适用于干净检出/CI：它会
扫描 state root 下所有 active workspace，在 linked worktree 中 state root 存在歧义，
而且会把无关的本地 workspace（可能已经是失败状态）一起纳入。

### 持续集成

`.github/workflows/verify.yml` 会在每个 PR 上运行这些验证 job，并在干净检出上使用
`--all-active`；上面的本地序列还会运行 `git diff --check`，并显式校验本次变更。
必需检查就是 workflow 的 job 名（`test`、`manifest`、`projection`、
`change-schema`）。用 `node bin/harness-branch-protection.js`
（dry run）、`--apply`（owner 操作）或 `--check`（漂移检查）保护集成分支。
`--apply` 需要已通过认证且具有 admin 权限的 `gh`；默认使用 classic protection，
`--mode ruleset` 改为管理 ruleset。classic 的 `--apply` 会替换完整的 protection
设置对象，因此先审阅 dry-run 计划。CI 不能保护自己的定义：修改 `.github/`、
`tests/`、`schemas/` 或 `bin/` 仍然需要 owner 复核。

## Ownership Rules

内容归属、source 边界与 runtime projection 规则见 [`AGENTS.md`](AGENTS.md)。
