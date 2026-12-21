#!/usr/bin/env node
/**
 * check-repo.mjs — deterministic, dependency-free QA for the PDFPost Agent Skills repo.
 *
 * Usage (from the repo root or anywhere):
 *   node scripts/check-repo.mjs            # human-readable report; exit 1 on errors
 *   node scripts/check-repo.mjs --json     # machine-readable report (JSON on stdout)
 *   node scripts/check-repo.mjs --help
 *
 * Paths are resolved relative to this script's own location, so the script survives
 * repo renames and symlinks. It scans `skills/` only (never `docs/`). Authoritative
 * sibling repos (`../architecture`, `../pdfpost-api`, `../pdfpost-mcp`) are read when
 * present; when they are absent the script falls back to embedded canonical facts and
 * emits a warning, so it can run standalone.
 *
 * What is checked
 * ---------------
 * 1. Structure / Agent Skills spec (https://agentskills.io/specification):
 *    - every direct child directory of `skills/` has a `SKILL.md`;
 *    - frontmatter has `name` + `description`; `name` is 1..=64 chars, lowercase
 *      alnum + single hyphens, no leading/trailing hyphen, equals the directory name;
 *    - `description` is 1..=1024 chars and mentions PDFPost or an explicit trigger;
 *    - optional `compatibility` <= 500 chars; `metadata` is a string map; `allowed-tools`
 *      is a string; unknown top-level keys are reported as warnings;
 *    - body is non-empty; `SKILL.md` > 500 lines is an error.
 * 2. Relative Markdown links/images and reference definitions resolve to existing
 *    files. External URLs, `mailto:`, `tel:`, `data:` and pure `#anchors` are ignored.
 *    Links escaping the repo or pointing at `docs/` are errors.
 * 3. Every JSON file under `skills/` (especially `skills/** /examples/`) parses.
 * 4. Plans / limits consistency: plan tables and prose plan triples are extracted and
 *    compared with `../pdfpost-api/config/plans.toml` (or embedded canonical values),
 *    cross-skill contradictions are reported, and non-plan limits (preview 30/h,
 *    cc <= 10, attachments <= 10, 18 MiB, 50/100 pages, 2 MiB / 512 KiB, 25 versions,
 *    100 logs, 200 WebP, 60 token req/min) are checked for wrong values.
 * 5. MCP tool list: 26 tool names from `../pdfpost-mcp` (`EXPECTED_TOOLS`) must all be
 *    documented; invented tool-like identifiers are reported.
 * 6. Open API endpoints: 26 method+path entries from `../architecture/apis/open_api.md`
 *    section 2 must all be documented; unknown `/api/v1/...` paths and wrong methods are
 *    reported (negative/console-only statements are exempt).
 * 7. Cross-cutting behaviours confirmed by the lead/source: maxLength/itemMaxLength
 *    1..=1024 + runtime 1024-byte cap (stale 20,000 rejected); effective ~2 MiB Axum JSON
 *    body limit vs documented 32 MiB/36 MiB; 202 shapes (`statusUrl` for render/batch,
 *    `pollUrl`+`estimatedAttachments`/`total` for deliver); 6-counter `deliverySummary`;
 *    delivery worker filtering `managed_domain`.
 * 8. Hygiene: possible leaked API keys (`ppk_...`), bearer tokens, private keys, signed
 *    URLs, absolute host paths, TODO/FIXME/TBD placeholders.
 *
 * Exit codes: 0 = no errors (warnings allowed), 1 = errors (or missing skills dir).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const SKILLS_DIR = path.join(REPO_ROOT, 'skills');
const WORKSPACE_ROOT = path.resolve(REPO_ROOT, '..');

const EXPECTED_SKILLS = ['pdfpost', 'pdfpost-api', 'pdfpost-pdf-templates', 'pdfpost-email-templates'];

const SOURCE_PATHS = {
  plans: path.join(WORKSPACE_ROOT, 'pdfpost-api', 'config', 'plans.toml'),
  openApi: path.join(WORKSPACE_ROOT, 'architecture', 'apis', 'open_api.md'),
  mcpToolsTest: path.join(WORKSPACE_ROOT, 'pdfpost-mcp', 'tests', 'tools.test.ts'),
  mcpToolsDir: path.join(WORKSPACE_ROOT, 'pdfpost-mcp', 'src', 'lib', 'mcp', 'tools'),
};

// ---------------------------------------------------------------------------
// Embedded canonical facts (used as fallback + drift check against sibling repos)
// Source: pdfpost-api/config/plans.toml; pdfpost-mcp/tests/tools.test.ts;
// architecture/apis/open_api.md §2. Update here when upstream changes.
// ---------------------------------------------------------------------------

const EMBEDDED_PLANS = {
  free: {
    pdf_monthly_limit: 1000,
    email_monthly_limit: 0,
    max_pdf_templates: 10,
    max_members: 10,
    max_mail_channels: 0,
    max_batch_size: 10,
    log_retention_days: 7,
    rate_limit_rpm: 20,
  },
  pro: {
    pdf_monthly_limit: 100000,
    email_monthly_limit: 100000,
    max_pdf_templates: null,
    max_members: 100,
    max_mail_channels: 3,
    max_batch_size: 100,
    log_retention_days: 30,
    rate_limit_rpm: 45,
  },
  business: {
    pdf_monthly_limit: 1000000,
    email_monthly_limit: 1000000,
    max_pdf_templates: null,
    max_members: 1000,
    max_mail_channels: 100,
    max_batch_size: 200,
    log_retention_days: 90,
    rate_limit_rpm: 90,
  },
};

const EMBEDDED_LIMITS = {
  max_workspaces_per_user: 10,
  max_owned_free_workspaces: 1,
  max_active_api_keys: 50,
  max_mail_routing_rules: 50,
};

const CANONICAL_TOOLS = [
  'get_workspace',
  'get_overview',
  'list_pdf_templates',
  'get_pdf_template',
  'create_pdf_template',
  'list_pdf_template_versions',
  'get_pdf_template_version',
  'create_pdf_template_version',
  'update_pdf_template_draft',
  'preview_pdf_template_version',
  'get_pdf_template_logs',
  'list_email_templates',
  'get_email_template',
  'create_email_template',
  'list_email_template_versions',
  'get_email_template_version',
  'create_email_template_version',
  'update_email_template_draft',
  'get_email_template_logs',
  'validate_render',
  'create_render_batch_token',
  'render_pdf',
  'render_pdf_batch',
  'deliver_email',
  'deliver_email_batch',
  'get_job',
];

const CANONICAL_ENDPOINTS = [
  ['GET', '/api/v1/workspace'],
  ['GET', '/api/v1/overview'],
  ['GET', '/api/v1/templates'],
  ['POST', '/api/v1/templates'],
  ['GET', '/api/v1/templates/{id}'],
  ['GET', '/api/v1/templates/{id}/logs'],
  ['GET', '/api/v1/templates/{id}/versions'],
  ['POST', '/api/v1/templates/{id}/versions'],
  ['GET', '/api/v1/templates/{id}/versions/{version_id}'],
  ['PUT', '/api/v1/templates/{id}/versions/{version_id}'],
  ['POST', '/api/v1/templates/{id}/versions/{version_id}/preview'],
  ['POST', '/api/v1/validate'],
  ['POST', '/api/v1/render/batch-token'],
  ['POST', '/api/v1/render'],
  ['POST', '/api/v1/render/batch'],
  ['GET', '/api/v1/jobs/{job_id}'],
  ['GET', '/api/v1/email-templates'],
  ['POST', '/api/v1/email-templates'],
  ['GET', '/api/v1/email-templates/{id}'],
  ['GET', '/api/v1/email-templates/{id}/logs'],
  ['GET', '/api/v1/email-templates/{id}/versions'],
  ['POST', '/api/v1/email-templates/{id}/versions'],
  ['GET', '/api/v1/email-templates/{id}/versions/{version_id}'],
  ['PUT', '/api/v1/email-templates/{id}/versions/{version_id}'],
  ['POST', '/api/v1/deliver'],
  ['POST', '/api/v1/deliver/batch'],
];

// 4-digit years and deliberately fake doc IDs should not be treated as plan numbers.
const KNOWN_DUMMY_PPK = new Set([
  // Fake example key that appears in architecture/apis/api_key.md; flagged unless a
  // skill explicitly needs it, because real-looking keys should not ship in a skill.
  'ppk_4e9bK8mNpQ2rStUvWxYz0123456789AbCdEfGhIjKlM',
]);

// ---------------------------------------------------------------------------
// Result collection
// ---------------------------------------------------------------------------

const errors = [];
const warnings = [];
const info = [];
const stats = {
  skills: { present: 0, expected: EXPECTED_SKILLS.length },
  checks: {},
};
const sources = {};

function rel(file) {
  return path.relative(REPO_ROOT, file) || '.';
}

function addError(section, file, line, message) {
  errors.push({ section, file: file ? rel(file) : undefined, line, message });
}

function addWarning(section, file, line, message) {
  warnings.push({ section, file: file ? rel(file) : undefined, line, message });
}

function addInfo(section, message) {
  info.push({ section, message });
}

function bump(section, key, n = 1) {
  stats.checks[section] ??= {};
  stats.checks[section][key] = (stats.checks[section][key] || 0) + n;
}

function fmtLocs(list) {
  return list
    .map((x) => `${rel(x.file)}${x.line ? `:${x.line}` : ''}`)
    .filter((v, i, a) => a.indexOf(v) === i)
    .join(', ');
}

// ---------------------------------------------------------------------------
// Generic file helpers
// ---------------------------------------------------------------------------

function walkFiles(dir, predicate, opts = {}) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    if (opts.skipHidden && entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) out.push(...walkFiles(full, predicate, opts));
    else if (entry.isFile() && predicate(full)) out.push(full);
  }
  return out;
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function lineCount(text) {
  return text.split('\n').length;
}

/** Replace fenced code block contents (and fences) with empty lines, preserving line numbers. */
function maskFences(text) {
  const lines = text.split('\n');
  let inFence = false;
  return lines
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return '';
      }
      return inFence ? '' : line;
    })
    .join('\n');
}

/** Blank inline code spans while preserving newlines/offsets. */
function maskInlineCode(text) {
  // Match a backtick run with a closing run of the same length so spans such as
  // ```` ``` ```` (a literal triple-backtick inside a 4-backtick span) are handled.
  return text.replace(/(?<!`)(`+)([\s\S]*?)(?<!`)\1(?!`)/g, (m) => m.replace(/[^\n]/g, ' '));
}

/** Blank HTML comments. */
function maskHtmlComments(text) {
  return text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
}

function stripMdFormatting(s) {
  return s.replace(/`/g, '').replace(/\*\*/g, '').replace(/\u00a0/g, ' ');
}

function lineNumberAt(text, index) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') n++;
  return n;
}

// ---------------------------------------------------------------------------
// Minimal YAML frontmatter parser (no dependencies)
// ---------------------------------------------------------------------------

function stripYamlInlineComment(raw) {
  let quote = null;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (quote) {
      if (c === quote) {
        if (quote === "'" && raw[i + 1] === "'") i++;
        else quote = null;
      }
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(raw[i - 1]))) return raw.slice(0, i);
  }
  return raw;
}

function unquoteYaml(s) {
  const t = s.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    try {
      return JSON.parse(t);
    } catch {
      return t.slice(1, -1);
    }
  }
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) {
    return t.slice(1, -1).replace(/''/g, "'");
  }
  return t;
}

function parseYamlScalar(raw) {
  const s = stripYamlInlineComment(raw).trim();
  if (s === '') return '';
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null' || s === '~') return null;
  if (/^-?\d+$/.test(s)) return Number(s);
  return unquoteYaml(s);
}

function parseNestedFrontmatterBlock(block) {
  const obj = {};
  let isList = false;
  for (const rawLine of block) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^-\s/.test(line) || line === '-') {
      isList = true;
      continue;
    }
    const m = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
    if (m) obj[m[1]] = parseYamlScalar(m[2]);
  }
  return isList ? { __list: true, ...obj } : obj;
}

function parseFrontmatter(text) {
  const src = text.replace(/^\uFEFF/, '');
  const lines = src.split(/\r?\n/);
  if (lines.length === 0 || lines[0].trim() !== '---') {
    return { error: 'missing YAML frontmatter: file must start with a `---` line' };
  }
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      end = i;
      break;
    }
  }
  if (end === -1) return { error: 'unterminated YAML frontmatter (no closing `---`)' };

  const fields = {};
  const keyLines = {};
  const issues = [];
  let i = 1;
  while (i < end) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) {
      i++;
      continue;
    }
    const m = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) {
      issues.push({ line: i + 1, message: `unsupported frontmatter syntax: \`${line.trim().slice(0, 60)}\`` });
      i++;
      continue;
    }
    const key = m[1];
    const rawValue = m[2];
    const keyLine = i + 1;
    if (Object.prototype.hasOwnProperty.call(fields, key)) {
      issues.push({ line: keyLine, message: `duplicate frontmatter key \`${key}\`` });
    }
    let value;
    if (/^[|>][+-]?\s*(?:#.*)?$/.test(rawValue.trim())) {
      // Block scalar (folded/literal): collect indented continuation lines.
      const style = rawValue.trim()[0];
      const block = [];
      let j = i + 1;
      while (j < end) {
        const l = lines[j];
        if (l.trim() === '') {
          block.push('');
          j++;
          continue;
        }
        if (/^\s/.test(l)) {
          block.push(l.replace(/^\s{1,}/, ''));
          j++;
        } else break;
      }
      let joined;
      if (style === '|') {
        joined = block.join('\n');
      } else {
        const parts = [];
        let buf = [];
        for (const b of block) {
          if (b === '') {
            if (buf.length) {
              parts.push(buf.join(' '));
              buf = [];
            }
            parts.push('');
          } else buf.push(b);
        }
        if (buf.length) parts.push(buf.join(' '));
        joined = parts.join('\n');
      }
      joined = joined.replace(/\n+$/, '');
      value = joined;
      i = j;
    } else if (rawValue.trim() === '') {
      const block = [];
      let j = i + 1;
      while (j < end) {
        const l = lines[j];
        if (l.trim() === '') {
          j++;
          continue;
        }
        if (/^\s/.test(l)) {
          block.push(l);
          j++;
        } else break;
      }
      value = block.length ? parseNestedFrontmatterBlock(block) : '';
      i = j;
    } else {
      value = parseYamlScalar(rawValue);
      i++;
    }
    fields[key] = value;
    keyLines[key] = keyLine;
  }
  return {
    fields,
    keyLines,
    issues,
    bodyStartLine: end + 2,
    body: lines.slice(end + 1).join('\n'),
    raw: src,
  };
}

