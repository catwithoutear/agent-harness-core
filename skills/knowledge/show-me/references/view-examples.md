# Show Me View Examples

Load only the section matching the view you selected in `../SKILL.md`.

## Pseudocode (logic or algorithm)

```text
on(save)
  if content is unchanged
    return cached result
  write new content
  return fresh result
```

## Call Tree (runtime control flow)

```text
submitForm
  createSession
    persistPrompt
    launchAgent
  navigateToSession
```

## Component Tree (UI structure)

```tsx
<SessionPage> (apps/example/src/routes/session.tsx)
  useSessionEvents()
  <SessionToolbar>
    <RunSkillButton> (packages/ui)
```

## Shallow File Tree (responsibility or broad refactor)

```text
src/
├── commands/       # parses user actions
├── sessions/       # owns session state
└── transport/      # sends API requests
```

## Mermaid (interaction, control flow, or data flow)

```mermaid
sequenceDiagram
    participant User
    participant UI
    participant Daemon
    User->>UI: choose command
    UI->>Daemon: send expanded prompt
    Daemon-->>UI: stream result
```

## Diff Shapes (changes against an existing structure)

For a component change:

```diff
 <SessionPage>
   useSessionEvents()
   <SessionToolbar>
 +    <RunSkillButton />
   <SessionTimeline>
 +    <SkillResultCard />
```

For a file-layout change:

```diff
 src/
 ├── commands/
 +│   └── show-me.ts       # expands the slash command
 ├── sessions/
 -└── transport.ts
 +└── transport/
 +    ├── client.ts
 +    └── stream.ts
```

For a call-tree or call-stack change:

```diff
 submitForm
   createSession
     persistPrompt
 +    expandSkillMention
     launchAgent
 -  navigateToSession
 +  navigateToSession
 +    subscribeToEvents
```

For a state or control-flow change:

```diff
 on(save)
 -  write content
 +  if content is unchanged
 +    return cached result
 +  write new content
 +  invalidate cache
```

## Whole Block (mostly new or copyable target shape)

```ts
function expandSkill(command: string): string {
  const skillName = command.slice(1)
  return `use the ${skillName} skill`
}
```
