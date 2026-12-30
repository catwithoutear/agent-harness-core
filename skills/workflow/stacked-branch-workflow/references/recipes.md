# Stacked Branch Workflow Recipes

Load only the section needed for the current stack operation.

## Planning Mode Details

### Default Shape

```text
main
  -> base-refactor       pure refactor, no behavior change
  -> model-interface     types, schemas, config, protocol
  -> core-logic          policy, state transition, business rules
  -> integration         handlers, CLI, UI, config loading
  -> tests-docs          integration tests, docs, migration notes
```

Compress the shape when the change is small. Skip a refactor layer when there
is no real refactor to do.

### Splitting Algorithm

1. State the final user-visible behavior.
2. List the internal changes required.
3. Separate mechanical refactor from behavior change.
4. Identify new or changed interfaces, core logic, and integration/wiring.
5. Attach tests to the lowest branch that can validate them.
6. Check that every branch can compile and be reviewed independently.

### Review Checklist

```text
[ ] Can it be described in one sentence without "and"?
[ ] Does it solve exactly one problem?
[ ] Does it avoid mixing refactor and behavior change?
[ ] Can it compile and be tested independently?
[ ] Does it have a clear rollback boundary and avoid depending on upper branches?
[ ] Is its risk appropriate for its position?
```

## Maintenance Mode Recipes

### First Pass: Map Reality

```text
git status --short --branch
git branch --show-current
git log --oneline --graph --decorate --branches --remotes --max-count=<N>
git merge-base <base> <branch>
git rev-list --left-right --count <remote>...<local>
```

Compact map format:

```text
base
  -> L1 <branch> local=<sha> remote=<sha|none> state=<sync|ahead|behind|diverged>
  -> L2 <branch> local=<sha> remote=<sha|none> state=<sync|ahead|behind|diverged>
```

Verify whether each branch is an ancestor of the next. A sibling branch is not
part of a linear stack even if its diff appears to contain lower-layer content.

### Before Mutating Refs

```text
[ ] Fetch remotes or state explicitly why remote state is unavailable.
[ ] Check every involved worktree for dirty state.
[ ] Record old local branch SHAs and expected remote SHAs.
[ ] Identify which branches are already pushed or shared; plan temporary backup refs if needed.
[ ] Confirm the intended parent for every rewritten branch.
```

### Cascade After A Lower-Layer Change

1. Rebuild the changed lower branch on its intended parent.
2. Rebase or replay each upper branch onto the refreshed parent, bottom-up.
3. Resolve conflicts only within the semantic scope of that layer and inspect the layer delta.
4. Stop if an upper branch forces a redesign of a lower interface.

```bash
git checkout L1 && git rebase <base>
git checkout L2 && git rebase --onto L1 <old-L1> L2
git checkout L3 && git rebase --onto L2 <old-L2> L3
```

Record pre-rewrite `<old-L1>`/`<old-L2>` before mutation; never guess after refs
move. Use `git rebase --update-refs` only on a confirmed linear local-only stack,
and inspect moved refs manually after any `--abort`.

### Post-Cascade Checks

```text
git diff --check <parent>..<branch>
git range-diff <old-parent>..<old-branch> <new-parent>..<new-branch>
git log --oneline --graph --decorate <base>..<top>
# Run repo format/lint/test checks over <parent>..<branch>, not worktree-only diffs
```

## Push And Merge Recipes

### Before Force Push

```text
[ ] Local branch is the intended branch and parent is the intended lower layer or base.
[ ] Remote branch and expected old SHA were fetched recently.
[ ] Layer delta was inspected after replay and shared users are accounted for.
```

Use `git push --force-with-lease origin <local>:<remote>`, pushing bottom-up.

### Merge Order

```text
merge L1 -> rebase L2 -> merge L2 -> rebase L3 -> merge L3
```

Do not merge an upper branch before its lower dependency unless the hosting
system natively enforces stacked dependencies and rollback expectations are clear.