// ---------------------------------------------------------------------------
// 1. Structure / frontmatter
// ---------------------------------------------------------------------------

function checkStructure() {
  const section = 'structure';
  if (!isDir(SKILLS_DIR)) {
    addError(section, SKILLS_DIR, undefined, '`skills/` directory is missing');
    return { skills: [], frontmatterByFile: new Map(), bodyStartByFile: new Map() };
  }
  const entries = fs
    .readdirSync(SKILLS_DIR, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));
  const skillDirs = entries.filter((e) => e.isDirectory()).map((e) => e.name);
  const skillFiles = [];

  if (skillDirs.length === 0) {
    addError(section, SKILLS_DIR, undefined, '`skills/` contains no skill directories');
  }
  for (const expected of EXPECTED_SKILLS) {
    if (!skillDirs.includes(expected)) {
      addWarning(section, SKILLS_DIR, undefined, `expected skill directory \`skills/${expected}/\` is missing (drafts incomplete?)`);
    }
  }
  stats.skills.present = skillDirs.length;

  const frontmatterByFile = new Map();
  const bodyStartByFile = new Map();
  const TRIGGER_RE =
    /\b(?:use when|use for|use this|use it when|when (?:the )?(?:user|task|working|you|asked|handling|creating|editing|rendering|sending|delivering)|whenever|trigger|asks? (?:about|for|to)|for (?:working with|handling|creating|editing|rendering|sending|delivering)|relevant when)\b|用于|适用于|当.{0,24}时|触发|场景/i;

  for (const dirName of skillDirs) {
    const dir = path.join(SKILLS_DIR, dirName);
    const skillFile = path.join(dir, 'SKILL.md');
    if (!isFile(skillFile)) {
      addError(section, dir, undefined, `skill directory \`skills/${dirName}/\` has no SKILL.md`);
      continue;
    }
    skillFiles.push(skillFile);
    bump(section, 'skillsChecked');

    // Directory name itself must satisfy the Agent Skills naming rule (it is also the name).
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(dirName) || dirName.length > 64) {
      addError(section, dir, undefined, `skill directory name \`${dirName}\` is not a valid Agent Skills name (1..=64 chars, lowercase letters/digits/single hyphens)`);
    }

    const text = readText(skillFile);
    const fm = parseFrontmatter(text);
    if (fm.error) {
      addError(section, skillFile, 1, fm.error);
      continue;
    }
    frontmatterByFile.set(skillFile, fm.fields);
    bodyStartByFile.set(skillFile, fm.bodyStartLine);
    for (const issue of fm.issues) addError(section, skillFile, issue.line, issue.message);

    const allowedKeys = new Set(['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools']);
    for (const key of Object.keys(fm.fields)) {
      if (!allowedKeys.has(key)) {
        addWarning(section, skillFile, fm.keyLines[key], `unknown frontmatter field \`${key}\` (Agent Skills spec defines name, description, license, compatibility, metadata, allowed-tools)`);
      }
    }

    const name = fm.fields.name;
    const nameLine = fm.keyLines.name;
    if (name === undefined) {
      addError(section, skillFile, 1, 'frontmatter is missing required `name`');
    } else if (typeof name !== 'string' || name.trim() === '') {
      addError(section, skillFile, nameLine, '`name` must be a non-empty string');
    } else {
      const chars = [...name];
      if (chars.length < 1 || chars.length > 64) {
        addError(section, skillFile, nameLine, `\`name\` must be 1..=64 characters (got ${chars.length})`);
      }
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
        addError(section, skillFile, nameLine, `\`name\` must use lowercase letters/digits and single hyphens only, with no leading/trailing or consecutive hyphens (got \`${name}\`)`);
      }
      if (name !== dirName) {
        addError(section, skillFile, nameLine, `\`name\` (\`${name}\`) must match the parent directory name (\`${dirName}\`)`);
      }
    }

    const description = fm.fields.description;
    const descLine = fm.keyLines.description;
    if (description === undefined) {
      addError(section, skillFile, 1, 'frontmatter is missing required `description`');
    } else if (typeof description !== 'string' || description.trim() === '') {
      addError(section, skillFile, descLine, '`description` must be a non-empty string');
    } else {
      const chars = [...description];
      if (chars.length > 1024) {
        addError(section, skillFile, descLine, `\`description\` exceeds the 1024-character Agent Skills limit (got ${chars.length})`);
      }
      const mentionsPdfPost = /pdfpost/i.test(description);
      const hasTrigger = TRIGGER_RE.test(description);
      if (!mentionsPdfPost && !hasTrigger) {
        addError(section, skillFile, descLine, '`description` must mention PDFPost or include a clear usage trigger (e.g. "Use when ...")');
      } else if (!mentionsPdfPost) {
        addWarning(section, skillFile, descLine, '`description` has a trigger but does not mention "PDFPost"; consider naming the product for discovery');
      }
      if (chars.length < 40) {
        addWarning(section, skillFile, descLine, `\`description\` is very short (${chars.length} chars); describe both what the skill does and when to use it`);
      }
    }

    if (fm.fields.compatibility !== undefined) {
      const c = fm.fields.compatibility;
      if (typeof c !== 'string' || c.trim() === '') {
        addError(section, skillFile, fm.keyLines.compatibility, '`compatibility` must be a non-empty string when present');
      } else if ([...c].length > 500) {
        addError(section, skillFile, fm.keyLines.compatibility, `\`compatibility\` exceeds 500 characters (got ${[...c].length})`);
      }
    }
    if (fm.fields.metadata !== undefined) {
      const meta = fm.fields.metadata;
      if (!meta || typeof meta !== 'object' || Array.isArray(meta) || meta.__list) {
        addError(section, skillFile, fm.keyLines.metadata, '`metadata` must be a map of string keys to string values');
      } else {
        for (const [k, v] of Object.entries(meta)) {
          if (k === '__list') continue;
          if (typeof v !== 'string') {
            addError(section, skillFile, fm.keyLines.metadata, `\`metadata.${k}\` must be a string (quote values such as version numbers)`);
          }
        }
      }
    }
    if (fm.fields['allowed-tools'] !== undefined && typeof fm.fields['allowed-tools'] !== 'string') {
      addError(section, skillFile, fm.keyLines['allowed-tools'], '`allowed-tools` must be a space-separated string');
    }
    if (fm.fields.license !== undefined && typeof fm.fields.license !== 'string') {
      addError(section, skillFile, fm.keyLines.license, '`license` must be a string');
    }

    if (!fm.body || fm.body.trim() === '') {
      addError(section, skillFile, fm.bodyStartLine, 'SKILL.md body is empty');
    }
    const lines = lineCount(text);
    if (lines > 500) {
      addError(section, skillFile, undefined, `SKILL.md is ${lines} lines; keep it under 500 lines (move detail into references/)`);
    } else if (lines > 350) {
      addWarning(section, skillFile, undefined, `SKILL.md is ${lines} lines; progressive disclosure recommends keeping it well below 500 (150-300 ideal)`);
    }
  }
  return { skills: skillDirs, skillFiles, frontmatterByFile, bodyStartByFile };
}

// ---------------------------------------------------------------------------
// 2. Relative Markdown links
// ---------------------------------------------------------------------------

function parseMarkdownLinkDest(raw) {
  let s = raw.trim();
  if (s.startsWith('<')) {
    const end = s.indexOf('>');
    if (end !== -1) return s.slice(1, end).trim();
  }
  // Drop an optional title: `(path "title")`, `(path 'title')`.
  const m = /^(\S+)(?:\s+["'(].*)?$/.exec(s);
  return m ? m[1] : s;
}

function checkLinks(markdownFiles) {
  const section = 'links';
  const checkedTargets = new Set();
  for (const file of markdownFiles) {
    let text = readText(file);
    text = maskFences(text);
    text = maskInlineCode(text);
    text = maskHtmlComments(text);
    const found = [];
    // Inline links and images. Link text may contain inline code (masked as spaces) or brackets.
    const inlineRe = /!?\[([^\]]*)\]\(([^)\n]+)\)/g;
    let m;
    while ((m = inlineRe.exec(text))) {
      found.push({ raw: m[2], index: m.index, line: lineNumberAt(text, m.index) });
    }
    // Reference definitions: `[label]: target "title"`.
    const refRe = /^ {0,3}\[([^\]]+)\]:\s*(\S+)/gm;
    while ((m = refRe.exec(text))) {
      found.push({ raw: m[2], index: m.index, line: lineNumberAt(text, m.index) });
    }
    for (const item of found) {
      const destRaw = parseMarkdownLinkDest(item.raw);
      if (!destRaw) continue;
      if (destRaw.startsWith('#')) continue;
      if (destRaw.startsWith('//')) continue;
      if (/^(?:https?|mailto|tel|data|javascript):/i.test(destRaw)) continue;
      if (/^file:/i.test(destRaw)) {
        addError(section, file, item.line, `non-portable \`file:\` URL in link (\`${destRaw}\`); use a repo-relative path`);
        continue;
      }
      let target = destRaw;
      const hashIdx = target.indexOf('#');
      if (hashIdx !== -1) target = target.slice(0, hashIdx);
      const qIdx = target.indexOf('?');
      if (qIdx !== -1) target = target.slice(0, qIdx);
      try {
        target = decodeURIComponent(target);
      } catch {
        // keep raw target
      }
      target = target.trim();
      if (!target) continue;
      checkedTargets.add(`${file}::${target}`);
      bump(section, 'linksChecked');
      if (target.startsWith('/')) {
        addError(section, file, item.line, `absolute link target \`${target}\`; use a path relative to the Markdown file`);
        continue;
      }
      const resolved = path.resolve(path.dirname(file), target);
      const insideRepo = resolved === REPO_ROOT || resolved.startsWith(REPO_ROOT + path.sep);
      if (!insideRepo) {
        // Even if the file exists on disk (e.g. ../../pdfpost-api/...), it is not portable.
        if (fs.existsSync(resolved)) {
          addError(section, file, item.line, `link \`${target}\` escapes the repository (resolves to \`${resolved}\`); skills must be self-contained`);
        } else {
          addError(section, file, item.line, `broken relative link \`${target}\` (resolves outside the repository)`);
        }
        continue;
      }
      if (resolved === path.join(REPO_ROOT, 'docs') || resolved.startsWith(path.join(REPO_ROOT, 'docs') + path.sep)) {
        addError(section, file, item.line, `link \`${target}\` points into gitignored \`docs/\`; do not depend on \`docs/agentskills/\``);
        continue;
      }
      if (!fs.existsSync(resolved)) {
        // Give a clearer hint if it only resolves from the repo root.
        const rootResolved = path.resolve(REPO_ROOT, target);
        if (fs.existsSync(rootResolved)) {
          addError(section, file, item.line, `link \`${target}\` only resolves from the repo root; make it relative to this Markdown file`);
        } else {
          addError(section, file, item.line, `broken relative link \`${target}\` (no such file or directory)`);
        }
      }
    }
  }
  return checkedTargets;
}

// ---------------------------------------------------------------------------
// 3. JSON examples
// ---------------------------------------------------------------------------

function checkJsonFiles() {
  const section = 'json';
  const files = walkFiles(SKILLS_DIR, (f) => f.toLowerCase().endsWith('.json'));
  for (const file of files) {
    bump(section, 'jsonFiles');
    if (file.includes(`${path.sep}examples${path.sep}`)) bump(section, 'exampleJsonFiles');
    const text = readText(file);
    try {
      JSON.parse(text);
    } catch (e) {
      let line;
      const msg = String(e && e.message ? e.message : e);
      const m = /line (\d+) column (\d+)/i.exec(msg);
      if (m) line = Number(m[1]);
      else {
        const pm = /position (\d+)/i.exec(msg);
        if (pm) line = lineNumberAt(text, Number(pm[1]));
      }
      addError(section, file, line, `invalid JSON: ${msg}`);
    }
  }
  // Also validate `.jsonl`/`.ndjson` examples line-by-line (if any are added later).
  for (const file of walkFiles(SKILLS_DIR, (f) => /\.(jsonl|ndjson)$/i.test(f))) {
    bump(section, 'jsonlFiles');
    const lines = readText(file).split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (!line.trim()) return;
      try {
        JSON.parse(line);
      } catch (e) {
        addError(section, file, idx + 1, `invalid JSONL line: ${e.message}`);
      }
    });
  }
}

// ---------------------------------------------------------------------------
// 4. Plans / limits
// ---------------------------------------------------------------------------

function parsePlansToml(text) {
  const plans = {};
  const limits = {};
  let section = '';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const sec = /^\[([^\]]+)\]$/.exec(line);
    if (sec) {
      section = sec[1].trim();
      continue;
    }
    const kv = /^([A-Za-z0-9_]+)\s*=\s*(.+)$/.exec(line);
    if (!kv) continue;
    const key = kv[1];
    let value = kv[2].trim();
    if (value === 'true') value = true;
    else if (value === 'false') value = false;
    else if (/^-?\d+$/.test(value)) value = Number(value);
    else value = value.replace(/^["']|["']$/g, '');
    let m;
    if ((m = /^plans\.([a-z0-9_]+)\.entitlements$/.exec(section))) {
      plans[m[1]] ??= {};
      plans[m[1]][key] = value;
    } else if (section === 'account_limits' || section === 'workspace_limits') {
      limits[key] = value;
    }
  }
  // Fields absent for a plan (e.g. max_pdf_templates) mean "unlimited" -> null.
  for (const plan of Object.keys(plans)) {
    for (const key of ['max_pdf_templates', 'max_members', 'max_mail_channels']) {
      if (!(key in plans[plan])) plans[plan][key] = null;
    }
  }
  return { plans, limits };
}

const PLAN_LIMIT_KEYS = [
  'pdf_monthly_limit',
  'email_monthly_limit',
  'max_pdf_templates',
  'max_members',
  'max_mail_channels',
  'max_batch_size',
  'log_retention_days',
  'rate_limit_rpm',
];

