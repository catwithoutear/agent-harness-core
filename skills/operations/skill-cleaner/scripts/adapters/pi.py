"""Pi adapter (pi 1.12.0)."""

from __future__ import annotations

import os
from typing import Optional

from .base import AgentAdapter, Skill, exists


class PiAdapter(AgentAdapter):
    agent_name = "pi"

    def skill_roots(self) -> list[str]:
        home = os.path.expanduser("~")
        roots = [
            os.path.join(home, ".pi/agent/skills"),
            os.path.join(home, ".agents/skills"),
            os.path.abspath(".pi/skills"),
            os.path.abspath(".agents/skills"),
        ]
        return [r for r in roots if exists(r)]

    def log_paths(self, deep: bool = False) -> list[str]:
        home = os.path.expanduser("~")
        paths = [os.path.join(home, ".pi/agent/sessions")]
        if deep:
            paths.append(os.path.join(home, ".pi/agent/logs"))
        return [p for p in paths if exists(p)]

    def history_file_paths(self) -> list[str]:
        return []

    def config_paths(self) -> list[str]:
        home = os.path.expanduser("~")
        return [os.path.join(home, ".pi/agent/settings.json")]

    def get_context_window(self) -> tuple[Optional[int], Optional[float], str]:
        return (None, None, "unknown")

    def get_disabled_skills(self, roots: list[str]) -> set[str]:
        return set()

    def keep_priority(self, skill: Skill) -> int:
        r = skill.root.replace(os.path.expanduser("~"), "~")
        if "/.pi/agent/skills" in r:
            return 3
        return 4

    def scope_for_root(self, root: str) -> str:
        r = root.replace(os.path.expanduser("~"), "~")
        if "/.agents/skills" in r:
            return "pi-shared"
        if "/.pi/skills" in r:
            return "pi-project"
        return "pi"
