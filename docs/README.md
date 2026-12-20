# docs/

`agentskills/` is a local, read-only reference clone of the official Agent Skills guide and specification repository:

- Upstream: <https://github.com/agentskills/agentskills>
- Purpose: Reference when authoring or reviewing skills in this repository. It is **not part of this repository** and is ignored via `.gitignore` (`docs/agentskills/`)—do not commit it.
- Key files:
  - `docs/specification.mdx` — `SKILL.md` format, frontmatter constraints (`name` ≤ 64, `description` ≤ 1024, `name` matching the directory name, etc.), progressive disclosure, and file reference conventions
  - `docs/skill-creation/best-practices.mdx` — skill decomposition, gotchas, validation loops, and context budgets
  - `docs/skill-creation/optimizing-descriptions.mdx` — trigger phrasing and description tuning
  - `docs/skill-creation/using-scripts.mdx` — conventions for scripts bundled inside skills
  - `skills-ref/` — official reference validator (`skills-ref validate <skill-dir>`)

To clone or refresh it:

```bash
git clone --depth 1 https://github.com/agentskills/agentskills.git docs/agentskills
```

License: Apache-2.0 for code, CC-BY-4.0 for documentation. See `LICENSE` and `docs/LICENSE` inside the cloned directory for full details.

> This repository's skills and guides live under `skills/`. `docs/` contains only this README and gitignored reference material.
