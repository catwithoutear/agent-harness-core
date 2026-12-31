# Agent Harness Core

面向仓库感知 AI 工作流的通用多客户端 agent harness core。

English: [README.md](README.md)。

本包提供可复用的工作流契约、v4 change workspace 工具、耐久知识契约、skills、subagent 能力信封以及五端投影工具。它是与项目无关的 core layer：产品、组织、代码库、构建和领域知识应放在 overlay 或目标仓库中，而不是放在本包里。

## 提供内容

| Surface | 用途 |
|---|---|
| `harness-project` | 将 core harness 资产（以及可选 `--skill-pack` 资产）投影到项目或全局作用域，并支持按作用域安全清理退役资产与 `.git/info/exclude` 管理。 |
| `harness-change-doc` | 创建、定位、查看和更新 v4 change workspace 文档（`plan.md`、`decisions/DR-*.md`、`reviews/R<nn>-<slug>.md`）。 |
| `harness-change-validate` | 按包内或仓库本地 schema 校验 v4 change workspace。 |
| `harness` | 包辅助命令，包括 `harness manifest` 与 `harness worktrees`。 |
| `harness.manifest.json` | 可安装资产、客户端目标、共享角色目标和能力的事实源。 |
| `agents/` | 三个规范能力信封（`explorer`、`code-worker`、`reviewer`），配合动态任务包使用。 |
| `skills/` | 分类存放的 source skills（`16` 个默认核心技能：`9` 个 model + `7` 个 user；`7` 个按需 `meta` 技能）；运行时 skill 目录会投影为扁平结构。 |
| `rules/` | 稳定、自包含的工作流契约（`loop-contract.md`、`worktree-branch-policy.md`）。 |
| `templates/` | 通用 v4 变更模板（`plan.md`、`decisions/decision-record.md`）与仅作文档参考的全局 `AGENTS.md` 模板。 |

## 安装到仓库

使用 `harness-project` 完整安装 harness。Skill-only installer 可以安装单个 skill，但不会安装 rules、templates 或 subagents。

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity,dsh,pi,omp \
  --content rules,templates,skills,subagents
```

默认投影模式是真实物化复制。只有在明确进行本地 harness 开发，并且目标仓库可以依赖 source checkout 时，才使用 `--mode symlink`。传入未知或已移除的 `--clients` / `--content` 会 fail-closed 返回退出码 2。

写入目标仓库前先使用 `--dry-run --json`：

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity,dsh,pi,omp \
  --content rules,templates,skills,subagents \
  --dry-run --json
```

验证已安装投影：

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity,dsh,pi,omp \
  --content rules,templates,skills,subagents \
  --verify --json
