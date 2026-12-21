# Agent Harness Core

面向仓库感知 AI 工作流的通用多客户端 agent harness core。

English: [README.md](README.md)。

本包提供可复用的工作流契约、change workspace 工具、耐久知识契约、skills、subagent 角色以及客户端投影工具。它是与项目无关的 core layer：产品、组织、代码库、构建和领域知识应放在 overlay 或目标仓库中，而不是放在本包里。

## 提供内容

| Surface | 用途 |
|---|---|
| `harness-project` | 将 core harness 资产投影到仓库或用户作用域，并支持按作用域安全清理退役资产。 |
| `harness-change-doc` | 创建、定位、索引和更新受规约管理的 change workspace 文档。 |
| `harness-change-validate` | 按包内或仓库本地 schema 校验 change workspace。 |
| `harness` | 包辅助命令，包括 `harness manifest`。 |
| `harness.manifest.json` | 可安装资产、客户端目标、共享角色目标和能力的事实源。 |
| `agents/` | 两个一等规范角色源（`reviewer`、`code-worker`）。 |
| `skills/` | 分类存放的 source skills；运行时 skill 目录会被投影为扁平结构。 |
| `rules/` | 稳定、自包含的工作流契约。 |
| `templates/` | 通用 change 和 spec 模板。 |

## 安装到仓库

使用 `harness-project` 完整安装 harness。Skill-only installer 可以安装单个 skill，但不会安装 rules、templates 或 subagents。

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity \
  --content rules,templates,skills,subagents
```

默认投影模式是真实物化复制。只有在明确进行本地 harness 开发，并且目标仓库可以依赖 source checkout 时，才使用 `--mode symlink`。传入未知或已移除的 `--clients` / `--content` 会 fail-closed 返回退出码 2。

写入目标仓库前先使用 `--dry-run --json`：

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity \
  --content rules,templates,skills,subagents \
  --dry-run --json
```

验证已安装投影：

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity \
  --content rules,templates,skills,subagents \
  --verify --json
