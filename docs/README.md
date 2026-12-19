# docs/

`agentskills/` 是官方 Agent Skills 指南与规范仓库的本地只读参考克隆：

- 上游：<https://github.com/agentskills/agentskills>
- 用途：编写/评审本仓库技能时对照规范，**不属于本仓库内容**，已写入 `.gitignore`（`docs/agentskills/`），不要提交。
- 关键文件：
  - `docs/specification.mdx` — `SKILL.md` 格式、frontmatter 字段约束（`name` ≤ 64、`description` ≤ 1024、`name` 与目录同名等）、渐进式披露、文件引用规范
  - `docs/skill-creation/best-practices.mdx` — 技能拆分、Gotchas、校验循环、上下文预算
  - `docs/skill-creation/optimizing-descriptions.mdx` — 触发词与 description 优化
  - `docs/skill-creation/using-scripts.mdx` — 技能内脚本约定
  - `skills-ref/` — 官方参考校验器（`skills-ref validate <skill-dir>`）

重新拉取：

```bash
git clone --depth 1 https://github.com/agentskills/agentskills.git docs/agentskills
```

许可证：代码 Apache-2.0、文档 CC-BY-4.0，详见克隆目录内的 `LICENSE` / `docs/LICENSE`。

> 本仓库的技能正文与教程在 `skills/` 下；`docs/` 只放说明与被忽略的参考材料。