function loadPlanFacts() {
  const section = 'plans';
  if (isFile(SOURCE_PATHS.plans)) {
    const parsed = parsePlansToml(readText(SOURCE_PATHS.plans));
    if (Object.keys(parsed.plans).length === 0) {
      addWarning(section, SOURCE_PATHS.plans, undefined, 'could not parse any plans from plans.toml; using embedded canonical values');
      sources.plans = 'embedded';
      return { plans: EMBEDDED_PLANS, limits: EMBEDDED_LIMITS };
    }
    sources.plans = rel(SOURCE_PATHS.plans);
    // Drift check against embedded canonical facts.
    for (const plan of ['free', 'pro', 'business']) {
      for (const key of PLAN_LIMIT_KEYS) {
        const a = parsed.plans[plan]?.[key];
        const b = EMBEDDED_PLANS[plan]?.[key];
        if (a !== b) {
          addWarning(section, SOURCE_PATHS.plans, undefined, `plans.toml drift: ${plan}.${key} = ${JSON.stringify(a)} but check-repo.mjs embeds ${JSON.stringify(b)}; update check-repo.mjs`);
        }
      }
    }
    for (const key of Object.keys(EMBEDDED_LIMITS)) {
      if (parsed.limits[key] !== EMBEDDED_LIMITS[key]) {
        addWarning(section, SOURCE_PATHS.plans, undefined, `plans.toml drift: ${key} = ${JSON.stringify(parsed.limits[key])} but check-repo.mjs embeds ${JSON.stringify(EMBEDDED_LIMITS[key])}; update check-repo.mjs`);
      }
    }
    return { plans: parsed.plans, limits: { ...EMBEDDED_LIMITS, ...parsed.limits } };
  }
  addWarning(section, undefined, undefined, `source \`${rel(SOURCE_PATHS.plans)}\` not found; using embedded canonical plan values`);
  sources.plans = 'embedded';
  return { plans: EMBEDDED_PLANS, limits: EMBEDDED_LIMITS };
}

const PROP_DEFS = [
  {
    id: 'pdf_quota',
    label: 'PDF monthly quota',
    expected: (plans, p) => plans[p]?.pdf_monthly_limit ?? null,
    testLabel: (t) =>
      /pdf/.test(t) &&
      (/(quota|配额|额度|月|month|用量|渲染|render|limit|上限|次数|requests?|\/month)/.test(t) || t === 'pdf' || t === 'pdfs') &&
      !/(email|邮件|模板|template|batch|批量|页|page|附件|attachment|image|图片|文件|file|key|密钥|版本|version|通道|channel|member|成员|storage)/.test(t),
  },
  {
    id: 'email_quota',
    label: 'email monthly quota',
    expected: (plans, p) => plans[p]?.email_monthly_limit ?? null,
    testLabel: (t) =>
      /(email|邮件)/.test(t) &&
      /(quota|配额|额度|月|month|用量|发送量|limit|上限|次数|emails?\b|封)/.test(t) &&
      !/(模板|template|通道|channel|batch|批量|附件|attachment|rpm|限流|rate|key|密钥|版本|version|file|文件|deliver|delivery|投递|发送|支持|available|enabled|feature|能力|是否|supported)/.test(t),
  },
  {
    id: 'batch',
    label: 'max batch size',
    expected: (plans, p) => plans[p]?.max_batch_size ?? null,
    testLabel: (t) =>
      /(batch|批量)/.test(t) &&
      !/(token|webp|图片|image|附件|attachment|字节|bytes|上传|upload|mib|mb|kib|kb)/.test(t),
  },
  {
    id: 'rpm',
    label: 'rate limit (RPM)',
    expected: (plans, p) => plans[p]?.rate_limit_rpm ?? null,
    testLabel: (t) =>
      /(rpm|每分钟|rate.?limit|限流|requests?\s*(?:\/|per)\s*min|requests?\s*\/\s*min)/.test(t) &&
      !/(preview|预览|token|webhook|test|测试|public|公开|send|发送|upload|上传|diff|verify|channel|通道)/.test(t),
  },
  {
    id: 'log_retention',
    label: 'log retention (days)',
    expected: (plans, p) => plans[p]?.log_retention_days ?? null,
    testLabel: (t) =>
      /(?<![a-z])logs?(?![a-z])|日志/.test(t) && /(retention|保留|days?|天|留存)/.test(t) && !/(rows?|条数|count|limit|上限|size|大小|file|文件)/.test(t),
  },
  {
    id: 'pdf_templates',
    label: 'PDF template limit',
    expected: (plans, p) => plans[p]?.max_pdf_templates ?? null,
    testLabel: (t) =>
      /(模板|template)/.test(t) &&
      !/(email|邮件|version|版本|library|素材|asset)/.test(t) &&
      (/(pdf)/.test(t) || /(maxpdftemplates|模板数|模板上限|模板数量)/.test(t)),
  },
  {
    id: 'members',
    label: 'workspace members',
    expected: (plans, p) => plans[p]?.max_members ?? null,
    testLabel: (t) => /(member|成员|席位|seats?)/.test(t) && !/(template|模板)/.test(t),
  },
  {
    id: 'mail_channels',
    label: 'mail channels',
    expected: (plans, p) => plans[p]?.max_mail_channels ?? null,
    testLabel: (t) =>
      /(channel|通道)/.test(t) &&
      !/(routing|路由|规则|rule|template|模板|webhook|回调|allow_|custom.?domain|capability|entitlement|dto|boolean|flag)/.test(t),
  },
];

function normLabel(s) {
  return stripMdFormatting(String(s || ''))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function matchPropByLabel(label) {
  const t = normLabel(label);
  if (!t) return null;
  for (const def of PROP_DEFS) {
    if (def.testLabel(t)) return def;
  }
  return null;
}

function matchPropsByLabel(label) {
  const t = normLabel(label);
  if (!t) return [];
  return PROP_DEFS.filter((def) => def.testLabel(t));
}

function extractNumbers(cell) {
  const out = [];
  const re = /(\d[\d,]*(?:\.\d+)?)(\s*万|\s*[kK](?![a-zA-Z]))?/g;
  let m;
  while ((m = re.exec(cell))) {
    let n = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(n)) continue;
    if (m[2]) {
      if (/万/.test(m[2])) n *= 10000;
      else if (/[kK]/.test(m[2])) n *= 1000;
    }
    out.push(n);
  }
  return out;
}

function detectPlanCell(cell) {
  const t = normLabel(cell);
  if (!t) return null;
  const free = /\bfree\b/.test(t) || /免费/.test(t);
  const pro = /\bpro\b/.test(t) || /专业/.test(t);
  const business = /\bbusiness\b/.test(t) || /商业|团队/.test(t);
  const count = [free, pro, business].filter(Boolean).length;
  if (count !== 1) return null;
  if (free) return 'free';
  if (pro) return 'pro';
  return 'business';
}

function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim());
}

function parseMarkdownTables(lines) {
  const tables = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (
      /\|/.test(line) &&
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i + 1])
    ) {
      const header = splitTableRow(line);
      const rows = [];
      let j = i + 2;
      while (j < lines.length && /\|/.test(lines[j]) && lines[j].trim() !== '') {
        rows.push({ cells: splitTableRow(lines[j]), line: j + 1 });
        j++;
      }
      tables.push({ headerLine: i + 1, header, rows });
      i = j;
    } else i++;
  }
  return tables;
}

function cellOutcome(def, plans, plan, rawCell, file, line, tableLabel) {
  const expected = def.expected(plans, plan);
  const cell = stripMdFormatting(rawCell).trim();
  const nums = extractNumbers(cell);
  // Batch-size rows expressed in bytes/pages are a different fact; skip them.
  if (def.id === 'batch' && /(mib|mb|kib|kb|bytes?|字节|页|pages?)/i.test(cell)) return { skip: true };
  // Capability / gate tables (Allowed on Free, Pro or Business, Yes/No, true/false, ...) are not
  // plan entitlement counts; skip them rather than treating the label as a numeric entitlement.
  if (
    !/\d/.test(cell) &&
    /(?:allowed(?:\s+on)?|available(?:\s+on)?|supported|unsupported|not\s+supported|plan[- ]gated|no\s+plan\s+gate|pro\s*(?:\+|or|and|\/)?\s*business|business\s*(?:\+|or|and)?\s*pro|pro\+|paid|free|all\s+plans|none|n\/a|yes|no\b|true|false|enabled|disabled|blocked|denied|—|–|-)/i.test(cell)
  ) {
    return { skip: true };
  }
  let matched = false;
  let observed;
  if (expected === null) {
    if (nums.length === 0) {
      matched = /(不限|无限|无上限|unlimited|no\s*(?:cap|limit)|∞|n\/a|—|–|-|无)/i.test(cell) || cell === '';
      observed = matched ? 'unlimited' : cell || 'empty';
    } else {
      observed = nums.join('/');
    }
  } else if (expected === 0) {
    matched = nums.includes(0) || /(不支持|禁用|不可用|不包含|无邮件|disabled|not\s+(?:supported|included|available)|none|\bno\b|✗|❌|—|–|-)/i.test(cell);
    observed = nums.length ? nums.join('/') : matched ? '0' : cell || 'empty';
  } else {
    matched = nums.includes(expected);
    observed = nums.length ? nums.join('/') : cell || 'empty';
  }
  const value = matched ? expected : observed;
  const result = { matched, expected, observed, value, cell, def, plan, file, line, tableLabel };
  if (!matched) {
    const expText = expected === null ? 'unlimited' : String(expected);
    addError(
      'plans',
      file,
      line,
      `plan matrix mismatch for ${def.label} (${plan}): expected ${expText}, found "${cell || '(empty)'}"` +
        (tableLabel ? ` [row: ${tableLabel}]` : ''),
    );
  }
  return result;
}

const INLINE_PLAN_NAMES = [
  // Plan names are matched case-sensitively with a trailing boundary so "provider",
  // "Providing", "process", or lowercase "free of charge" are not mistaken for plans.
  { key: 'free', re: /(?:^|[^\w])(Free)(?![\w+])/g },
  { key: 'pro', re: /(?:^|[^\w])(Pro)(?![\w+])/g },
  { key: 'business', re: /(?:^|[^\w])(Business)(?![\w+])/g },
  { key: 'free', re: /(免费(?:版|方案)?)/g },
  { key: 'pro', re: /(专业(?:版|方案)?)/g },
  { key: 'business', re: /(商业(?:版|方案)?|团队(?:版|方案)?)/g },
];

const ANY_PLAN_RE = /(?:^|[^\w])(?:Free|Pro|Business)(?!\+)|免费|专业|商业|团队/;

function contextCategories(line) {
  const t = line.toLowerCase();
  const cats = new Set();
  const hasEmail = /(?:email|邮件|发信|投递)|(?<!test-)deliver/.test(t);
  const hasTemplate = /(template|模板)/.test(t);
  if (
    /(rpm|每分钟|rate.?limit|限流|requests?\s*(?:\/|per)\s*min)/.test(t) &&
    !/(preview|预览|token|webhook|test|测试|public|公开|send|发送|upload|上传|diff|verify|channel|通道)/.test(t)
  ) {
    cats.add('rpm');
  }
  if (
    /(batch|批量)/.test(t) &&
    !/(token|webp|图片|image|附件|attachment|页|page|upload|上传|mib|mb|kib|kb)/.test(t)
  ) {
    cats.add('batch');
  }
  if (hasEmail && !hasTemplate && !/(channel|通道|routing|路由)/.test(t)) cats.add('email_quota');
  if (
    /(pdf|渲染)/.test(t) &&
    !hasTemplate &&
    !/(batch|批量|页|page|attachment|附件|image|图片|token|文件|file)/.test(t)
  ) {
    cats.add('pdf_quota');
  }
  if (hasTemplate && !hasEmail && !/(version|版本|library|素材|asset)/.test(t)) cats.add('pdf_templates');
  if (
    /(?<![a-z])logs?(?![a-z])|日志|retention|保留/.test(t) &&
    /(retention|保留|days?|天)/.test(t) &&
    !/(rows?|条|count|limit|上限|max)/.test(t)
  ) {
    cats.add('log_retention');
  }
  if (/(member|成员|席位|seats?)/.test(t) && !hasTemplate) cats.add('members');
  if (/(channel|通道)/.test(t) && !/(routing|路由|规则|rule|template|模板|webhook)/.test(t)) cats.add('mail_channels');
  return [...cats];
}

function localCategory(after, before, line) {
  const a = after.toLowerCase();
  const b = before.toLowerCase();
  const ctx = line.toLowerCase();
  // Durations: "7 days" is log retention only when the line talks about log retention;
  // otherwise a time span ("30-day grace period", "24 h") is not a plan limit.
  if (
    /^[\s`*-]*(?:days?|天)\b/i.test(after) &&
    /(?<![a-z])logs?(?![a-z])|日志|retention|保留/i.test(ctx)
  ) {
    return { prop: 'log_retention' };
  }
  if (/^[\s`*-]*(?:days?|天|h\b|hours?|min(?:ute)?s?|秒|seconds?|ms\b|weeks?|months?|years?|年)/i.test(after)) {
    return { skip: true };
  }
  if (/^\s*(?:mib|mb|gib|gb|kib|kb|bytes?|字节)/i.test(after)) return { skip: true };
  if (/^\s*(?:页|pages?)/i.test(after)) return { skip: true };
  if (/^\s*(?:%|percent|x\b)/i.test(after)) return { skip: true };
  if (/^\s*(?:usd|\$|美元|元|cents?)/i.test(after) || /\$\s*$|usd\s*$/i.test(before)) return { skip: true };
  if (/(price|pricing|价格|月费|年费|cents)/i.test(ctx) && !/(quota|配额|额度|用量|limit|上限)/i.test(ctx)) return { skip: true };

  const hasTpl = /(template|模板)/.test(a + b);
  const hasEmail = /(?:email|邮件)|(?<!test-)deliver/.test(a + b);
  let m;
  if ((m = /^[\s`*]*(?:个|份|条|封|张|次)?[\s`*]*(?:pdf\s*)?(?:模板|templates?)\b/i.exec(after))) {
    if (hasEmail) return { skip: true };
    return { prop: 'pdf_templates' };
  }
  if ((m = /^[\s`*]*(?:个|条|封|张|次)?[\s`*]*(?:发信|mail\s+)?(?:通道|channels?)\b/i.exec(after))) {
    return { prop: 'mail_channels' };
  }
  if ((m = /^[\s`*]*(?:个|条|封|张|次)?[\s`*]*(?:members?|成员|席位)\b/i.exec(after))) {
    return { prop: 'members' };
  }
  if ((m = /^[\s`*]*(?:个|条|封|张|次)?[\s`*]*(?:batch|批量)/i.exec(after))) {
    return { prop: 'batch' };
  }
  if ((m = /^[\s`*]*(?:个|条|封|张|次)?[\s`*]*emails?\b/i.exec(after))) {
    if (hasTpl) return { skip: true };
    return { prop: 'email_quota' };
  }
  if ((m = /^[\s`*]*(?:个|条|封|张|次)?[\s`*]*(?:pdfs?|pdf)\b/i.exec(after))) {
    if (hasTpl) return { prop: 'pdf_templates' };
    return { prop: 'pdf_quota' };
  }
  if ((m = /^[\s`*]*(?:个|条|封|张|次)?[\s`*]*(?:rpm|requests?\s*(?:\/|per)\s*min(?:ute)?|req(?:uests)?\s*\/\s*min|次\s*\/\s*分(?:钟)?)/i.exec(after))) {
    return { prop: 'rpm' };
  }
  if (/\b(?:rpm|per minute|\/min)\b/i.test(a)) return { prop: 'rpm' };
  return { prop: null };
}