```

## 支持的客户端与共享角色层

Core 3.0.0 注册两个投影客户端（`codex` 与 `antigravity`），并物化供 Codex、Antigravity 与 DSH 共同消费的共享 Markdown 根目录：

| 内容 | 公共共享目标 | Codex 目标 | Antigravity 目标 |
|---|---|---|---|
| Rules | `<target>/.rules/*.md` | 共享 | 共享 |
| Templates | `<target>/.changes/templates/**` | 共享 | 共享 |
| Skills | `.agents/skills/<runtimeName>/`（全局 `~/.agents/skills/<runtimeName>/`） | 共享 | 共享 |
| Subagents（`--content subagents`） | `.agents/roles/<runtimeName>.md`（全局 `~/.agents/roles/<runtimeName>.md`，保留源 Markdown 原样复制） | `.codex/agents/<runtimeName>.toml`（全局 `~/.codex/agents/<runtimeName>.toml`，保留用户 `model`/`model_reasoning_effort`） | `.agents/antigravity/agents/<runtimeName>.md`（全局 `~/.agents/antigravity/agents/<runtimeName>.md`，`model: inherit`，按 manifest `writable` 映射 `commandExecutionPolicy: auto\|sandbox`） |

Core 不再提供 `hooks/` 投影层或 slash command prompt；项目特定的 Codex hooks 归目标仓库或其 overlay 独占维护。

### DSH 委派

DSH 不需要 Core 宿主插件，也不存在 `.dsh/agents` 目录。DSH 直接消费共享的 `.rules/` 和 `.agents/skills/`，并按两级寻址读取规范 Markdown 角色文件：优先 `.agents/roles/<role>.md`，不存在时回退 `~/.agents/roles/<role>.md`，随后传给宿主原生 `subagent` 工具。纯 DSH 工作区运行标准 `--clients codex --content rules,templates,skills,subagents`（或 `--scope global`）即可物化全部共享目录。

## 可选第三方与元治理技能

使用 `--content skills` 时，core workflow skills 会默认安装。`skills/third-party/` 下的工具型技能（`category: "third-party"`）与 harness 元治理/研究技能（`category: "meta"`）均默认按需启用（`enabledByDefault: false`），以精简目标仓库的首轮技能索引；在已部署仓库中，仍可通过 `ask-harness` 按需读取 `.harness/core/skills/` 下的 `meta` 技能。

安装全部可选第三方或元治理技能：

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity \
  --content skills \
  --skill-categories third-party

npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity \
  --content skills \
  --skill-categories meta
```

只安装指定第三方技能：

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity \
  --content skills \
  --skills glab,redmine
```

只有当目标需要一次性接收所有默认和可选技能时，才使用 `--include-optional-skills`。新增 third-party skills 必须保持项目无关，并在 `harness.manifest.json` 中声明 `enabledByDefault: false`。

## AI 安装提示词

当你希望 AI coding agent 安装 core harness 时，将下面其中一段提示词复制给它。运行命令前替换占位符。

### Project Scope

```text
Install Agent Harness Core into this repository.

Use a real copy install, not symlinks. First inspect the current git status and
do not overwrite unrelated user changes. Then run a dry-run:

node <agent-harness-core>/bin/harness-project.js \
  --target <repo> \
  --clients codex,antigravity \
  --scope project \
  --content rules,templates,skills,subagents \
  --mode copy \
  --conflict backup \
  --dry-run --json

Explain the planned targets, conflicts, and any manual_cleanup_required items.
If the plan is acceptable, run the same command without --dry-run. Then verify
by replacing --dry-run --json with --verify --json.

Keep generated runtime files as projection outputs. Edit source assets and
rerun the projector instead of hand-editing projected files.
```

### User Global Scope

```text
Install Agent Harness Core into my user-global agent environment.

Confirm this is intended because global assets affect every repository for this
user. Use a real copy install, not symlinks. Use <state-target> only for
projection state; do not choose an unrelated repository unless it is acceptable
to write .harness/projection-state.json there.

First run:

node <agent-harness-core>/bin/harness-project.js \
  --target <state-target> \
  --clients codex,antigravity \
  --scope global \
  --content skills,subagents \
  --mode copy \
  --conflict backup \
  --dry-run --json

If the dry-run is acceptable, run the same command without --dry-run. Then
verify by replacing --dry-run --json with --verify --json.
```

## 升级至 3.0.0 与降级说明

在既有 `2.0.0` 投影上重跑 `harness-project` 时，投影器会按当前 `--scope` 先将未手改的退役资产拷贝留底至 `~/backup/agent-harness-core/snapshot-*/`，再执行删除。用户手改过的退役文件、软链以及历史 `json-merge` 文件（例如 `.zcode/config.json`）绝不会自动删除磁盘文件，而是从 state 摘除并在结果中输出 `manual_cleanup_required` 告警。

- 对于早于 state 建账的历史全局残留或已停用客户端目录，请在确认后手工清理（例如：`rm -rf ~/.omp/skills ~/.codex/agents/review-verifier.toml ~/.codex/agents/planning-reviewer.toml ~/.codex/agents/harness-orchestrator.toml`）。
- 若目标仓维护了自定义的 `.rules/change-doc-schema.json`，可顺手移除已废弃的 `review-runs` / `reviews/materials` 规则；校验器已通过包内默认配置对存量 `review-runs/` 与 `reviews/materials/` 执行只读忽略。
- 若需将目标仓从 `3.0.0` 降级回 `2.0.0`，请先手工删除 `3.0.0` 新增的 `.agents/roles/`（或 `~/.agents/roles/`）与 `.harness/projection-state.json`，再使用 `2.0.0` 全量重投（必要时从 `~/backup/agent-harness-core/snapshot-*/` 恢复退役文件）。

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

使用统一工作循环（`rules/loop-contract.md`），按任务需要准备材料。方案已明确的局部修改可以在简短计划中说明目标、源码范围和验证，无需另写不需要 design/pack 的理由或任务文档。实质方案决策尚未明确时，按 `rules/loop-contract.md:Solution Decision Record` 处理，再开展依赖它的实现。pack 用于解决实际的归属、依赖顺序、生命周期/失败行为或交接问题，也适用于项目明确要求的情况。

代码、设计、计划与复审均统一通过 `harness-review`（配合只读 `reviewer` 角色）基于当前源码与 4 行诊断头完成，不再要求手工 JSON 回执。交互追问分别使用 `grill-with-human`、`grill-with-docs` 与 `grill-with-diff`。

legacy proposal workspace 必须先通过迁移进入 structured layout；不要把 pack 或 task-slice writer 当作隐式迁移手段：

```bash
harness-change-doc --state-root /path/to/repo migrate <change-id> --dry-run
harness-change-doc --state-root /path/to/repo migrate <change-id> --apply
harness-change-validate --state-root /path/to/repo --change <change-id>
```

只有在上述 validation 成功、solution-design review 已就绪且 trigger 适用时，才创建 pack：

```bash
harness-change-doc --state-root /path/to/repo add-implementation-design <change-id>
```

生成的 `implementation-design/` pack 会区分 `Subsystem` 的 capability 或 runtime 边界与 `Module` 的代码组织边界，然后记录 code topology、file/class mapping、runtime flow、error model、implementation order、constraints 和 traceability。完成 pack 后先审阅，再推导 task slices。

## 自托管运行 Core

本仓库可以从 source assets 安装自身的运行时投影：

```bash
node bin/harness-project.js \
  --target . \
  --clients codex,antigravity \
  --content rules,templates,skills,subagents \
  --conflict overwrite \
  --json