```

## 支持的客户端与共享角色层

Core 4.0.0 注册五个投影客户端（`codex`、`antigravity`、`dsh`、`pi`、`omp`），并共用 `.agents/skills/` 与 `.agents/roles/` 根目录：

| 客户端 | Skills（`--content skills`） | Subagents（`--content subagents`） | 配置 / 共享层 |
|---|---|---|---|
| 共享层 | `.agents/skills/<runtimeName>/`（全局 `~/.agents/skills/<runtimeName>/`） | `.agents/roles/<runtimeName>.md`（全局 `~/.agents/roles/<runtimeName>.md`，原样复制 Markdown） | `<target>/.rules/*.md`、`<target>/.changes/templates/**` |
| `codex` | 共享 `.agents/skills/` | `.codex/agents/<runtimeName>.toml`（全局 `~/.codex/agents/<runtimeName>.toml`，保留 `model` / `model_reasoning_effort`） | `.codex/`（`~/.codex/`） |
| `antigravity` | 共享 `.agents/skills/` | `.agents/antigravity/agents/<runtimeName>.md`（全局 `~/.agents/antigravity/agents/<runtimeName>.md`，`model: inherit`，`commandExecutionPolicy: auto\|sandbox`） | `.agents/`（`~/.gemini/config/`） |
| `dsh` | 共享 `.agents/skills/` | 复用共享 `.agents/roles/`（`capabilities.subagents: false`） | `.agents/`（`~/.agents/`） |
| `pi` | 共享 `.agents/skills/` | `.pi/agents/<runtimeName>.md`（全局 `~/.pi/agent/agents/<runtimeName>.md`，保留 `model` / `thinking` / `prompt_mode`） | `.pi/`（`~/.pi/agent/`） |
| `omp` | 共享 `.agents/skills/` | `.omp/agents/<runtimeName>.md`（全局 `~/.omp/agent/agents/<runtimeName>.md`，保留多行 `model` 与 `omp` 覆写） | `.omp/`（`~/.omp/agent/`） |

Core 不再提供 `hooks/` 投影层或 slash command prompt；项目特定的 hooks 归目标仓库或其 overlay 独占维护。在 Git 顶层根目录的 project 作用域投影时，`harness-project` 会在 `<git-common-dir>/info/exclude` 中维护一段受管块覆盖未跟踪投影目录（传入 `--no-git-exclude` 可关闭）。

### DSH 委派

DSH 声明 `capabilities.subagents: false`，无需客户端专属角色目录。DSH 直接读取共享的 `.rules/` 和 `.agents/skills/`，按两级寻址读取规范 Markdown 角色文件（优先 `.agents/roles/<role>.md`，不存在时回退 `~/.agents/roles/<role>.md`），随后将角色契约与动态 5 字段任务包传给原生 `subagent` 工具。

## 可选元治理技能与外部技能包

Core 默认安装 `16` 个核心工作流技能（`9` 个模型自动触发技能 + `7` 个静态标记 `disable-model-invocation: true` 与 `agents/openai.yaml` 的用户触发技能）。元治理/审计技能（`category: "meta"`）默认按需启用（`enabledByDefault: false`，可通过 `ask-harness` 按需路由），通用工具与基础设施技能已拆入独立的 `@catwithoutear/agent-harness-skills` 技能包，通过 `--skill-pack` 与 `--pack-skills`（或 `--skills`）显式按需投影。

安装可选 `meta` 技能或指定外部技能包技能：

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity,dsh,pi,omp \
  --content skills \
  --skill-categories meta

npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity,dsh,pi,omp \
  --content skills \
  --skill-pack /path/to/agent-harness-skills \
  --pack-skills glab,redmine
```

使用 `--skills` 可跨 Core 与已加载技能包指定精确白名单，`--include-optional-skills` 会一次安装全部 Core 默认及 `meta` 技能，`--prune-packs` 用于按需清理不再请求的外部技能包产物：

```bash
npx @catwithoutear/agent-harness-core harness-project \
  --target /path/to/repo \
  --clients codex,antigravity,dsh,pi,omp \
  --content skills \
  --skill-pack /path/to/agent-harness-skills \
  --skills environment-profile-vault
```

## AI 安装提示词

当你希望 AI coding agent 安装 core harness 时，将下面其中一段提示词复制给它。运行命令前替换占位符。

### Project Scope

```text
Install Agent Harness Core into this repository.

Use a real copy install, not symlinks. First inspect the current git status and
do not overwrite unrelated user changes. Then run a dry-run:

node <agent-harness-core>/bin/harness-project.js \
  --target <repo> \
  --clients codex,antigravity,dsh,pi,omp \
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
  --clients codex,antigravity,dsh,pi,omp \
  --scope global \
  --content skills,subagents \
  --mode copy \
  --conflict backup \
  --dry-run --json

If the dry-run is acceptable, run the same command without --dry-run. Then
verify by replacing --dry-run --json with --verify --json.
```

## 升级至 4.0.0

Core `4.0.0` 将仓内工具型技能迁出至 `@catwithoutear/agent-harness-skills`，将默认技能收敛至 `16` 个（`9` 个 model + `7` 个 user），将角色收口为三个能力信封（`explorer`、`code-worker`、`reviewer`），新增 `dsh` / `pi` / `omp` 支持，并将 `.changes` 精简为 v4 schema（`plan.md`、`decisions/DR-*.md`、`reviews/R<nn>-<slug>.md`）。

- 传入 `--skill-pack` 与 `--pack-skills` 重跑 `harness-project` 时，既有全局外部技能消费者会原地补充 `source_pack` 元数据而不触发路径碰撞；Core 已退役的未修改目标（例如已合并技能或旧模板）会先备份至 `~/backup/agent-harness-core/snapshot-*/` 后清理，用户手改文件则摘除状态并报告 `manual_cleanup_required`。
- 仅在确认要移除不再请求的已投影外部技能时使用 `--prune-packs`。
- 既有的 v1/v2 `.changes/*` 工作区应先归档到 `.changes/archive/`，再按 v4 schema 校验活跃工作区。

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

## Change Workspaces

使用统一工作循环（`rules/loop-contract.md`），按任务需要准备材料。方案已明确的局部修改可以在简短计划中说明目标、源码范围和验证，无需另写不需要 design/pack 的理由或任务文档。实质方案决策尚未明确时，按 `rules/loop-contract.md:Solution Decision Record` 处理，再开展依赖它的实现。

代码、设计、计划与复审均统一通过 `harness-review`（配合只读 `reviewer` 能力信封）基于当前源码与 4 行诊断头完成。交互追问（`human`、`docs`、`diff` 三种模式）统一使用 `grill`。

`.changes/<change-id>/` 下每个活跃 v4 工作区包含 `plan.md`（`draft|active|ready|done`）、可选 `decisions/DR-<nnn>-<slug>.md` 与可选 `reviews/R<nn>-<slug>.md`。根解析默认采用 worktree 本地优先：`init` 写入当前 worktree，既有变更查找优先检查当前 worktree，再回退到 git common root：

```bash
harness-change-doc init <change-id> --json
harness-change-doc add-decision <change-id> --slug <slug>
harness-change-doc add-review <change-id> --slug <slug>
harness-change-validate --change <change-id>
```

## 自托管运行 Core

本仓库可以从 source assets 安装自身的运行时投影：

```bash
node bin/harness-project.js \
  --target . \
  --clients codex,antigravity,dsh,pi,omp \
  --content rules,templates,skills,subagents \
  --include-optional-skills \
  --conflict overwrite \
  --json
```

然后验证：

```bash
node bin/harness-project.js \
  --target . \
  --clients codex,antigravity,dsh,pi,omp \
  --content rules,templates,skills,subagents \
  --include-optional-skills \
  --verify --json
```

自托管投影会创建 `.agents/skills/`、`.agents/roles/`、`.codex/agents/`、`.agents/antigravity/agents/`、`.pi/agents/`、`.omp/agents/`、`.changes/templates/`、`.rules/` 和 `.harness/projection-state.json`。Core 不选择或安装持久知识提供方；该决定由目标仓库拥有。修改 source 目录和 manifest 后重新运行 projector，不要手动编辑已投影文件。

## Development

仓库工作使用 linked worktree 中的 task branch；branch 命名、worktree 布局、集成与合并前验证见 [`rules/worktree-branch-policy.md`](rules/worktree-branch-policy.md)。

运行默认测试：

```bash
npm test
```

直接验证 manifest 并审计仓库 worktree：

```bash
node bin/harness.js manifest --json
node bin/harness.js worktrees --json
```

修改 source assets 后，handoff 前推荐运行：

```bash
npm test
node bin/harness.js manifest --json
node bin/harness.js worktrees --json
PROJECTION_TARGET="$(mktemp -d)"
node bin/harness-project.js --target "$PROJECTION_TARGET" --clients codex,antigravity,dsh,pi,omp --content rules,templates,skills,subagents --conflict overwrite --json
node bin/harness-project.js --target "$PROJECTION_TARGET" --clients codex,antigravity,dsh,pi,omp --content rules,templates,skills,subagents --verify --json
rm -rf "$PROJECTION_TARGET"
node bin/harness-change-validate.js --all-active --schema "$PWD/schemas/change-workspace.schema.json"
git diff --check
```

干净检出没有可验证的投影，必须先物化一个目标。`harness-change-validate` 默认优先解析 worktree 本地的 `.changes/`（或通过 `--change <change-id>` 跨当前 worktree 与 git common root 查找指定变更）。

### 持续集成

`.github/workflows/verify.yml` 会在每个 PR 上运行这些验证 job，并在干净检出上使用 `--all-active`；上面的本地序列还会运行 `harness worktrees` 与 `git diff --check`。必需检查就是 workflow 的 job 名（`test`、`manifest`、`projection`、`change-schema`）。用 `node bin/harness-branch-protection.js`（dry run）、`--apply`（owner 操作）或 `--check`（漂移检查）保护集成分支。

## Ownership Rules

内容归属、source 边界与 runtime projection 规则见 [`AGENTS.md`](AGENTS.md)。