function checkPlans(markdownFiles) {
  const section = 'plans';
  const { plans, limits } = loadPlanFacts();
  // Guard: if the parsed catalogue unexpectedly lost a plan, fall back to embedded.
  for (const p of ['free', 'pro', 'business']) {
    if (!plans[p]) {
      addWarning(section, SOURCE_PATHS.plans, undefined, `plan \`${p}\` missing from plans.toml; using embedded values for it`);
      plans[p] = EMBEDDED_PLANS[p];
    }
  }
  const assertions = [];
  const tableLineSet = new Map(); // file -> Set(line numbers)

  for (const file of markdownFiles) {
    const rawText = readText(file);
    const fm = parseFrontmatter(rawText);
    const bodyStart = fm.error ? 1 : fm.bodyStartLine;
    const masked = maskFences(rawText);
    const lines = masked.split('\n');
    const tableLines = new Set();
    const tables = parseMarkdownTables(lines);

    for (const table of tables) {
      for (let ln = table.headerLine; ln <= (table.rows.at(-1)?.line ?? table.headerLine); ln++) tableLines.add(ln);
      const header = table.header;
      const planCols = [];
      header.forEach((cell, idx) => {
        const p = detectPlanCell(cell);
        if (p) planCols.push({ idx, plan: p });
      });
      const rowOrientation = planCols.length === 0;
      if (planCols.length > 0) {
        for (const row of table.rows) {
          const labelParts = row.cells.filter((_, idx) => !planCols.some((pc) => pc.idx === idx));
          const label = labelParts.join(' / ');
          if (/(?:\/api\/|(?:GET|POST|PUT|PATCH|DELETE)\s+\/|endpoints?|端点|接口|scope\s+gate)/i.test(label)) continue;
          const def = matchPropByLabel(label);
          if (!def) continue;
          for (const { idx, plan } of planCols) {
            const res = cellOutcome(def, plans, plan, row.cells[idx] ?? '', file, row.line, label);
            if (res.skip) continue;
            bump(section, 'planAssertions');
            assertions.push(res);
          }
        }
      } else {
        // Row-oriented: plan names are in the first (or first two if index column) cells.
        for (const row of table.rows) {
          let planIdx = -1;
          let plan = null;
          for (let c = 0; c < Math.min(2, row.cells.length); c++) {
            const p = detectPlanCell(row.cells[c]);
            if (p) {
              planIdx = c;
              plan = p;
              break;
            }
          }
          if (!plan) continue;
          for (let c = 0; c < header.length; c++) {
            if (c === planIdx) continue;
            const headerLabel = header[c];
            if (!headerLabel) continue;
            if (/^(?:#|no\.?|plan|tier|项|能力|限制|项目)$/i.test(normLabel(headerLabel))) continue;
            if (/(?:\/api\/|(?:GET|POST|PUT|PATCH|DELETE)\s+\/|endpoints?|端点|接口)/i.test(headerLabel)) continue;
            const def = matchPropByLabel(headerLabel);
            if (!def) continue;
            const res = cellOutcome(def, plans, plan, row.cells[c] ?? '', file, row.line, headerLabel);
            if (res.skip) continue;
            bump(section, 'planAssertions');
            assertions.push(res);
          }
        }
      }
    }
    tableLineSet.set(file, tableLines);

    // Prose plan facts (per-plan name followed closely by a number, or "N on Pro").
    for (let li = 0; li < lines.length; li++) {
      const lineNo = li + 1;
      if (lineNo < bodyStart) continue;
      if (tableLines.has(lineNo)) continue;
      const rawLine = lines[li];
      if (!rawLine || !/(free|pro|business|免费|专业|商业|团队)/i.test(rawLine)) continue;
      const plain = stripMdFormatting(rawLine);
      if (!plain.trim()) continue;
      const prevPlain = li > 0 ? stripMdFormatting(lines[li - 1]) : '';

      const toVal = (numText, suffix) => {
        let v = Number(String(numText).replace(/,/g, ''));
        if (!Number.isFinite(v)) return null;
        if (suffix) {
          if (/万/.test(suffix)) v *= 10000;
          else if (/[kK]/.test(suffix)) v *= 1000;
        }
        return v;
      };

      const evaluate = ({ plan, value, matchStart, numEnd, before, after, gap }) => {
        // Status codes / SMTP codes are not plan limits.
        if (value >= 400 && value <= 599) return;
        // Lines that explicitly quote or debunk stale/incorrect claims are documentation
        // about wrong values, not assertions of them.
        if (
          /(?:\bstale\b|outdated|old\s+docs?|formerly|used\s+to|no\s+longer|obsolete|incorrect|wrong\s+(?:assumption|claim|value)|\bno\s*[—–-]\s|returns?\s+`?null|not\s+in\s+plans\.toml|plans\.toml\s+sets|state\s+[A-Za-z ]{0,30}limit\s*=\s*\d+|doc[- ]vs[- ]code|过时|旧文档|旧版|已废弃|不再|错误说法)/i.test(plain)
        ) {
          return;
        }
        // Worker/config/concurrency tuning prose is not the plan entitlements catalogue.
        if (/(?:\bin-flight\b|\binflight\b|concurrency|pacing|token\s+bucket|saturated|requeue|per-workspace[^.\n]{0,20}gate)/i.test(plain)) return;
        const local = localCategory(after, before, plain);
        if (local.skip) return;
        let def = null;
        if (local.prop) {
          def = PROP_DEFS.find((d) => d.id === local.prop) || null;
        }
        if (!def) {
          let cats = contextCategories(plain);
          if (cats.length === 0) {
            const prevCats = contextCategories(prevPlain);
            if (
              prevCats.length === 1 &&
              /(?:\b(?:quota|limit|retention|batch|rpm|channel|template|member)\b|配额|额度|上限|限流|保留|模板|通道|成员)/i.test(prevPlain)
            ) {
              cats = prevCats;
            }
          }
          if (cats.length === 1) {
            def = PROP_DEFS.find((d) => d.id === cats[0]) || null;
          } else {
            // Ambiguous (or empty) context: do not guess; manual audit covers these.
            return;
          }
        }
        if (!def) return;
        const expected = def.expected(plans, plan);
        const matched = expected !== null && expected === value;
        if (!matched) {
          // HTTP/SMTP/status-like numbers (2xx-5xx) in error/status prose are not limits.
          if (value >= 200 && value <= 599 && /(?:\bHTTP\b|\bstatus\b|\bSMTP\b|\berror\b|\bcode\b|\bOK\b|plan_email_not_supported|rate_limit|response)/i.test(plain)) return;
          // "250" without other clues is still an SMTP code in this product.
          if (value === 250 && /\bOK\b|\bsmtp\b/i.test(plain)) return;
          // Values far above any quota are likely stray numbers (ids, byte counts, etc.).
          if (value > 10000000) return;
        }
        bump(section, 'planAssertions');
        const locText = plain.slice(Math.max(0, matchStart - 12), Math.min(plain.length, numEnd + 12)).trim();
        if (matched) {
          assertions.push({ matched: true, expected, value, def, plan, file, line: lineNo, cell: locText });
        } else {
          const expText = expected === null ? 'unlimited' : String(expected);
          addError(
            section,
            file,
            lineNo,
            `plan fact mismatch for ${def.label} (${plan}): expected ${expText}, found ${value} (context: "${plain.slice(Math.max(0, matchStart - 28), Math.min(plain.length, numEnd + 30)).trim()}")`,
          );
          assertions.push({ matched: false, expected, value, def, plan, file, line: lineNo, cell: locText });
        }
      };

      for (const nameDef of INLINE_PLAN_NAMES) {
        nameDef.re.lastIndex = 0;
        let m;
        while ((m = nameDef.re.exec(plain))) {
          const plan = nameDef.key;
          const matchStart = m.index + (m[0].length - m[1].length);
          const matchEnd = m.index + m[0].length;
          if (plain[matchEnd] === '+') continue;

          // Backward pattern: "3 on Pro", "100 on Business", "10 for Free".
          const pre = plain.slice(Math.max(0, matchStart - 28), matchStart);
          const bm = /(\d[\d,]*(?:\.\d+)?)(?:\s*(万|[kK](?![a-zA-Z])))?\s*(?:on|for|in)\s*$/i.exec(pre);
          if (bm && !/[A-Za-z0-9]/.test(plain[matchStart - 1] || '')) {
            const bval = toVal(bm[1], bm[2]);
            if (bval !== null) {
              const numStartB = matchStart - bm[0].length + bm[0].indexOf(bm[1]);
              const beforeB = plain.slice(Math.max(0, numStartB - 35), numStartB);
              const afterB = plain.slice(matchEnd, matchEnd + 30);
              evaluate({ plan, value: bval, matchStart: numStartB, numEnd: matchStart - bm[0].length + bm[0].length, before: beforeB, after: afterB, gap: '' });
            }
          }

          // Forward pattern: "Pro 100", "Pro: 100,000", "Business (200)".
          const tail = plain.slice(matchEnd, matchEnd + 48);
          const numM = /^([^\d\n]{0,35}?)(\d[\d,]*(?:\.\d+)?)(?:\s*(万|[kK](?![a-zA-Z])))?/.exec(tail);
          if (!numM) continue;
          const gap = numM[1];
          const numText = numM[2];
          const numStart = matchEnd + gap.length;
          const numEnd = numStart + numText.length;
          // Do not steal a number that belongs to a later plan name or another clause.
          if (ANY_PLAN_RE.test(gap)) continue;
          if (/(?:[。；;]|\.\s)/.test(gap)) continue;
          if (/(?:respectively|分别为|依次|分别是)/i.test(gap)) continue;
          const after = plain.slice(numEnd, numEnd + 45);
          if (after.startsWith('+')) continue;
          if (/^\s*(?:on|for|in)\s+(?:Free|Pro|Business|免费|专业|商业|团队)/i.test(after)) continue;
          if (/(?:allow|允许|支持|提供|offer)/i.test(gap) && /^\s*(?:[,/、]|\s+and\s+)\s*\d/.test(after)) continue;
          const value = toVal(numText, numM[3]);
          if (value === null) continue;
          const before = plain.slice(Math.max(0, matchStart - 35), matchStart);
          evaluate({ plan, value, matchStart, numStart, numEnd, before, after, gap });
        }
      }
    }
  }

  // Cross-skill (and cross-file) contradictions: same prop + plan, different observed values.
  const grouped = new Map();
  for (const a of assertions) {
    const key = `${a.def.id}:${a.plan}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(a);
  }
  for (const [key, list] of grouped) {
    const seen = new Map(); // value -> locs
    for (const a of list) {
      const v = a.matched ? String(a.expected) : String(a.observed ?? a.value);
      if (!seen.has(v)) seen.set(v, []);
      seen.get(v).push({ file: a.file, line: a.line });
    }
    if (seen.size > 1) {
      const [defId, plan] = key.split(':');
      const def = PROP_DEFS.find((d) => d.id === defId);
      const parts = [...seen.entries()].map(([v, locs]) => `${v} @ ${fmtLocs(locs)}`);
      addError(section, undefined, undefined, `cross-skill contradiction for ${def?.label ?? defId} (${plan}): ${parts.join(' vs ')}`);
    }
  }

  // "Scale" is not in plans.toml; flag any mention so it is not presented as a current plan.
  for (const file of markdownFiles) {
    const lines = maskFences(readText(file)).split('\n');
    lines.forEach((line, idx) => {
      if (/\bScale\b/.test(line)) {
        if (/(?:not\s+in\s+plans\.toml|not\s+a\s+(?:current\s+)?plan|does\s+not\s+exist|no\s+[`']?scale|only\s+[`']?free|only\s+Free\/Pro\/Business|plans\.toml\s+contains\s+only|appears?\s+in\s+(?:some\s+tool|MCP)|stale|not\s+defined|不在\s*plans\.toml|不存在|并非|不是.*计划)/i.test(line)) return;
        addWarning(section, file, idx + 1, 'mentions "Scale"; plans.toml currently defines only free/pro/business — ensure it is not presented as an existing plan');
      }
    });
  }

  return { plans, limits };
}

// ---------------------------------------------------------------------------
// 4b. Non-plan numeric facts (targeted, high-precision checks)
// ---------------------------------------------------------------------------

function forEachPlainLine(markdownFiles, cb, opts = {}) {
  for (const file of markdownFiles) {
    const raw = readText(file);
    const fm = parseFrontmatter(raw);
    const bodyStart = fm.error ? 1 : fm.bodyStartLine;
    const lines = maskFences(raw).split('\n');
    lines.forEach((line, idx) => {
      const lineNo = idx + 1;
      if (lineNo < bodyStart) return;
      const plain = stripMdFormatting(line);
      if (!plain.trim()) return;
      cb({ file, line: plain, rawLine: line, lineNo });
    });
  }
}

function checkNumericFacts(markdownFiles) {
  const section = 'plans';

  function flagWrong(label, file, lineNo, expected, found, context) {
    addError(
      section,
      file,
      lineNo,
      `limit mismatch for ${label}: expected ${expected}, found ${found}` + (context ? ` (context: "${context.trim().slice(0, 140)}")` : ''),
    );
  }
  function noteCheck() {
    bump(section, 'limitChecks');
  }
  function ctx(line, idx, len = 70) {
    return line.slice(Math.max(0, idx - len), Math.min(line.length, idx + len));
  }

  forEachPlainLine(markdownFiles, ({ file, line, lineNo }) => {
    // --- cc recipients (<= 10 unique) ---
    {
      const reList = [
        /\bcc\b[^。\n]{0,30}?(?:≤|<=|最多|至多|不超过|上限(?:为)?|max(?:imum)?(?:\s+(?:of|is))?|up to|at most|limit(?:ed)?\s+(?:to|of)?)\s*(?:为|是)?\s*(\d+)/gi,
        /(\d+)\s*(?:个|位|名)?\s*[`*]?\s*(?:unique\s+)?(?:cc|CC|抄送)/g,
      ];
      for (const re of reList) {
        let m;
        while ((m = re.exec(line))) {
          const n = Number(m[1]);
          const before = line.slice(Math.max(0, m.index - 16), m.index);
          if (/to\s*\+\s*$/i.test(before)) continue; // handled by total-recipients check
          if (n === 11 && /to\s*\+/i.test(before)) continue;
          const after = line.slice(m.index + m[0].length, m.index + m[0].length + 18);
          // "cc (≤ 11 total)" describes the total, not the cc cap.
          if (/^\s*(?:total|in\s+total|总计|合计|combined|recipients?)/i.test(after)) continue;
          noteCheck();
          if (n !== 10) flagWrong('cc recipients per email', file, lineNo, '10', n, ctx(line, m.index));
        }
      }
      // Total recipients `to + cc <= 11`.
      const totalPatterns = [
        /(?:to\s*\+\s*cc|收件人\s*\+?\s*抄送)[^。\n]{0,25}?(?:≤|<=|最多|至多|at most|up to|max(?:imum)?)?\s*(?:为|是)?\s*(\d+)/gi,
        /(\d+)\s*(?:unique\s+)?(?:recipients?|收件人)\s*(?:total|总计|合计|in\s+total|per\s+message)/gi,
      ];
      for (const totalRe of totalPatterns) {
        let tm;
        while ((tm = totalRe.exec(line))) {
          const n = Number(tm[1]);
          noteCheck();
          if (n !== 11) flagWrong('total recipients to + cc per email', file, lineNo, '11', n, ctx(line, tm.index));
        }
      }
    }

    // --- attachment count (<= 10) and total size (<= 18 MiB) ---
    {
      const countPatterns = [
        /(?:附件槽位?|附件|attachments?|attachment\s+slots?)[^。\n]{0,30}?(?:≤|<=|最多|至多|不超过|上限(?:为)?|max(?:imum)?(?:\s+(?:of|is))?|up to|at most|limit(?:ed)?\s+(?:to|of)?)\s*(?:为|是)?\s*(\d+)\s*(?:份|个|slots?|attachments?)?/gi,
        /(?:≤|<=|最多|至多|不超过|上限|max(?:imum)?|up to|at most|limit)[^。\n]{0,15}?(\d+)\s*(?:份|个)?\s*(?:PDF\s*)?(?:附件|attachments?)/gi,
        /(?:附件|attachments?|attachment\s+slots?)[^。\n]{0,22}?0\s*\.\.=\s*(\d+)/gi,
        /0\s*\.\.=\s*(\d+)\s*(?:份|个)?\s*(?:PDF\s*)?(?:附件|attachments?)/gi,
      ];
      for (const re of countPatterns) {
        let m;
        while ((m = re.exec(line))) {
          const n = Number(m[1]);
          const afterNum = line.slice(m.index + m[0].indexOf(m[1]) + m[1].length, m.index + m[0].indexOf(m[1]) + m[1].length + 12);
          if (/^\s*(?:mib|mb|gib|gb|kib|kb|bytes?|字节|页|pages?)/i.test(afterNum)) continue;
          // `0..=9` next to `slotIndex` is the zero-based slot index range, not the slot count.
          if (/slotIndex|slot\s+index|0-based|索引/i.test(line.slice(Math.max(0, m.index - 35), m.index + m[0].length + 35))) continue;
          noteCheck();
          if (n !== 10) flagWrong('attachment slots per email', file, lineNo, '10', n, ctx(line, m.index));
        }
      }
      const sizePatterns = [
        /(?:动态\s*)?(?:PDF\s*)?(?:附件|attachments?)[^。\n]{0,32}?(\d+(?:\.\d+)?)\s*(?:MiB|MB)/gi,
        /(\d+(?:\.\d+)?)\s*(?:MiB|MB)[^。\n]{0,28}?(?:附件|attachments?)/gi,
      ];
      for (const re of sizePatterns) {
        let m;
        while ((m = re.exec(line))) {
          const n = Number(m[1]);
          noteCheck();
          if (n !== 18) flagWrong('rendered attachment total size', file, lineNo, '18 MiB', `${n} MiB`, ctx(line, m.index));
        }
      }
    }

    // --- scene JSON / draft payload <= 2 MiB ---
    {
      const re = /(?:scene(?:Json|\s*JSON)?|scene_json|场景(?:\s*JSON)?|layout\s*\+\s*variables(?:\s*\+\s*computed)?|draft\s+(?:payload|scene|JSON)|template\s+draft|PDF\s+draft)[^。\n]{0,25}?(\d+(?:\.\d+)?)\s*(?:MiB|MB)/gi;
      let m;
      while ((m = re.exec(line))) {
        const n = Number(m[1]);
        noteCheck();
        if (n !== 2) flagWrong('PDF scene/draft payload size', file, lineNo, '2 MiB', `${n} MiB`, ctx(line, m.index));
      }
    }

    // --- sampleData / bodyContent / WebP image cap <= 512 KiB ---
    {
      const caps = [
        { label: 'sampleData size', re: /(?:sampleData|sample\s+data|示例数据|样例数据)[^。\n]{0,25}?(\d+)\s*(?:KiB|KB)/gi },
        { label: 'email bodyContent size', re: /(?:bodyContent|body\s+content|邮件正文|正文)[^。\n]{0,25}?(\d+)\s*(?:KiB|KB)/gi },
        { label: 'temporary WebP / image string size', re: /(?:WebP|临时图片|image\s+string|图片字符串)[^。\n]{0,25}?(\d+)\s*(?:KiB|KB)/gi },
      ];
      for (const { label, re } of caps) {
        let m;
        while ((m = re.exec(line))) {
          const n = Number(m[1]);
          noteCheck();
          if (n !== 512) flagWrong(label, file, lineNo, '512 KiB', `${n} KiB`, ctx(line, m.index));
        }
      }
    }

    // --- page limits: sync 50, async/batch per-record 100, preview/public 30 ---
    // Evaluate per clause so a line (or bullet) that mentions several limits cannot mask a
    // swapped value via the union of expected numbers.
    for (const clause of line.split(/[.;；。]\s+/)) {
      if (!/(?:页|pages?)/i.test(clause)) continue;
      const sync = /(?:同步|synchronous|sync\b|单条同步|single[- ]?render)/i.test(clause);
      const asyncMode = /(?:异步|async|batch|批量)/i.test(clause);
      const preview = /(?:预览|preview|svg)/i.test(clause);
      const publicPlane = /(?:公开|public|匿名|anonymous)/i.test(clause);
      const expected = new Set();
      if (preview || publicPlane) expected.add(30);
      if (sync) expected.add(50);
      if (asyncMode) expected.add(100);
      if (expected.size > 0) {
        const re = /(\d+)\s*(?:页|pages?\b)/gi;
        const nums = [];
        let m;
        while ((m = re.exec(clause))) {
          const n = Number(m[1]);
          const before = clause.slice(Math.max(0, m.index - 30), m.index);
          const after = clause.slice(m.index + m[0].length, m.index + m[0].length + 20);
          const nearLimit = /(?:≤|<=|最多|至多|上限|硬上限|max(?:imum)?|limit|up to|不超过|truncates?\s+at)\s*$/i.test(before) || /^\s*(?:pages?\s*)?(?:max|limit)/i.test(after);
          if (/^\s*(?:≤|<=|max|limit|上限)\s*$/i.test(before)) nearLimit = true;
          if (n < 20 && !nearLimit) continue;
          if (/(?:not|never|而不是|而非|不是|instead of|vs\.?)\s*$/i.test(before)) continue;
          nums.push({ n, index: m.index });
        }
        if (nums.length > 0) {
          for (const { n, index } of nums) {
            noteCheck();
            if (!expected.has(n)) {
              const exp = [...expected].sort((a, b) => a - b).join(' / ');
              flagWrong('page limit', file, lineNo, exp, n, ctx(clause, index));
              break;
            }
          }
        }
      }
    }

    // --- version list <= 25 ---
    {
      const pats = [
        /(?:版本|\bversions?\b)(?:列表|清单)?[^。\n]{0,22}?(?:≤|<=|最多|至多|上限|硬上限|max(?:imum)?|limit|hard\s*cap|最近|最多返回|at most|up to)[^。\n]{0,14}?(\d+)/gi,
        /(?:≤|<=|最多|至多|上限|硬上限|max(?:imum)?|limit|hard\s*cap|最近|at most|up to|latest)[^。\n]{0,14}?(\d+)\s*(?:个|条|entries|items|\bversions?\b)?\s*(?:个|条)?\s*(?:版本|\bversions?\b)/gi,
      ];
      for (const re of pats) {
        let m;
        while ((m = re.exec(line))) {
          const n = Number(m[1]);
          if (n > 100) continue; // page numbers etc.
          const snip = line.slice(Math.max(0, m.index - 24), m.index + m[0].length + 8);
          if (/[+=\-]\s*\d+\s*$/.test(m[0]) || /latest\s*[+=\-]/.test(snip)) continue; // "latest + 1", not a cap
          noteCheck();
          if (n !== 25) flagWrong('version list cap', file, lineNo, '25', n, ctx(line, m.index));
        }
      }
    }

    // --- template logs <= 100 ---
    {
      const pats = [
        /(?:日志|\blogs?\b)[^。\n]{0,25}?(?:≤|<=|最多|至多|上限|硬上限|max(?:imum)?|limit|hard\s*cap|最近|最多返回|at most|up to)[^。\n]{0,12}?(\d+)/gi,
        /(?:≤|<=|最多|至多|上限|硬上限|max(?:imum)?|limit|hard\s*cap|最近|at most|up to)[^。\n]{0,12}?(\d+)\s*(?:条|rows?|entries|items)?\s*(?:日志|\blogs?\b)/gi,
      ];
      for (const re of pats) {
        let m;
        while ((m = re.exec(line))) {
          const n = Number(m[1]);
          if (n > 1000) continue;
          const snip = line.slice(Math.max(0, m.index - 30), m.index + m[0].length + 16);
          // Query defaults (`?limit=20`) and documented defaults are not the hard cap.
          if (/limit\s*=|default\s+|defaults?\s+to/i.test(snip)) continue;
          noteCheck();
          if (n !== 100) flagWrong('template log cap', file, lineNo, '100', n, ctx(line, m.index));
        }
      }
    }

    // --- preview rate limit 30/hour/workspace ---
    {
      const pats = [
        /(?:preview|预览)[^。\n]{0,32}?(\d+)\s*(?:runs?|次|previews?)?\s*(?:\/|每|per)\s*(?:hour|小时|h\b)/gi,
        /(\d+)\s*(?:runs?|次)?\s*(?:\/|每|per)\s*(?:hour|小时|h\b)[^。\n]{0,25}?(?:preview|预览)/gi,
        /(\d+)\s*(?:previews?|预览(?:次)?)\s*(?:\/|每|per)\s*(?:hour|小时|h\b)/gi,
      ];
      for (const re of pats) {
        let m;
        while ((m = re.exec(line))) {
          const n = Number(m[1]);
          noteCheck();
          if (n !== 30) flagWrong('template preview rate limit', file, lineNo, '30/hour/workspace', `${n}/hour`, ctx(line, m.index));
        }
      }
    }

    // --- batch token: 200 WebP images, 60 token requests/min ---
    {
      const pats = [
        /(?:WebP|临时图片)[^。\n]{0,40}?(\d+)\s*(?:张|个|files?|images?)/gi,
        /(\d+)\s*(?:张|个)?\s*(?:WebP|临时图片)/gi,
      ];
      for (const re of pats) {
        let m;
        while ((m = re.exec(line))) {
          const n = Number(m[1]);
          if (n === 200) {
            noteCheck();
            continue;
          }
          if (!/(?:batch|token|上传槽|per|每|张|images?|files?)/i.test(ctx(line, m.index))) continue;
          noteCheck();
          if (n !== 200 && n > 1 && n <= 1000) flagWrong('temporary WebP files per batch', file, lineNo, '200', n, ctx(line, m.index));
        }
      }
      const rateRe = /(?:token|凭证|上传槽)[^。\n]{0,45}?(\d+)\s*(?:次|requests?)?\s*(?:\/|每|per)\s*(?:分钟|min(?:ute)?)/gi;
      let m;
      while ((m = rateRe.exec(line))) {
        const n = Number(m[1]);
        noteCheck();
        if (n !== 60) flagWrong('render batch-token request rate', file, lineNo, '60/min/workspace', `${n}/min`, ctx(line, m.index));
      }
    }
  });
}

// ---------------------------------------------------------------------------
// 4c. Cross-cutting fact assertions (lead-confirmed behaviours)
//    - maxLength / itemMaxLength 1..=1024 + runtime 1024 UTF-8 bytes (not 20,000)
//    - effective JSON body limit ~2 MiB (Axum default) vs documented 32 MiB / MCP 36 MiB
//    - 202 shapes: render/batch -> statusUrl; deliver -> pollUrl (+estimatedAttachments)
//    - deliverySummary has 6 counters; delivery worker filters managed_domain
// ---------------------------------------------------------------------------

const STALE_OR_DOC_NOTE_RE =
  /(?:\bstale\b|outdated|old(?:er)?\s+docs?|architecture|docs?\s+(?:show|say|state|list|describe)|doc[- ]vs[- ]code|formerly|used\s+to|no\s+longer|incorrect|wrong\s+(?:assumption|claim|value)|current\s+(?:truth|implementation|API)|actual\s+(?:single|implementation|fields)|not\s+in\s+plans\.toml|过时|旧文档|旧版|已废弃|不再|错误说法)/i;

function checkCrossFacts(markdownFiles) {
  const section = 'facts';
  const seen = {
    maxLength1024: 0,
    body2MiB: 0,
    pollUrl: 0,
    estimatedAttachments: 0,
    statusUrlRender: 0,
    deliverySummarySix: 0,
    managedDomainFilter: 0,
  };
  const effective2MiBRe =
    /(?:2\s*MiB|2,097,152|2_097_152)[^.\n]{0,90}?(?:Axum|DefaultBodyLimit|DEFAULT_LIMIT|effective)|(?:Axum|DefaultBodyLimit|DEFAULT_LIMIT|effective)[^.\n]{0,90}?(?:2\s*MiB|2,097,152|2_097_152)/i;

  for (const file of markdownFiles) {
    const raw = readText(file);
    const fm = parseFrontmatter(raw);
    const bodyStart = fm.error ? 1 : fm.bodyStartLine;
    const lines = maskFences(raw).split('\n');
    lines.forEach((line, idx) => {
      const lineNo = idx + 1;
      if (lineNo < bodyStart) return;
      const plain = stripMdFormatting(line);
      if (!plain.trim()) return;
      const stale = STALE_OR_DOC_NOTE_RE.test(plain);

      // ---- maxLength / runtime string cap = 1024 (not 20,000) ----
      if (!stale) {
        const capPatterns = [
          /(?:item)?maxLength[^.\n]{0,45}?(?:≤|<=|1\.\.=|1\.\.|up to|at most|cap(?:ped)? at|max(?:imum)?(?:\s+of)?|is)\s*\*{0,2}(\d[\d,]*)/gi,
          /(?:runtime|strings?|hard)[^.\n]{0,45}?cap(?:ped)?(?:\s+at)?[^.\n]{0,20}?(\d[\d,]*)\s*(?:UTF-8\s+)?bytes?/gi,
          /(?:runtime)[^.\n]{0,30}?rejects?\s+strings?\s*>\s*\*{0,2}(\d[\d,]*)/gi,
        ];
        for (const re of capPatterns) {
          let m;
          while ((m = re.exec(line))) {
            const n = Number(m[1].replace(/,/g, ''));
            bump(section, 'capChecks');
            if (n === 1024) {
              seen.maxLength1024++;
            } else if (n === 20000 || n === 2000) {
              addError(section, file, lineNo, `stale maxLength/runtime cap: found ${n}, expected 1024 (chars) / 1024 UTF-8 bytes; see schema/mod.rs:36, compile.rs:165-173,296-306, runtime.rs:224-231`);
            } else if (n >= 1000 && n !== 1024) {
              addError(section, file, lineNo, `maxLength/runtime string cap mismatch: found ${n}, expected 1024 (chars) / 1024 UTF-8 bytes`);
            }
          }
        }
        if (/(?:item)?maxLength[^.\n]{0,35}?(?:20,?000)/i.test(plain) || /(?:20,?000)[^.\n]{0,30}?(?:maxLength|characters?|chars?)/i.test(plain)) {
          addError(section, file, lineNo, 'stale 20,000 maxLength/runtime string cap claim; current truth is 1024 chars and 1024 UTF-8 bytes');
        }
      }

      // ---- effective JSON body limit ~2 MiB ----
      if (effective2MiBRe.test(plain)) seen.body2MiB++;
      if (!stale) {
        if (/no\s+explicit\s+axum[^.\n]{0,30}?body\s+limit/i.test(plain) && !/(?:2\s*MiB|2,097,152|2_097_152|DEFAULT_LIMIT|default\s+2)/i.test(plain)) {
          addError(section, file, lineNo, 'claims "no explicit Axum body limit" without stating the Axum default (~2 MiB effective JSON body limit; DEFAULT_LIMIT = 2,097,152)');
        }
        if (
          /(?:batch|request|JSON|payload)[^.\n]{0,35}?(?:body|payload)[^.\n]{0,25}?(?:≤|<=|at most|up to|cap(?:ped)? at)?\s*\*{0,2}32\s*MiB|32\s*MiB[^.\n]{0,25}?(?:batch|request|body|payload)/i.test(plain) &&
          !/(?:2\s*MiB|2,097,152|2_097_152|effective|Axum|not reachable|DefaultBodyLimit)/i.test(plain)
        ) {
          addWarning(section, file, lineNo, 'states the documented 32 MiB batch/body cap without the effective ~2 MiB Axum JSON limit caveat; clarify (documented/worker cap vs practical limit)');
        }
      }

      // ---- 202 shapes / deliverySummary / managed_domain ----
      if (/\bpollUrl\b/.test(plain)) seen.pollUrl++;
      if (/\bestimatedAttachments\b/.test(plain)) seen.estimatedAttachments++;
      if (/\bstatusUrl\b/.test(plain) && /(?:render_pdf_batch|\/render\/batch|batch_render|render batch)/i.test(plain)) seen.statusUrlRender++;
      if (/\bdeliverySummary\b/.test(plain) && /\bqueued\b/.test(plain) && /\bsending\b/.test(plain) && /\bdelivered\b/.test(plain) && /\bbounced\b/.test(plain) && /\bcomplained\b/.test(plain) && /\bfailed\b/.test(plain)) {
        seen.deliverySummarySix++;
      }
      if (/managed_domain/i.test(plain) && /(?:filter|exclud|not supported|only\s+BYO|BYO\s+channels|过滤|排除|不支持)/i.test(plain)) seen.managedDomainFilter++;

      if (
        /\bdeliverySummary\b[^.\n]{0,45}?(?:summary|shape|fields?|counters?|\{)|\bdeliverySummary\*{0,2}\s*\|/i.test(plain) &&
        /\bdelivered\b/.test(plain) &&
        /\bbounced\b/.test(plain) &&
        /\bcomplained\b/.test(plain) &&
        !/(?:\bqueued\b|\bsending\b|\bfailed\b)/.test(plain)
      ) {
        addWarning(section, file, lineNo, 'deliverySummary described with only delivered/bounced/complained; the current API DTO has 6 counters {queued, sending, delivered, bounced, complained, failed}');
      }

      // `statusUrl` must not be attached to delivery endpoints (render/batch uses statusUrl; deliver uses pollUrl).
      if (/\bstatusUrl\b/.test(plain) && !stale) {
        let pos = plain.indexOf('statusUrl');
        while (pos !== -1) {
          const win = plain.slice(Math.max(0, pos - 75), Math.min(plain.length, pos + 75));
          const negated = /(?:no\s+`?total`?\/`?statusUrl|no\s+statusUrl|not\s+statusUrl|without\s+statusUrl|statusUrl\s+for\s+delivery)/i.test(win);
          if (
            !negated &&
            !/(?:\bpollUrl\b|render_pdf_batch|\/render\/batch|batch_render)/i.test(win) &&
            /(?:deliver|email)/i.test(win)
          ) {
            addError(section, file, lineNo, 'appears to claim delivery returns `statusUrl`; current API returns `pollUrl` for deliver/deliver-batch (only render/batch returns `statusUrl`)');
          }
          pos = plain.indexOf('statusUrl', pos + 1);
        }
      }
    });
  }

  if (seen.maxLength1024 === 0) addError(section, undefined, undefined, 'no 1024 maxLength/runtime string-cap assertion found in skills/ (expected 1..=1024 chars and 1024 UTF-8 bytes hard cap)');
  if (seen.body2MiB === 0) addError(section, undefined, undefined, 'no effective ~2 MiB JSON body-limit note found in skills/ (Axum default 2,097,152 bytes; documented batch 32 MiB / MCP 36 MiB are not the effective /api/v1 JSON limit)');
  if (seen.pollUrl === 0) addError(section, undefined, undefined, 'no documentation of delivery `pollUrl` found in skills/');
  if (seen.estimatedAttachments === 0) addWarning(section, undefined, undefined, 'no documentation of single-delivery `estimatedAttachments` found in skills/');
  if (seen.statusUrlRender === 0) addError(section, undefined, undefined, 'no documentation of render/batch `statusUrl` found in skills/');
  if (seen.deliverySummarySix === 0) addError(section, undefined, undefined, 'no documentation of the 6-counter deliverySummary shape {queued,sending,delivered,bounced,complained,failed} found in skills/');
  if (seen.managedDomainFilter === 0) addWarning(section, undefined, undefined, 'no note that the delivery worker filters out managed_domain channels found in skills/');

  // ---- Controlled Shopify Liquid presence & legacy Mustache/Bind DSL rejection ----
  const liquidSeen = {
    ifTag: 0,
    forTag: 0,
    loopSteps: 0,
    filterCount33: 0,
    liquidTruthy: 0,
  };
  const legacyPatterns = [
    { re: /\{\{#/, label: 'legacy Mustache block open `{{#`' },
    { re: /\{\{\//, label: 'legacy Mustache block close `{{/`' },
    { re: /\{\{else\}\}/, label: 'legacy Mustache `{{else}}`' },
    { re: /\{\{!/, label: 'legacy Mustache negation `{{!`' },
    { re: /\|\s*(?:upper|lower|trim)\b/, label: 'legacy filter name `upper`/`lower`/`trim` (use `upcase`/`downcase`/`strip`)' },
    { re: /\bBind DSL\b/i, label: 'legacy `Bind DSL` terminology (use controlled Shopify Liquid bindings)' },
    { re: /\bbind-dsl\.md\b/i, label: 'deleted reference `bind-dsl.md` (use `liquid-bindings.md`)' },
    { re: /\bMAX_IF_DEPTH\b/, label: 'legacy constant `MAX_IF_DEPTH` (use `MAX_BLOCK_DEPTH`)' },
    { re: /pdfpost-pdf\/src\/bind\.rs\b/, label: 'deleted module path `pdfpost-pdf/src/bind.rs` (use `pdfpost-pdf/src/bind/`)' },
    { re: /\bBind DSL has no loops\b/i, label: 'stale `no loops` claim (Tier 2 supports bounded `{% for %}`)' },
  ];
  const allSkillFiles = walkFiles(SKILLS_DIR, (f) => /\.(?:md|json)$/i.test(f));
  for (const file of allSkillFiles) {
    const raw = readText(file);
    const lines = raw.split('\n');
    const isPdfDoc = /\/pdfpost-pdf-templates\//.test(file) && !/\/expressions\.md$/.test(file);
    lines.forEach((line, idx) => {
      const lineNo = idx + 1;
      for (const { re, label } of legacyPatterns) {
        if (re.test(line)) {
          bump(section, 'legacyRejects');
          addError(section, file, lineNo, `found ${label}`);
        }
      }
      if (isPdfDoc && /\bno loops\b/i.test(line)) {
        bump(section, 'legacyRejects');
        addError(section, file, lineNo, 'stale `no loops` claim in pdfpost-pdf-templates (Tier 2 supports bounded `{% for %}`)');
      }
      if (file.endsWith('.md')) {
        if (/\{%\s*if\b/.test(line)) liquidSeen.ifTag++;
        if (/\{%\s*for\b/.test(line)) liquidSeen.forTag++;
        if (/MAX_LOOP_STEPS[^.\n]{0,20}500/.test(line)) liquidSeen.loopSteps++;
        if (/\b33\b[^.\n]{0,30}filters?/i.test(line)) liquidSeen.filterCount33++;
        if (/liquid_truthy|Liquid truthiness/i.test(line)) liquidSeen.liquidTruthy++;
      }
    });
  }
  bump(section, 'liquidChecks', Object.values(liquidSeen).filter((v) => v > 0).length);
  if (liquidSeen.ifTag === 0) addError(section, undefined, undefined, 'no controlled Liquid `{% if` documentation found in skills/');
  if (liquidSeen.forTag === 0) addError(section, undefined, undefined, 'no controlled Liquid `{% for` documentation found in skills/');
  if (liquidSeen.loopSteps === 0) addError(section, undefined, undefined, 'no `MAX_LOOP_STEPS = 500` assertion found in skills/');
  if (liquidSeen.filterCount33 === 0) addError(section, undefined, undefined, 'no `33 built-in filters` assertion found in skills/');
  if (liquidSeen.liquidTruthy === 0) addError(section, undefined, undefined, 'no Liquid truthiness (`liquid_truthy`) documentation found in skills/');
}

// ---------------------------------------------------------------------------
// 5. MCP tools
// ---------------------------------------------------------------------------

function loadMcpTools() {
  const section = 'tools';
  let source = 'embedded';
  let tools = CANONICAL_TOOLS;
  let found = false;
  if (isFile(SOURCE_PATHS.mcpToolsTest)) {
    const text = readText(SOURCE_PATHS.mcpToolsTest);
    const m = /EXPECTED_TOOLS\s*=\s*\[([\s\S]*?)\]/.exec(text);
    if (m) {
      const names = [...m[1].matchAll(/'([a-z0-9_]+)'/g)].map((x) => x[1]);
      if (names.length > 0) {
        tools = names;
        source = rel(SOURCE_PATHS.mcpToolsTest);
        found = true;
      }
    }
  }
  if (!found && isDir(SOURCE_PATHS.mcpToolsDir)) {
    const names = [];
    for (const f of walkFiles(SOURCE_PATHS.mcpToolsDir, (p) => p.endsWith('.ts'))) {
      const text = readText(f);
      for (const m of text.matchAll(/registerTool\(\s*'([a-z0-9_]+)'/g)) names.push(m[1]);
    }
    if (names.length > 0) {
      tools = names.sort();
      source = rel(SOURCE_PATHS.mcpToolsDir);
      found = true;
    }
  }
  if (!found) {
    addWarning(section, undefined, undefined, `MCP tool sources not found under \`${rel(path.dirname(SOURCE_PATHS.mcpToolsDir))}\`; using embedded 26-tool list`);
  } else {
    const a = [...tools].sort().join(',');
    const b = [...CANONICAL_TOOLS].sort().join(',');
    if (a !== b) {
      addWarning(section, SOURCE_PATHS.mcpToolsTest, undefined, `MCP tool list drift: upstream has ${tools.length} tools but check-repo.mjs embeds ${CANONICAL_TOOLS.length}; update check-repo.mjs and skills`);
    }
    if (tools.length !== 26) {
      addWarning(section, undefined, undefined, `upstream tool list has ${tools.length} tools (expected 26); update skills and check-repo.mjs`);
    }
  }
  sources.tools = source;
  return [...new Set(tools)];
}

function checkTools(markdownFiles, complete) {
  const section = 'tools';
  const expected = loadMcpTools();
  stats.checks[section] = { expected: expected.length, documented: 0 };
  const combined = markdownFiles.map((f) => readText(f)).join('\n');
  const documented = [];
  const missing = [];
  for (const tool of expected) {
    const re = new RegExp(`\\b${tool}\\b`);
    if (re.test(combined)) documented.push(tool);
    else missing.push(tool);
  }
  stats.checks[section].documented = documented.length;
  stats.checks[section].expected = expected.length;
  if (missing.length > 0) {
    const msg = `MCP tools not documented anywhere in skills/: ${missing.join(', ')} (${documented.length}/${expected.length} documented)`;
    if (complete) addError(section, undefined, undefined, msg);
    else addWarning(section, undefined, undefined, msg + ' — drafts incomplete');
  }

  // Invented / stale tool-like identifiers in prose and code.
  const expectedSet = new Set(expected);
  const allowedNonTools = new Set([
    // identifiers that look tool-ish but are API/engine concepts legitimately mentioned
    'get_workspace', // (tool; kept for clarity)
    'validate_email_address', // helper function name in API code
  ]);
  const unknown = new Map(); // name -> [{file,line}]
  const toolishRe = /\b((?:get|list|create|update|deliver|render|validate|preview)_[a-z][a-z0-9_]*)\b/g;
  for (const file of markdownFiles) {
    const raw = readText(file);
    // Tool-like names are only meaningful in prose/tables; ignore fenced code blocks,
    // which legitimately contain engine function/module identifiers.
    const lines = maskFences(raw).split('\n');
    lines.forEach((line, idx) => {
      let m;
      toolishRe.lastIndex = 0;
      while ((m = toolishRe.exec(line))) {
        const name = m[1];
        if (expectedSet.has(name) || allowedNonTools.has(name)) continue;
        // Error codes and module/file names can share the render_/preview_/create_ prefixes.
        if (/(?:exceeded|failed|invalid|forbidden|timeout|mismatch|tokens?|errors?)$/.test(name)) continue;
        // Ignore obvious code identifiers from other domains if they are clearly file paths or function calls
        // with no MCP context; still report, because a tool-like name in docs is usually a mistake.
        if (!unknown.has(name)) unknown.set(name, []);
        unknown.get(name).push({ file, line: idx + 1 });
      }
    });
  }
  // Keep toolish names that are substrings of valid tools only when they are not a distinct invented tool.
  for (const [name, locs] of unknown) {
    addWarning(
      section,
      undefined,
      undefined,
      `tool-like identifier \`${name}\` is not one of the ${expected.length} MCP tools (seen at ${fmtLocs(locs)}); verify it is not an invented tool name`,
    );
  }

  // "26 tools" / "26 endpoints" count claims.
  const countRe = /(\d{1,2})\s*(?:个)?\s*[^\d\n]{0,8}?(tools?|工具|endpoints?|端点)/gi;
  for (const file of markdownFiles) {
    const raw = readText(file);
    const fm = parseFrontmatter(raw);
    const bodyStart = fm.error ? 1 : fm.bodyStartLine;
    const lines = maskFences(raw).split('\n');
    lines.forEach((line, idx) => {
      if (idx + 1 < bodyStart) return;
      const plain = stripMdFormatting(line);
      countRe.lastIndex = 0;
      let m;
      while ((m = countRe.exec(plain))) {
        const n = Number(m[1]);
        const kind = m[2].toLowerCase();
        if (n < 20 || n > 99) continue;
        const contextOk = /(pdfpost|mcp|open\s*api|\/api\/v1|26)/i.test(plain);
        if (!contextOk) continue;
        if (n !== 26) {
          const snippet = plain.slice(Math.max(0, m.index - 45), Math.min(plain.length, m.index + m[0].length + 45)).trim();
          addError(section, file, idx + 1, `wrong ${kind.includes('tool') || kind === '工具' ? 'tool' : 'endpoint'} count: found ${n}, expected 26 (context: "${snippet}")`);
        } else noteCount();
      }
    });
  }
  function noteCount() {
    bump(section, 'countClaims');
  }
  return { expected, documented, missing };
}

// ---------------------------------------------------------------------------
// 6. Open API endpoints
// ---------------------------------------------------------------------------

function loadEndpoints() {
  const section = 'endpoints';
  let source = 'embedded';
  let endpoints = CANONICAL_ENDPOINTS.map(([m, p]) => ({ method: m, path: p }));
  if (isFile(SOURCE_PATHS.openApi)) {
    const text = readText(SOURCE_PATHS.openApi);
    const lines = text.split('\n');
    let start = lines.findIndex((l) => /^## 2\.\s/.test(l));
    if (start === -1) start = lines.findIndex((l) => /^## 2\./.test(l));
    let end = lines.length;
    if (start !== -1) {
      for (let i = start + 1; i < lines.length; i++) {
        if (/^## /.test(lines[i])) {
          end = i;
          break;
        }
      }
    }
    const parsed = [];
    if (start !== -1) {
      for (let i = start; i < end; i++) {
        const m = /^\|\s*\d+\s*\|\s*`(GET|POST|PUT|PATCH|DELETE)\s+(\/api\/v1\/[^`]+)`\s*\|/.exec(lines[i]);
        if (m) parsed.push({ method: m[1], path: m[2].trim() });
      }
    }
    if (parsed.length > 0) {
      endpoints = parsed;
      source = rel(SOURCE_PATHS.openApi);
      const a = parsed.map((e) => `${e.method} ${e.path.replace(/\{[^}]+\}/g, '{}')}`).sort().join('\n');
      const b = CANONICAL_ENDPOINTS.map(([m, p]) => `${m} ${p.replace(/\{[^}]+\}/g, '{}')}`).sort().join('\n');
      if (a !== b) {
        addWarning(section, SOURCE_PATHS.openApi, undefined, `Open API endpoint list drift: upstream has ${parsed.length} endpoints but check-repo.mjs embeds ${CANONICAL_ENDPOINTS.length}; update check-repo.mjs and skills`);
      }
      if (parsed.length !== 26) {
        addWarning(section, undefined, undefined, `upstream open_api.md §2 lists ${parsed.length} endpoints (expected 26)`);
      }
    } else {
      addWarning(section, SOURCE_PATHS.openApi, undefined, 'could not parse §2 endpoint table; using embedded canonical list');
    }
  } else {
    addWarning(section, undefined, undefined, `source \`${rel(SOURCE_PATHS.openApi)}\` not found; using embedded 26-endpoint list`);
  }
  sources.endpoints = source;
  return endpoints;
}

function normPath(raw) {
  let s = String(raw || '').trim();
  const idx = s.indexOf('/api/v1');
  if (idx !== -1) s = s.slice(idx);
  s = s.replace(/[?#].*$/, '');
  s = s.replace(/[.,;:!?，。；：、)）\]]+$/g, '');
  s = s.replace(/\/+$/, '') || '/';
  s = s.replace(/\{[^}]+\}/g, '{}').replace(/:[A-Za-z_][A-Za-z0-9_]*/g, '{}');
  return s;
}

function templateRegex(pathTemplate) {
  const norm = normPath(pathTemplate);
  const parts = norm.split('/').map((seg) => (seg === '{}' ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  return new RegExp(`^${parts.join('/')}$`);
}

function normalizeRelPath(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/[?#].*$/, '');
  s = s.replace(/[.,;:!?，。；：、)）\]]+$/g, '');
  s = s.replace(/\/+$/, '');
  s = s.replace(/\{[^}]+\}/g, '{}').replace(/:[A-Za-z_][A-Za-z0-9_]*/g, '{}');
  return s;
}

const NEGATIVE_CONTEXT_RE = /(不存在|禁止|不允许|不支持|不可用|不能|未提供|控制台专属|仅控制台|只能.*控制台|not\s+(?:available|supported|exposed|offered)|does\s+not\s+exist|cannot|can't|never\s+(?:on|exposed)|forbidden|only\s+(?:in|via|from)\s+the\s+console|console[- ]only|404|405|removed|deprecated)/i;

function checkEndpoints(markdownFiles, complete) {
  const section = 'endpoints';
  const expected = loadEndpoints();
  const expectedKeys = expected.map((e) => `${e.method} ${normPath(e.path)}`);
  const expectedSet = new Set(expectedKeys);
  const pathMethods = new Map(); // normPath -> Set(method)
  for (const e of expected) {
    const p = normPath(e.path);
    if (!pathMethods.has(p)) pathMethods.set(p, new Set());
    pathMethods.get(p).add(e.method);
  }
  const pathTemplates = [...new Set(expected.map((e) => normPath(e.path)))].map((p) => ({ path: p, re: templateRegex(p) }));

  function canonicalPathsFor(norm) {
    const direct = pathMethods.has(norm) ? [norm] : [];
    if (direct.length) return direct;
    return pathTemplates.filter((t) => t.re.test(norm)).map((t) => t.path);
  }

  const fullPairs = []; // {method, path, file, line, raw}
  const fullMentions = []; // {path, file, line, negative}
  const relPairs = []; // {method, path, file, line, negative}
  const covered = new Set();
  const documented = new Map(); // key -> [{file,line}]
  function markCovered(method, path, file, line) {
    const key = `${method} ${path}`;
    if (expectedSet.has(key)) {
      if (!documented.has(key)) documented.set(key, []);
      documented.get(key).push({ file, line });
      covered.add(key);
    }
  }

  for (const file of markdownFiles) {
    const raw = readText(file);
    const lines = maskFences(raw).split('\n');
    lines.forEach((line, idx) => {
      const lineNo = idx + 1;
      const plain = stripMdFormatting(line);
      if (!plain.trim()) return;
      const negativeLine = NEGATIVE_CONTEXT_RE.test(plain);

      // Full /api/v1 paths on this line.
      const pathRe = /(?:https?:\/\/[^\s/`'")]+)?\/api\/v1(?:\/[^\s`'")\],;，。]*)?/g;
      const paths = [];
      let pm;
      while ((pm = pathRe.exec(plain))) {
        const rawPath = pm[0];
        if (rawPath === '/api/v1' || rawPath === '/api/v1/') continue;
        // Wildcards such as `/api/v1/*` or `/api/v1/deliver*` are family references, not endpoints.
        // Ellipses (`/api/v1/templates/.../preview`) are shorthand references too.
        if (rawPath.includes('*') || rawPath.includes('...') || rawPath.includes('…')) continue;
        const norm = normPath(rawPath);
        if (norm === '/api/v1' || norm === '/') continue;
        const start = pm.index;
        const end = pm.index + rawPath.length;
        paths.push({ raw: pm[0], norm, start, end });
      }
      if (paths.length === 0) {
        // still handle relative endpoints below
      }
      // Method tokens on this line.
      const methods = [];
      const methodRe = /\b(GET|POST|PUT|PATCH|DELETE)\b/g;
      let mm;
      while ((mm = methodRe.exec(plain))) methods.push({ method: mm[1], start: mm.index, end: mm.index + mm[1].length });

      for (const p of paths) {
        fullMentions.push({ path: p.norm, file, line: lineNo, negative: negativeLine });
        // Find the method for this path.
        let method = null;
        if (methods.length === 1) {
          method = methods[0].method;
        } else if (methods.length > 1) {
          // Last method before the path within 55 chars; if none, first method after within 18 chars.
          const before = methods.filter((x) => x.end <= p.start && p.start - x.end <= 55);
          if (before.length) method = before[before.length - 1].method;
          else {
            const after = methods.filter((x) => x.start >= p.end && x.start - p.end <= 18);
            if (after.length) method = after[0].method;
          }
        }
        if (method) {
          fullPairs.push({ method, path: p.norm, file, line: lineNo, negative: negativeLine });
        }
      }

      // Relative endpoint pairs: `GET /templates/{id}` etc.
      const relRe = /\b(GET|POST|PUT|PATCH|DELETE)\s+(\/(?:workspace|overview|templates|email-templates|validate|render|deliver|jobs)(?:\/[^\s`'")\],;，。]*)?)/g;
      let rm;
      while ((rm = relRe.exec(plain))) {
        const rel = normalizeRelPath(rm[2]);
        if (!rel || rel === '/') continue;
        const full = normPath('/api/v1' + rel);
        relPairs.push({ method: rm[1], path: full, file, line: lineNo, negative: negativeLine });
      }
    });

  }

  // Resolve pairs against canonical endpoints (with template matching for concrete IDs).
  function resolvePair(pair) {
    const cpaths = canonicalPathsFor(pair.path);
    for (const cp of cpaths) {
      const key = `${pair.method} ${cp}`;
      if (expectedSet.has(key)) return { canonical: cp, valid: true };
    }
    return { canonical: cpaths[0] ?? null, valid: false };
  }

  // Coverage + wrong-method checks for full pairs.
  for (const pair of fullPairs) {
    const r = resolvePair(pair);
    if (r.valid && r.canonical) {
      markCovered(pair.method, r.canonical, pair.file, pair.line);
    } else if (!r.valid && r.canonical && !pair.negative) {
      const allowed = [...(pathMethods.get(r.canonical) || [])].join(' / ');
      addError(section, pair.file, pair.line, `wrong HTTP method for \`${r.canonical}\`: found ${pair.method}, expected ${allowed}`);
    }
  }
  for (const pair of relPairs) {
    const r = resolvePair(pair);
    if (r.valid && r.canonical) {
      markCovered(pair.method, r.canonical, pair.file, pair.line);
    } else if (!r.valid && r.canonical && !pair.negative) {
      const allowed = [...(pathMethods.get(r.canonical) || [])].join(' / ');
      addError(section, pair.file, pair.line, `wrong HTTP method in relative endpoint \`${pair.path}\`: found ${pair.method}, expected ${allowed}`);
    }
  }
  // Coverage fallback: a full path mention + matching method on the same line is enough even if pairing failed.
  for (const mention of fullMentions) {
    const cpaths = canonicalPathsFor(mention.path);
    for (const cp of cpaths) {
      for (const method of pathMethods.get(cp) || []) {
        const key = `${method} ${cp}`;
        if (covered.has(key)) continue;
        // Only count as covered if the method appears in the same file within the same line's vicinity.
        if (fullPairs.some((p) => p.file === mention.file && p.line === mention.line)) continue;
        // handled by pair coverage; no fallback needed here
      }
    }
  }

  // Unknown full paths (not matching any canonical template) unless in a negative/console-only context.
  const unknownReported = new Set();
  for (const mention of fullMentions) {
    if (mention.negative) continue;
    if (mention.path.includes('*')) continue;
    if (canonicalPathsFor(mention.path).length > 0) continue;
    const key = `${mention.file}:${mention.line}:${mention.path}`;
    if (unknownReported.has(key)) continue;
    unknownReported.add(key);
    addWarning(section, mention.file, mention.line, `\`/api/v1${mention.path.replace(/^\/api\/v1/, '')}\` is not one of the 26 Open API endpoints (if this is a deliberately forbidden/console-only route, phrase it as such); verify`);
  }

  const missing = expectedKeys.filter((k) => !covered.has(k));
  stats.checks[section] = {
    expected: expectedKeys.length,
    documented: covered.size,
    verifiedPairs: fullPairs.length + relPairs.length,
  };
  if (missing.length > 0) {
    const msg = `Open API endpoints not documented (method + path) anywhere in skills/: ${missing.join(', ')} (${covered.size}/${expectedKeys.length} documented)`;
    if (complete) addError(section, undefined, undefined, msg);
    else addWarning(section, undefined, undefined, msg + ' — drafts incomplete');
  }
  return { expected, covered, missing, fullPairs, relPairs };
}

// ---------------------------------------------------------------------------
// 7. Hygiene (secrets, placeholders, host paths)
// ---------------------------------------------------------------------------

function checkHygiene() {
  const section = 'hygiene';
  const files = walkFiles(SKILLS_DIR, () => true);
  const textExt = /\.(?:md|markdown|json|jsonl|ndjson|js|mjs|cjs|ts|tsx|sh|bash|py|ya?ml|toml|txt|csv)$/i;
  for (const file of files) {
    if (!textExt.test(file)) continue;
    let text;
    try {
      const buf = fs.readFileSync(file);
      if (buf.includes(0)) continue; // binary
      text = buf.toString('utf8');
    } catch {
      continue;
    }
    bump(section, 'filesScanned');
    const lines = text.split(/\r?\n/);
    lines.forEach((line, idx) => {
      const lineNo = idx + 1;

      // Intentional key/secret placeholders in copy-paste examples are fine.
      const markerLine = line.replace(/ppk_(?:REPLACE_ME|YOUR[_-]?API[_-]?KEY|\.\.\.|<[^>]*>)/g, 'ppk_PLACEHOLDER');

      // Real-looking PDFPost API keys.
      const ppkRe = /ppk_[A-Za-z0-9_-]{20,}/g;
      let m;
      while ((m = ppkRe.exec(line))) {
        if (KNOWN_DUMMY_PPK.has(m[0])) {
          addWarning(section, file, lineNo, `documented example API key \`${m[0].slice(0, 10)}...\` looks real; prefer a short \`ppk_...\` placeholder`);
        } else {
          addError(section, file, lineNo, `possible real PDFPost API key leaked (\`${m[0].slice(0, 8)}...\`, ${m[0].length} chars); use \`ppk_...\` placeholder`);
        }
      }

      // Bearer tokens (excluding placeholders and ppk_ keys handled above).
      const bearerRe = /Bearer\s+([A-Za-z0-9._~+/=-]{20,})/g;
      while ((m = bearerRe.exec(line))) {
        const tok = m[1];
        if (tok.startsWith('ppk_')) continue;
        if (tok === 'PDFPOST_API_KEY') continue;
        if (/^(?:EXAMPLE|YOUR|SAMPLE|DUMMY|PLACEHOLDER)/i.test(tok)) continue;
        addError(section, file, lineNo, `possible hard-coded bearer token (\`${tok.slice(0, 8)}...\`, ${tok.length} chars); use an env/credential reference`);
      }

      // Private keys and common cloud secrets.
      if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(line)) {
        addError(section, file, lineNo, 'private key block found in skill content');
      }
      if (/\bAKIA[0-9A-Z]{16}\b/.test(line)) addError(section, file, lineNo, 'possible AWS access key id in skill content');
      if (/\bghp_[A-Za-z0-9]{36}\b/.test(line)) addError(section, file, lineNo, 'possible GitHub token in skill content');
      if (/\bsk_live_[A-Za-z0-9]{20,}\b/.test(line)) addError(section, file, lineNo, 'possible live secret key in skill content');

      // Real-looking signed URLs (placeholders with `...` or `<...>` are fine).
      const sigRe = /[?&](?:X-Amz-Signature|X-Amz-Credential|Signature)=([A-Za-z0-9%+/=_-]{16,})/g;
      while ((m = sigRe.exec(line))) {
        addError(section, file, lineNo, 'possible real presigned URL signature in skill content; use a placeholder');
      }

      // Absolute host paths / file:// URLs.
      if (/(?:\/home\/[A-Za-z0-9._-]+\/|\/Users\/[A-Za-z0-9._-]+\/|[A-Za-z]:\\Users\\[^\\\s]+\\)/.test(line)) {
        addError(section, file, lineNo, 'absolute host path leaks a local environment; use repo-relative references');
      }
      if (/\bfile:\/\/\//.test(line)) {
        addError(section, file, lineNo, '`file:///` URL is not portable in skill content');
      }

      // TODO / placeholder markers.
      if (/\b(?:TODO|FIXME|TBD|XXX|HACK)\b/.test(markerLine) || /待补充|待完善|待补全|待定稿|Lorem ipsum|占位待|PLACEHOLDER TO FILL/i.test(markerLine)) {
        addError(section, file, lineNo, 'TODO / placeholder marker found in shipped skill content');
      }
      if (/\b(?:REPLACE_ME|CHANGE_ME|INSERT_YOUR)\w*\b/.test(markerLine)) {
        addWarning(section, file, lineNo, 'placeholder marker found (verify it is an intentional copy-paste placeholder and not unfinished content)');
      }
      if (/\b(?:coming soon|not yet implemented|尚未实现|待实现|待上线)\b/i.test(line)) {
        addWarning(section, file, lineNo, 'future/unimplemented capability marker found; verify it does not promise unavailable behavior');
      }
    });
  }
}

// ---------------------------------------------------------------------------
// CLI + output
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { json: false, help: false };
  for (const a of argv.slice(2)) {
    if (a === '--json') args.json = true;
    else if (a === '--help' || a === '-h') args.help = true;
    else if (a === '--quiet') args.quiet = true;
    else {
      // Ignore unknown flags but report once.
      args.unknown = args.unknown || [];
      args.unknown.push(a);
    }
  }
  return args;
}

function dedupeResults() {
  for (const list of [errors, warnings]) {
    const seen = new Set();
    for (let i = list.length - 1; i >= 0; i--) {
      const x = list[i];
      const key = `${x.section}\u0000${x.file || ''}\u0000${x.line || ''}\u0000${x.message}`;
      if (seen.has(key)) list.splice(i, 1);
      else seen.add(key);
    }
  }
}

const HELP = `check-repo.mjs — QA for the PDFPost Agent Skills repo

Usage:
  node scripts/check-repo.mjs [--json] [--help]

Checks:
  1. Agent Skills structure/frontmatter (name, description, compatibility, metadata, SKILL.md length)
  2. Relative Markdown links/images and reference definitions
  3. JSON files (all skills/**/*.json, especially examples/)
  4. Plan/limit consistency across skills vs pdfpost-api/config/plans.toml (when present)
     plus preview 30/h, cc<=10, attachments<=10, 18 MiB, 50/100 pages, 2 MiB/512 KiB,
     25 versions, 100 logs, 200 WebP, 60 token/min
  5. MCP tools: all 26 names from pdfpost-mcp must be documented; invented tool-like names warned
  6. Open API endpoints: all 26 from architecture/apis/open_api.md §2 must be documented;
     unknown /api/v1 paths warned, wrong methods errored
  7. Cross-facts: maxLength/runtime cap 1024 (not 20,000); effective ~2 MiB JSON body limit;
     202 statusUrl/pollUrl shapes; 6-counter deliverySummary; managed_domain filter note
  8. Hygiene: leaked ppk_ keys / bearer tokens / private keys / signed URLs / host paths / TODO markers

Exit code 0 = no errors; 1 = errors or missing skills dir. Warnings do not fail the run.
Paths resolve relative to this script, so the repo can be renamed or symlinked.
When sibling source repos are absent, embedded canonical facts are used and a warning is emitted.
`;

function printHuman() {
  const sectionNames = ['structure', 'links', 'json', 'plans', 'facts', 'tools', 'endpoints', 'hygiene'];
  const sectionErrors = Object.fromEntries(sectionNames.map((s) => [s, errors.filter((e) => e.section === s)]));
  const sectionWarnings = Object.fromEntries(sectionNames.map((s) => [s, warnings.filter((w) => w.section === s)]));
  const c = stats.checks;
  const lines = [];
  lines.push(`PDFPost Agent Skills QA — ${REPO_ROOT}`);
  lines.push(
    `Sources: plans=${sources.plans || 'embedded'}, tools=${sources.tools || 'embedded'}, endpoints=${sources.endpoints || 'embedded'}`,
  );
  lines.push('');

  const status = (s) => {
    if (sectionErrors[s].length > 0) return 'FAIL';
    if (sectionWarnings[s].length > 0) return 'WARN';
    return 'PASS';
  };
  const pad = (s, n) => s + ' '.repeat(Math.max(1, n - s.length));

  // structure
  {
    const total = stats.skills.present;
    const details = total === 0 ? 'no skill directories found' : `${total} skill dir(s) found: ${(c.structure?.skillsChecked ?? 0)} SKILL.md checked`;
    lines.push(`${pad(status('structure'), 5)} structure: ${details} (${sectionErrors.structure.length} error(s), ${sectionWarnings.structure.length} warning(s))`);
  }
  // links
  lines.push(`${pad(status('links'), 5)} links: ${c.links?.linksChecked ?? 0} relative target(s) checked (${sectionErrors.links.length} error(s), ${sectionWarnings.links.length} warning(s))`);
  // json
  lines.push(`${pad(status('json'), 5)} json: ${c.json?.jsonFiles ?? 0} file(s) parsed (${c.json?.exampleJsonFiles ?? 0} under examples/) (${sectionErrors.json.length} error(s))`);
  // plans
  {
    const n = c.plans?.planAssertions ?? 0;
    const m = c.plans?.limitChecks ?? 0;
    lines.push(`${pad(status('plans'), 5)} plans/limits: ${n} plan assertion(s), ${m} limit check(s) (${sectionErrors.plans.length} error(s), ${sectionWarnings.plans.length} warning(s))`);
  }
  // facts
  {
    lines.push(`${pad(status('facts'), 5)} cross-facts: ${c.facts?.capChecks ?? 0} maxLength check(s), ${c.facts?.liquidChecks ?? 0}/5 Liquid assertion(s), 2 MiB note, 202 shapes, deliverySummary (${sectionErrors.facts.length} error(s), ${sectionWarnings.facts.length} warning(s))`);
  }
  // tools
  {
    const t = c.tools || { expected: 0, documented: 0 };
    lines.push(`${pad(status('tools'), 5)} MCP tools: ${t.documented}/${t.expected} documented, ${c.tools?.countClaims ?? 0} count claim(s) (${sectionErrors.tools.length} error(s), ${sectionWarnings.tools.length} warning(s))`);
  }
  // endpoints
  {
    const e = c.endpoints || { expected: 0, documented: 0 };
    lines.push(`${pad(status('endpoints'), 5)} Open API endpoints: ${e.documented}/${e.expected} documented, ${e.verifiedPairs ?? 0} method+path pair(s) (${sectionErrors.endpoints.length} error(s), ${sectionWarnings.endpoints.length} warning(s))`);
  }
  // hygiene
  lines.push(`${pad(status('hygiene'), 5)} hygiene: ${c.hygiene?.filesScanned ?? 0} file(s) scanned (${sectionErrors.hygiene.length} error(s), ${sectionWarnings.hygiene.length} warning(s))`);

  if (errors.length > 0) {
    lines.push('');
    lines.push(`ERRORS (${errors.length})`);
    for (const e of errors) {
      let loc = '';
      if (e.file) loc = `${e.file}${e.line ? `:${e.line}` : ''}`;
      lines.push(`  ERROR [${e.section}]${loc ? ` ${loc}` : ''}: ${e.message}`);
    }
  }
  if (warnings.length > 0) {
    lines.push('');
    lines.push(`WARNINGS (${warnings.length})`);
    for (const w of warnings) {
      let loc = '';
      if (w.file) loc = `${w.file}${w.line ? `:${w.line}` : ''}`;
      lines.push(`  WARN  [${w.section}]${loc ? ` ${loc}` : ''}: ${w.message}`);
    }
  }
  if (info.length > 0 && !process.argv.includes('--quiet')) {
    lines.push('');
    for (const i of info) lines.push(`  INFO  [${i.section}] ${i.message}`);
  }
  lines.push('');
  lines.push(`Result: ${errors.length === 0 ? 'PASS' : 'FAIL'} (${errors.length} error(s), ${warnings.length} warning(s))`);
  console.log(lines.join('\n'));
}

function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(HELP);
    return;
  }
  if (args.unknown?.length) {
    addWarning('cli', undefined, undefined, `ignored unknown argument(s): ${args.unknown.join(' ')}`);
  }

  const { skillFiles } = checkStructure();
  const markdownFiles = walkFiles(SKILLS_DIR, (f) => /\.(?:md|markdown)$/i.test(f));
  const presentExpected = EXPECTED_SKILLS.filter((s) => isFile(path.join(SKILLS_DIR, s, 'SKILL.md')));
  const complete = presentExpected.length === EXPECTED_SKILLS.length;
  stats.skills.complete = complete;
  if (!complete) {
    addWarning(
      'structure',
      undefined,
      undefined,
      `only ${presentExpected.length}/${EXPECTED_SKILLS.length} expected skills have SKILL.md (${presentExpected.join(', ') || 'none'}); cross-skill coverage checks are downgraded to warnings`,
    );
  }

  checkLinks(markdownFiles);
  checkJsonFiles();
  checkPlans(markdownFiles);
  checkNumericFacts(markdownFiles);
  checkCrossFacts(markdownFiles);
  checkTools(markdownFiles, complete);
  checkEndpoints(markdownFiles, complete);
  checkHygiene();
  dedupeResults();

  if (args.json) {
    const out = {
      ok: errors.length === 0,
      repo: REPO_ROOT,
      sources,
      stats,
      errors,
      warnings,
      info,
    };
    console.log(JSON.stringify(out, null, 2));
  } else {
    printHuman();
  }
  process.exitCode = errors.length > 0 ? 1 : 0;
}

try {
  main();
} catch (e) {
  // Defensive: a bug in the checker should never be mistaken for a clean repo.
  console.error(`check-repo.mjs crashed: ${e && e.stack ? e.stack : e}`);
  process.exitCode = 2;
}
