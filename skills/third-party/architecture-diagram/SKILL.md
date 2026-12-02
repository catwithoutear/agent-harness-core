---
name: architecture-diagram
description: Use when creating standalone dark-themed HTML/SVG architecture, cloud, infrastructure, service-mesh, or deployment diagrams.
---

# Architecture Diagram Skill

Generate dark-themed technical architecture diagrams as standalone HTML files with
inline SVG graphics. No external tools, API keys, or rendering libraries are
needed—write the self-contained HTML file and verify it in a browser.

## Scope

**Best suited for:**
- Software system architecture (frontend / backend / database layers)
- Cloud infrastructure (VPC, regions, subnets, managed services)
- Microservice / service-mesh topology, database + API maps, deployment diagrams

**Look elsewhere first for:**
- General inline chat diagrams or diffs (`show-me`)
- Validated interactive JSON-IR diagrams (`archify`) or raw Mermaid batch rendering (`mermaid-diagrams`)
- Non-infra scientific/educational/hand-drawn visuals

Based on [Cocoon AI's architecture-diagram-generator](https://github.com/Cocoon-AI/architecture-diagram-generator) (MIT).

## Workflow

1. Gather components, boundaries, connections, and technologies from source or user input.
2. Load [`templates/template.html`](templates/template.html) for the full CSS, layout, and SVG component/arrow reference.
3. Generate one self-contained `.html` file using the design system below and save to the user-specified path (or `./<project-name>-architecture.html`).
4. Visually inspect the rendered HTML in a browser when available to check for clipped labels, overlapping nodes/buses, and legend placement; if no browser is available, report the visual check as `not run`.

## Design System & Visual Language

| Component Type | Fill (`rgba`) | Stroke (Hex) |
|---|---|---|
| **Frontend** | `rgba(8, 51, 68, 0.4)` | `#22d3ee` |
| **Backend** | `rgba(6, 78, 59, 0.4)` | `#34d399` |
| **Database** | `rgba(76, 29, 149, 0.4)` | `#a78bfa` |
| **Cloud / Infra** | `rgba(120, 53, 15, 0.3)` | `#fbbf24` |
| **Security** | `rgba(136, 19, 55, 0.4)` | `#fb7185` |
| **Message Bus** | `rgba(251, 146, 60, 0.3)` | `#fb923c` |
| **External** | `rgba(30, 41, 59, 0.5)` | `#94a3b8` |

- **Typography & Background:** Monospace (`JetBrains Mono`), 12px names / 9px sublabels / 8px annotations / 7px tiny labels, Slate-950 (`#020617`) with a 40px `#1e293b` grid pattern.
- **Component Masking:** Use rounded rects (`rx="6"`, 1.5px stroke) over an opaque `#0f172a` backing rect so earlier arrows never bleed through semi-transparent fills.
- **Connection Rules:** Draw arrows early in SVG (behind boxes); use SVG markers for arrowheads; rose dashed lines (`#fb7185`) for security flows; dashed boundaries (`4,4` rose for security groups, `8,4` amber `rx="12"` for regions).
- **Spacing & Legend:** 60px standard box height (80–120px large), minimum 40px vertical gap, message buses in gaps between services, and legend placed at least 20px below the lowest boundary Y-coordinate.
- **Layout:** Header -> Main SVG card -> 3 Summary Cards -> minimal Footer. Inline CSS and SVG only; no JavaScript.
