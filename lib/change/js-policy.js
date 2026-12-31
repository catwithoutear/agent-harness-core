export const STATUSES = new Set(["draft", "active", "ready", "done", "frozen", "superseded"]);

export const CHANGE_ID_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const DECISION_ID_REGEX = /^DR-\d{3}$/;
export const DECISION_FILENAME_REGEX = /^DR-\d{3}-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
export const REVIEW_FILENAME_REGEX = /^R\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;

export const ARTIFACTS = {
  plan: {
    naming: "plan.md",
    requiredFields: ["artifact", "status", "tags"],
    optionalFields: ["description"],
    allowedStatuses: ["draft", "active", "ready", "done"],
    template: "templates/changes/plan.md"
  },
  "decision-record": {
    naming: "decisions/DR-<nnn>-<kebab-slug>.md",
    requiredFields: ["artifact", "status", "tags"],
    optionalFields: ["description", "supersedes"],
    allowedStatuses: ["draft", "frozen", "superseded"],
    template: "templates/changes/decisions/decision-record.md"
  },
  "review-round": {
    naming: "reviews/R<nn>-<kebab-slug>.md",
    requiredFields: ["artifact", "status", "tags"],
    optionalFields: ["description"],
    allowedStatuses: ["draft", "ready"],
    template: null
  }
};

export const CHANGE_CHILD_DIRECTORIES = {
  decisions: {
    childArtifact: "decision-record",
    pattern: "DR-<nnn>-<kebab-slug>.md",
    filenameRegex: DECISION_FILENAME_REGEX
  },
  reviews: {
    childArtifact: "review-round",
    pattern: "R<nn>-<kebab-slug>.md",
    filenameRegex: REVIEW_FILENAME_REGEX
  }
};

export const COMMANDS = {
  policy: "harness-change-doc policy --json",
  resolve: "harness-change-doc resolve --json",
  init: "harness-change-doc init <change> --json",
  status: "harness-change-doc status [change] --json",
  read: "harness-change-doc read <change>",
  add_decision: "harness-change-doc add-decision <change> --slug <slug>",
  add_review: "harness-change-doc add-review <change> --slug <slug> [--round <n>]",
  set_status: "harness-change-doc set-status <change> --path <rel-path> --status <status>"
};

export function projectionPolicy() {
  return {
    version: 4,
    artifacts: Object.fromEntries(
      Object.entries(ARTIFACTS)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, policy]) => [
          name,
          {
            required_fields: policy.requiredFields,
            optional_fields: policy.optionalFields,
            allowed_statuses: policy.allowedStatuses,
            naming: policy.naming,
            template: policy.template
          }
        ])
    ),
    statuses: [...STATUSES].sort(),
    child_directories: Object.fromEntries(
      Object.entries(CHANGE_CHILD_DIRECTORIES).map(([name, value]) => [
        name,
        {
          child_artifact: value.childArtifact,
          pattern: value.pattern,
          filename_regex: value.filenameRegex.source
        }
      ])
    ),
    commands: COMMANDS
  };
}

export function statusAllowed(artifactName, status) {
  return Boolean(ARTIFACTS[artifactName]?.allowedStatuses.includes(status));
}

export function requiredFields(artifactName) {
  return ARTIFACTS[artifactName]?.requiredFields ?? [];
}

export function managedChangeDirectories() {
  return new Set(Object.keys(CHANGE_CHILD_DIRECTORIES));
}