```

然后验证：

```bash
node bin/harness-project.js \
  --target . \
  --clients codex,antigravity \
  --content rules,templates,skills,subagents \
  --verify --json
```

自托管投影会创建 `.agents/skills/`、`.agents/roles/`、`.codex/agents/`、`.agents/antigravity/agents/`、`.changes/templates/`、`.rules/` 和 `.harness/projection-state.json`。Core 不选择或安装持久知识提供方；该决定由目标仓库拥有。修改 source 目录和 manifest 后重新运行 projector，不要手动编辑已投影文件。

## Development

仓库工作使用 linked worktree 中的 task branch；branch 命名、worktree 布局、集成与合并前验证见 [`rules/worktree-branch-policy.md`](rules/worktree-branch-policy.md)。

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
node bin/harness-project.js --target "$PROJECTION_TARGET" --clients codex,antigravity --content rules,templates,skills,subagents --conflict overwrite --json
node bin/harness-project.js --target "$PROJECTION_TARGET" --clients codex,antigravity --content rules,templates,skills,subagents --verify --json
rm -rf "$PROJECTION_TARGET"
STATE_ROOT="$(git rev-parse --path-format=absolute --git-common-dir)/.."
node bin/harness-change-validate.js --state-root "$STATE_ROOT" --change <change-id> --schema "$PWD/schemas/change-workspace.schema.json"
git diff --check
```

干净检出没有可验证的投影，必须先物化一个目标。交接前用显式 canonical state root 和 change id 校验你将要提交的变更：`$(git rev-parse --path-format=absolute --git-common-dir)/..` 无论在主检出还是 linked worktree 中都能解析到共享检出。`--all-active` 只适用于干净检出/CI。

### 持续集成

`.github/workflows/verify.yml` 会在每个 PR 上运行这些验证 job，并在干净检出上使用 `--all-active`；上面的本地序列还会运行 `git diff --check`，并显式校验本次变更。必需检查就是 workflow 的 job 名（`test`、`manifest`、`projection`、`change-schema`）。用 `node bin/harness-branch-protection.js`（dry run）、`--apply`（owner 操作）或 `--check`（漂移检查）保护集成分支。

## Ownership Rules

内容归属、source 边界与 runtime projection 规则见 [`AGENTS.md`](AGENTS.md)。
