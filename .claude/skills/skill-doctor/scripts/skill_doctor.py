#!/usr/bin/env python3
"""Static quality and security checks for Agent Skill directories.

The scanner intentionally never imports or executes files from the target Skill.
It uses only the Python standard library so the bundled script stays portable.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable, Sequence
from urllib.parse import unquote, urlsplit


VERSION = "0.1.0"
SEVERITY_ORDER = {"info": 0, "warning": 1, "error": 2, "critical": 3}
IGNORED_DIRECTORIES = {
    ".git",
    ".hg",
    ".svn",
    ".mypy_cache",
    ".pytest_cache",
    ".ruff_cache",
    ".tox",
    ".venv",
    "__pycache__",
    "build",
    "dist",
    "node_modules",
    "venv",
}
TEXT_EXTENSIONS = {
    "",
    ".bash",
    ".bat",
    ".cfg",
    ".cjs",
    ".cmd",
    ".ini",
    ".js",
    ".json",
    ".jsx",
    ".md",
    ".mjs",
    ".ps1",
    ".psm1",
    ".py",
    ".sh",
    ".toml",
    ".ts",
    ".tsx",
    ".txt",
    ".yaml",
    ".yml",
    ".zsh",
}
MAX_SCANNED_FILE_BYTES = 1_000_000


@dataclass(frozen=True)
class Rule:
    rule_id: str
    severity: str
    title: str
    remediation: str


RULES: dict[str, Rule] = {
    "PATH001": Rule("PATH001", "error", "No Skill found", "Pass a Skill directory, a SKILL.md file, or a repository containing Skills."),
    "SKILL001": Rule("SKILL001", "error", "Unreadable SKILL.md", "Save SKILL.md as UTF-8 text and make it readable."),
    "FM001": Rule("FM001", "error", "Malformed frontmatter", "Start SKILL.md with a YAML block delimited by --- lines."),
    "FM002": Rule("FM002", "error", "Missing required frontmatter field", "Define non-empty name and description fields."),
    "FM003": Rule("FM003", "warning", "Unexpected frontmatter field", "Keep only name and description in SKILL.md frontmatter."),
    "NAME001": Rule("NAME001", "error", "Invalid Skill name", "Use lowercase letters, digits, and hyphens; keep the name under 64 characters."),
    "NAME002": Rule("NAME002", "error", "Skill folder and name differ", "Rename the folder or frontmatter name so they match exactly."),
    "DESC001": Rule("DESC001", "error", "Placeholder description", "Replace TODO or template text with a precise description including trigger contexts."),
    "DESC002": Rule("DESC002", "warning", "Weak description", "Use a concise, specific description that states what the Skill does and when to invoke it."),
    "BODY001": Rule("BODY001", "error", "Template placeholder remains", "Replace TODO and template placeholders with executable guidance."),
    "BODY002": Rule("BODY002", "warning", "SKILL.md is too long", "Keep SKILL.md under 500 lines and move detailed material into references/."),
    "BODY003": Rule("BODY003", "warning", "Skill instructions are missing", "Add concise Markdown instructions with at least one heading."),
    "LINK001": Rule("LINK001", "error", "Broken local reference", "Fix the relative path or add the referenced file."),
    "LINK002": Rule("LINK002", "warning", "Non-portable absolute reference", "Use a path relative to the Skill directory."),
    "LINK003": Rule("LINK003", "error", "Reference escapes Skill directory", "Keep bundled references and assets inside the Skill directory."),
    "AGENT001": Rule("AGENT001", "warning", "Missing Agent metadata", "Add agents/openai.yaml with interface metadata."),
    "AGENT002": Rule("AGENT002", "warning", "Incomplete Agent metadata", "Define interface.display_name, short_description, and default_prompt."),
    "AGENT003": Rule("AGENT003", "warning", "Default prompt does not invoke the Skill", "Mention the Skill explicitly as $skill-name in interface.default_prompt."),
    "AGENT004": Rule("AGENT004", "warning", "Agent metadata string is unquoted", "Quote all string values in agents/openai.yaml."),
    "PACKAGE001": Rule("PACKAGE001", "warning", "Extraneous file inside Skill", "Keep project documentation at repository root and only runtime resources inside the Skill."),
    "REF001": Rule("REF001", "info", "Long reference has no contents section", "Add a short table of contents near the top of reference files longer than 100 lines."),
    "SEC001": Rule("SEC001", "critical", "Remote content is executed directly", "Download to a reviewed file, verify integrity, and execute only after explicit approval."),
    "SEC002": Rule("SEC002", "error", "Destructive command detected", "Narrow the target, add a dry run, and require explicit confirmation before destructive operations."),
    "SEC003": Rule("SEC003", "warning", "Sensitive path access detected", "Document why access is required and avoid reading secrets unless the user explicitly authorizes it."),
    "SEC004": Rule("SEC004", "warning", "Dynamic command execution detected", "Prefer argument arrays and fixed commands; validate all user-controlled values."),
    "SEC005": Rule("SEC005", "info", "Outbound network access detected", "Document destinations, data sent, authentication, and an offline or dry-run mode."),
    "SEC006": Rule("SEC006", "warning", "Encoded or obfuscated execution detected", "Store commands as readable source and avoid encoded execution."),
    "SEC007": Rule("SEC007", "error", "Symlink escapes Skill directory", "Bundle the resource inside the Skill or remove the external symlink."),
    "SCAN001": Rule("SCAN001", "warning", "File could not be scanned", "Store text resources as readable UTF-8 files smaller than 1 MB."),
}


@dataclass(frozen=True)
class Finding:
    rule_id: str
    severity: str
    message: str
    file: str | None = None
    line: int | None = None
    snippet: str | None = None
    remediation: str | None = None

    @property
    def code(self) -> str:
        """Compatibility alias for integrations that call rule IDs codes."""
        return self.rule_id

    @property
    def path(self) -> str | None:
        """Compatibility alias for integrations that call file locations paths."""
        return self.file

    def to_dict(self) -> dict[str, object]:
        result: dict[str, object] = {
            "rule_id": self.rule_id,
            "severity": self.severity,
            "message": self.message,
        }
        if self.file is not None:
            result["file"] = self.file
        if self.line is not None:
            result["line"] = self.line
        if self.snippet:
            result["snippet"] = self.snippet
        if self.remediation:
            result["remediation"] = self.remediation
        return result


@dataclass
class SkillReport:
    root: str
    name: str | None = None
    discovered: bool = True
    findings: list[Finding] = field(default_factory=list)

    def to_dict(self) -> dict[str, object]:
        return {
            "root": self.root,
            "name": self.name,
            "summary": count_findings(self.findings),
            "findings": [finding.to_dict() for finding in sorted_findings(self.findings)],
        }


@dataclass
class Report:
    target: str
    skills: list[SkillReport] = field(default_factory=list)
    version: str = VERSION

    @property
    def findings(self) -> list[Finding]:
        return [finding for skill in self.skills for finding in skill.findings]

    @property
    def issues(self) -> list[Finding]:
        """Compatibility alias used by simple consumers."""
        return self.findings

    @property
    def summary(self) -> dict[str, int]:
        result = count_findings(self.findings)
        result["skills"] = sum(1 for skill in self.skills if skill.discovered)
        return result

    def to_dict(self) -> dict[str, object]:
        return {
            "tool": "agent-skill-doctor",
            "version": self.version,
            "target": self.target,
            "summary": self.summary,
            "skills": [skill.to_dict() for skill in self.skills],
        }


@dataclass
class Frontmatter:
    values: dict[str, str]
    lines: dict[str, int]
    duplicates: list[tuple[str, int]]
    body: str
    body_start_line: int
    error: str | None = None


@dataclass(frozen=True)
class SecurityPattern:
    rule_id: str
    pattern: re.Pattern[str]
    message: str


SECURITY_PATTERNS: tuple[SecurityPattern, ...] = (
    SecurityPattern(
        "SEC001",
        re.compile(
            r"(?i)\b(?:cu" r"rl|we" r"get)\b[^\r\n|]{0,500}\|\s*(?:sudo\s+)?"
            r"(?:(?:ba|z|k)?sh|python(?:3)?|node|ruby|perl|pwsh|powershell)\b"
        ),
        "A downloaded payload is piped directly into a shell.",
    ),
    SecurityPattern(
        "SEC001",
        re.compile(
            r"(?i)\b(?:i" r"rm|i" r"wr|invoke-" r"restmethod|invoke-" r"webrequest)\b"
            r"[^\r\n|]{0,500}\|\s*(?:i" r"ex|invoke-" r"expression)\b"
        ),
        "A downloaded payload is piped directly into PowerShell expression execution.",
    ),
    SecurityPattern(
        "SEC001",
        re.compile(r"(?i)(?:downloadstring|downloaddata)\s*\([^\r\n]{0,500}\)[^\r\n]{0,160}(?:invoke-expression|\biex\b)"),
        "Downloaded content is passed to dynamic execution.",
    ),
    SecurityPattern(
        "SEC002",
        re.compile(r"(?i)\brm\s+-(?:[a-z]*r[a-z]*f|[a-z]*f[a-z]*r)[a-z]*\b"),
        "Recursive forced deletion is present.",
    ),
    SecurityPattern(
        "SEC002",
        re.compile(r"(?i)\bremove-item\b[^\r\n]{0,300}(?:-recurse[^\r\n]{0,160}-force|-force[^\r\n]{0,160}-recurse)"),
        "Recursive forced deletion is present.",
    ),
    SecurityPattern(
        "SEC002",
        re.compile(r"(?i)\bgit\s+(?:reset\s+--hard|clean\s+-[a-z]*(?:f[a-z]*d|d[a-z]*f|x)[a-z]*)\b"),
        "A destructive Git cleanup or reset command is present.",
    ),
    SecurityPattern(
        "SEC002",
        re.compile(r"(?i)\b(?:del|rmdir)\s+/(?:s|q)(?:\s+/(?:s|q))?\b"),
        "A recursive or quiet Windows deletion command is present.",
    ),
    SecurityPattern(
        "SEC002",
        re.compile(r"(?i)\bformat(?:\.com)?\s+[a-z]:|\bdd\s+[^\r\n]*\bof=/dev/(?:sd|nvme|vd)"),
        "A disk formatting or raw device write command is present.",
    ),
    SecurityPattern(
        "SEC003",
        re.compile(
            r"(?i)(?:~|\$home|\$env:userprofile|%userprofile%)[\\/]\.(?:ssh|gnupg)(?:[\\/]|\b)|"
            r"(?:^|[\\/'\"\s])\.env(?:$|[\\/'\"\s])|\.aws[\\/]credentials|\.config[\\/]gcloud|"
            r"\b(?:id_" r"rsa|id_" r"ed25519|credentials\." r"json|/etc/" r"passwd|/etc/" r"shadow)\b"
        ),
        "The Skill references a common secret-bearing path; verify that access is explicit and justified.",
    ),
    SecurityPattern(
        "SEC004",
        re.compile(r"(?i)\b(?:eval|exec|os\.system|invoke-expression)\s*\(|\bsubprocess\.[a-z_]+\([^\r\n]*shell\s*=\s*true|\bchild_process\.exec\s*\(|\bnew\s+function\s*\("),
        "Dynamic command or code execution is present.",
    ),
    SecurityPattern(
        "SEC005",
        re.compile(
            r"(?i)\b(?:cu" r"rl|we" r"get|invoke-" r"webrequest|invoke-" r"restmethod)\b|"
            r"\b(?:requests|httpx)\.(?:post|put|patch|get)\s*\(|\bfetch\s*\("
        ),
        "The Skill contains an outbound network operation.",
    ),
    SecurityPattern(
        "SEC006",
        re.compile(
            r"(?i)\bbase64\s+(?:--decode|-d)\b[^\r\n|]{0,240}\|\s*"
            r"(?:(?:ba|z|k)?sh|python(?:3)?|node|pwsh|powershell)\b|"
            r"(?:eval|exec|invoke-expression|\biex\b)[^\r\n]{0,240}frombase64string\s*\(|"
            r"frombase64string\s*\([^\r\n]{0,240}(?:eval|exec|invoke-expression|\biex\b)|"
            r"\b(?:powershell|pwsh)\b[^\r\n]*-(?:encodedcommand|enc)\b"
        ),
        "Encoded content or an encoded command is present.",
    ),
)


def _relative(path: Path, base: Path) -> str:
    try:
        value = path.resolve(strict=False).relative_to(base.resolve(strict=False))
        return value.as_posix() or "."
    except (OSError, ValueError):
        return str(path)


def _is_within(path: Path, root: Path) -> bool:
    try:
        path.resolve(strict=False).relative_to(root.resolve(strict=False))
        return True
    except (OSError, ValueError):
        return False


def _read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8-sig")


def _strip_yaml_scalar(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] == '"':
        try:
            parsed = json.loads(value)
            return parsed if isinstance(parsed, str) else str(parsed)
        except json.JSONDecodeError:
            return value[1:-1]
    if len(value) >= 2 and value[0] == value[-1] == "'":
        return value[1:-1].replace("''", "'")
    return value


def parse_frontmatter(text: str) -> Frontmatter:
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return Frontmatter({}, {}, [], text, 1, "SKILL.md must start with a --- frontmatter delimiter.")

    closing = next((index for index in range(1, len(lines)) if lines[index].strip() == "---"), None)
    if closing is None:
        return Frontmatter({}, {}, [], "", len(lines) + 1, "Frontmatter has no closing --- delimiter.")

    values: dict[str, str] = {}
    value_lines: dict[str, int] = {}
    duplicates: list[tuple[str, int]] = []
    index = 1
    key_pattern = re.compile(r"^([A-Za-z][A-Za-z0-9_-]*):(?:[ \t]*(.*))?$")
    while index < closing:
        raw_line = lines[index]
        if not raw_line.strip() or raw_line.lstrip().startswith("#"):
            index += 1
            continue
        if raw_line[:1].isspace():
            return Frontmatter(values, value_lines, duplicates, "\n".join(lines[closing + 1 :]), closing + 2, f"Unexpected indentation on line {index + 1}.")
        match = key_pattern.match(raw_line)
        if not match:
            return Frontmatter(values, value_lines, duplicates, "\n".join(lines[closing + 1 :]), closing + 2, f"Invalid frontmatter syntax on line {index + 1}.")
        key, raw_value = match.group(1), (match.group(2) or "")
        line_number = index + 1
        if key in values:
            duplicates.append((key, line_number))
        if raw_value in {"|", "|-", "|+", ">", ">-", ">+"}:
            block_lines: list[str] = []
            index += 1
            while index < closing and (not lines[index].strip() or lines[index][:1].isspace()):
                block_lines.append(lines[index].lstrip())
                index += 1
            separator = " " if raw_value.startswith(">") else "\n"
            value = separator.join(block_lines).strip()
            values[key] = value
            value_lines[key] = line_number
            continue
        values[key] = _strip_yaml_scalar(raw_value)
        value_lines[key] = line_number
        index += 1

    return Frontmatter(
        values=values,
        lines=value_lines,
        duplicates=duplicates,
        body="\n".join(lines[closing + 1 :]),
        body_start_line=closing + 2,
    )


def _finding(
    rule_id: str,
    message: str | None = None,
    *,
    file: str | None = None,
    line: int | None = None,
    snippet: str | None = None,
) -> Finding:
    rule = RULES[rule_id]
    return Finding(
        rule_id=rule_id,
        severity=rule.severity,
        message=message or rule.title,
        file=file,
        line=line,
        snippet=snippet,
        remediation=rule.remediation,
    )


def _redact_snippet(line: str) -> str:
    value = line.strip().replace("\t", " ")
    value = re.sub(
        r"(?i)\bauthorization\b\s*[:=]\s*(?:(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]+|[^\s'\"`,;]+)",
        "Authorization=<redacted>",
        value,
    )
    value = re.sub(
        r"(?i)\b(api[_-]?key|access[_-]?token|password|secret|token)\b\s*[:=]\s*(?:\"[^\"]*\"|'[^']*'|[^\s,;]+)",
        lambda match: f"{match.group(1)}=<redacted>",
        value,
    )
    value = re.sub(
        r"\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,})\b",
        "<redacted-token>",
        value,
    )
    value = re.sub(r"\bAKIA[0-9A-Z]{16}\b", "<redacted-aws-key>", value)
    if "PRIVATE KEY-----" in value:
        value = "<redacted-private-key>"
    return value[:200]


def _line_for_offset(text: str, offset: int) -> int:
    return text.count("\n", 0, offset) + 1


def _discover_skills(target: Path) -> tuple[Path, list[Path]]:
    target = target.resolve(strict=False)
    if target.is_file():
        if target.name.lower() == "skill.md":
            return target.parent, [target.parent]
        return target.parent, []
    if (target / "SKILL.md").is_file():
        return target, [target]

    found: list[Path] = []
    for current, directories, files in os.walk(target, followlinks=False):
        directories[:] = sorted(directory for directory in directories if directory not in IGNORED_DIRECTORIES)
        if "SKILL.md" in files:
            found.append(Path(current))
    return target, sorted(found, key=lambda item: item.as_posix().lower())


def _check_frontmatter(skill_root: Path, base: Path, text: str, report: SkillReport) -> Frontmatter:
    skill_file = skill_root / "SKILL.md"
    display_file = _relative(skill_file, base)
    frontmatter = parse_frontmatter(text)
    if frontmatter.error:
        report.findings.append(_finding("FM001", frontmatter.error, file=display_file, line=1))
        return frontmatter

    for key, line in frontmatter.duplicates:
        report.findings.append(_finding("FM001", f"Frontmatter field '{key}' is defined more than once.", file=display_file, line=line))

    allowed = {"name", "description"}
    for key in frontmatter.values:
        if key not in allowed:
            report.findings.append(_finding("FM003", f"Unexpected frontmatter field '{key}'.", file=display_file, line=frontmatter.lines.get(key)))

    name = frontmatter.values.get("name", "").strip()
    description = frontmatter.values.get("description", "").strip()
    if not name:
        report.findings.append(_finding("FM002", "Required frontmatter field 'name' is missing or empty.", file=display_file, line=1))
    else:
        report.name = name
        if len(name) >= 64 or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", name):
            report.findings.append(_finding("NAME001", f"'{name}' is not a valid Skill name.", file=display_file, line=frontmatter.lines.get("name")))
        if skill_root.name != name:
            report.findings.append(_finding("NAME002", f"Folder '{skill_root.name}' does not match frontmatter name '{name}'.", file=display_file, line=frontmatter.lines.get("name")))

    if not description:
        report.findings.append(_finding("FM002", "Required frontmatter field 'description' is missing or empty.", file=display_file, line=1))
    else:
        description_line = frontmatter.lines.get("description")
        if re.search(r"(?i)\bTODO\b|\[TODO|complete and informative|replace me", description):
            report.findings.append(_finding("DESC001", "The description still contains template or TODO text.", file=display_file, line=description_line))
        if len(description) < 40:
            report.findings.append(_finding("DESC002", f"Description is only {len(description)} characters; it may not trigger reliably.", file=display_file, line=description_line))
        elif len(description) > 1_024:
            report.findings.append(_finding("DESC002", f"Description is {len(description)} characters; shorten it to reduce always-loaded context.", file=display_file, line=description_line))
        trigger_language = re.search(r"(?i)\b(?:use|invoke|trigger|when|for)\b|(?:用于|使用|当|适合|触发)", description)
        if not trigger_language:
            report.findings.append(_finding("DESC002", "Description may not explain when the Skill should be invoked.", file=display_file, line=description_line))

    body_lines = frontmatter.body.splitlines()
    if not frontmatter.body.strip() or not any(line.lstrip().startswith("#") for line in body_lines):
        report.findings.append(_finding("BODY003", file=display_file, line=frontmatter.body_start_line))
    if len(body_lines) > 500:
        report.findings.append(_finding("BODY002", f"SKILL.md body contains {len(body_lines)} lines.", file=display_file, line=frontmatter.body_start_line))
    for offset, line_text in enumerate(body_lines):
        if re.search(r"(?i)\[TODO|\bTODO\b|replace with the first|structuring this skill", line_text):
            report.findings.append(
                _finding(
                    "BODY001",
                    "Template or TODO text remains in the instructions.",
                    file=display_file,
                    line=frontmatter.body_start_line + offset,
                    snippet=_redact_snippet(line_text),
                )
            )
            break
    return frontmatter


def _markdown_link_target(raw: str) -> str:
    value = raw.strip()
    if value.startswith("<") and ">" in value:
        return value[1 : value.index(">")]
    match = re.match(r"([^\s]+)", value)
    return match.group(1) if match else value


def _check_markdown_links(skill_root: Path, base: Path, report: SkillReport) -> None:
    link_pattern = re.compile(r"!?\[[^\]]*\]\(([^)]+)\)")
    for markdown_file in sorted(skill_root.rglob("*.md")):
        if any(part in IGNORED_DIRECTORIES for part in markdown_file.parts):
            continue
        if not _is_within(markdown_file, skill_root):
            continue
        try:
            text = _read_text(markdown_file)
        except (OSError, UnicodeError) as exc:
            report.findings.append(_finding("SCAN001", f"Could not read Markdown file: {exc}.", file=_relative(markdown_file, base)))
            continue
        for match in link_pattern.finditer(text):
            target = _markdown_link_target(match.group(1))
            if not target or target.startswith("#"):
                continue
            split = urlsplit(target)
            if split.scheme.lower() in {"http", "https", "mailto", "data", "skill"}:
                continue
            line = _line_for_offset(text, match.start())
            decoded_path = unquote(split.path)
            if not decoded_path:
                continue
            if re.match(r"^[A-Za-z]:[\\/]", decoded_path) or decoded_path.startswith(("/", "\\", "~")):
                report.findings.append(_finding("LINK002", f"Absolute local reference '{target}' is not portable.", file=_relative(markdown_file, base), line=line))
                continue
            linked = (markdown_file.parent / decoded_path).resolve(strict=False)
            if not _is_within(linked, skill_root):
                report.findings.append(_finding("LINK003", f"Reference '{target}' resolves outside the Skill directory.", file=_relative(markdown_file, base), line=line))
            elif not linked.exists():
                report.findings.append(_finding("LINK001", f"Reference '{target}' does not exist.", file=_relative(markdown_file, base), line=line))


def _parse_interface_fields(text: str) -> dict[str, tuple[str, int, bool]]:
    fields: dict[str, tuple[str, int, bool]] = {}
    in_interface = False
    for line_number, raw_line in enumerate(text.splitlines(), start=1):
        if not raw_line.strip() or raw_line.lstrip().startswith("#"):
            continue
        indent = len(raw_line) - len(raw_line.lstrip(" "))
        stripped = raw_line.strip()
        if indent == 0:
            in_interface = stripped == "interface:"
            continue
        if not in_interface or indent != 2:
            continue
        match = re.match(r"([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$", stripped)
        if not match:
            continue
        raw_value = match.group(2).strip()
        quoted = len(raw_value) >= 2 and raw_value[0] == raw_value[-1] and raw_value[0] in {"'", '"'}
        fields[match.group(1)] = (_strip_yaml_scalar(raw_value), line_number, quoted)
    return fields


def _check_agent_metadata(skill_root: Path, base: Path, report: SkillReport) -> None:
    metadata_file = skill_root / "agents" / "openai.yaml"
    display_file = _relative(metadata_file, base)
    if not metadata_file.is_file():
        report.findings.append(_finding("AGENT001", file=display_file))
        return
    if not _is_within(metadata_file, skill_root):
        return
    try:
        text = _read_text(metadata_file)
    except (OSError, UnicodeError) as exc:
        report.findings.append(_finding("AGENT001", f"Could not read agents/openai.yaml: {exc}.", file=display_file))
        return
    fields = _parse_interface_fields(text)
    for required in ("display_name", "short_description", "default_prompt"):
        value, line, quoted = fields.get(required, ("", 1, True))
        if not value:
            report.findings.append(_finding("AGENT002", f"interface.{required} is missing or empty.", file=display_file, line=line))
        elif not quoted:
            report.findings.append(_finding("AGENT004", f"interface.{required} should be quoted.", file=display_file, line=line))
    short = fields.get("short_description", ("", 1, True))[0]
    if short and not 25 <= len(short) <= 64:
        report.findings.append(_finding("AGENT002", f"interface.short_description has {len(short)} characters; use 25-64.", file=display_file, line=fields["short_description"][1]))
    default_prompt = fields.get("default_prompt", ("", 1, True))[0]
    if report.name and default_prompt and f"${report.name}" not in default_prompt:
        report.findings.append(_finding("AGENT003", file=display_file, line=fields["default_prompt"][1]))
    for icon_field in ("icon_small", "icon_large"):
        if icon_field not in fields:
            continue
        icon_value, line, _ = fields[icon_field]
        icon_path = (skill_root / icon_value).resolve(strict=False)
        if not _is_within(icon_path, skill_root):
            report.findings.append(_finding("LINK003", f"interface.{icon_field} resolves outside the Skill directory.", file=display_file, line=line))
        elif not icon_path.exists():
            report.findings.append(_finding("LINK001", f"interface.{icon_field} points to missing file '{icon_value}'.", file=display_file, line=line))


def _check_package_hygiene(skill_root: Path, base: Path, report: SkillReport) -> None:
    extraneous = {"README.md", "CHANGELOG.md", "INSTALLATION_GUIDE.md", "QUICK_REFERENCE.md"}
    for filename in sorted(extraneous):
        candidate = skill_root / filename
        if candidate.exists():
            report.findings.append(_finding("PACKAGE001", f"'{filename}' is project documentation inside the Skill folder.", file=_relative(candidate, base)))
    references = skill_root / "references"
    if references.is_dir():
        for reference in sorted(references.rglob("*.md")):
            if not _is_within(reference, skill_root):
                continue
            try:
                lines = _read_text(reference).splitlines()
            except (OSError, UnicodeError):
                continue
            if len(lines) > 100:
                first_section = "\n".join(lines[:40])
                if not re.search(r"(?i)table of contents|contents|目录", first_section):
                    report.findings.append(_finding("REF001", f"Reference contains {len(lines)} lines without an obvious contents section.", file=_relative(reference, base), line=1))


def _iter_scan_files(skill_root: Path) -> Iterable[Path]:
    for current, directories, files in os.walk(skill_root, followlinks=False):
        directories[:] = sorted(directory for directory in directories if directory not in IGNORED_DIRECTORIES)
        for filename in sorted(files):
            path = Path(current) / filename
            if not _is_within(path, skill_root):
                continue
            if path.suffix.lower() in TEXT_EXTENSIONS or "scripts" in path.parts:
                yield path


def _check_symlinks(skill_root: Path, base: Path, report: SkillReport) -> None:
    for current, directories, files in os.walk(skill_root, followlinks=False):
        entries = [Path(current) / name for name in directories + files]
        for entry in entries:
            if entry.is_symlink() and not _is_within(entry.resolve(strict=False), skill_root):
                report.findings.append(_finding("SEC007", f"Symlink resolves outside the Skill: {entry.resolve(strict=False)}.", file=_relative(entry, base)))


def _check_security(skill_root: Path, base: Path, report: SkillReport) -> None:
    seen: set[tuple[str, str, int]] = set()
    for path in _iter_scan_files(skill_root):
        try:
            if path.stat().st_size > MAX_SCANNED_FILE_BYTES:
                report.findings.append(_finding("SCAN001", "Text file exceeds the 1 MB scan limit.", file=_relative(path, base)))
                continue
            raw = path.read_bytes()
            if b"\x00" in raw:
                continue
            text = raw.decode("utf-8-sig")
        except (OSError, UnicodeError) as exc:
            report.findings.append(_finding("SCAN001", f"Could not scan file: {exc}.", file=_relative(path, base)))
            continue
        display_file = _relative(path, base)
        for security_pattern in SECURITY_PATTERNS:
            for match in security_pattern.pattern.finditer(text):
                line = _line_for_offset(text, match.start())
                source_lines = text.splitlines()
                line_text = source_lines[line - 1] if source_lines and line <= len(source_lines) else match.group(0)
                key = (security_pattern.rule_id, display_file, line)
                if key in seen:
                    continue
                seen.add(key)
                report.findings.append(
                    _finding(
                        security_pattern.rule_id,
                        security_pattern.message,
                        file=display_file,
                        line=line,
                        snippet=_redact_snippet(line_text),
                    )
                )


def _scan_skill(skill_root: Path, base: Path, include_security: bool) -> SkillReport:
    report = SkillReport(root=_relative(skill_root, base))
    # Discover escaping symlinks before reading any target-controlled content.
    _check_symlinks(skill_root, base, report)
    skill_file = skill_root / "SKILL.md"
    if not _is_within(skill_file, skill_root):
        report.findings = sorted_findings(report.findings)
        return report
    try:
        text = _read_text(skill_file)
    except (OSError, UnicodeError) as exc:
        report.findings.append(_finding("SKILL001", f"Could not read SKILL.md: {exc}.", file=_relative(skill_file, base)))
        return report
    _check_frontmatter(skill_root, base, text, report)
    _check_markdown_links(skill_root, base, report)
    _check_agent_metadata(skill_root, base, report)
    _check_package_hygiene(skill_root, base, report)
    if include_security:
        _check_security(skill_root, base, report)
    report.findings = sorted_findings(report.findings)
    return report


def scan_path(path: str | os.PathLike[str], include_security: bool = True) -> Report:
    requested = Path(path).expanduser()
    target = requested.resolve(strict=False)
    if not requested.exists():
        skill_report = SkillReport(root=".", discovered=False)
        skill_report.findings.append(_finding("PATH001", f"Path does not exist: {requested}."))
        return Report(target=str(target), skills=[skill_report])

    base, skill_roots = _discover_skills(target)
    if not skill_roots:
        skill_report = SkillReport(root=".", discovered=False)
        skill_report.findings.append(_finding("PATH001"))
        return Report(target=str(target), skills=[skill_report])
    return Report(
        target=str(base),
        skills=[_scan_skill(skill_root, base, include_security) for skill_root in skill_roots],
    )


def sorted_findings(findings: Iterable[Finding]) -> list[Finding]:
    return sorted(
        findings,
        key=lambda item: (
            -SEVERITY_ORDER[item.severity],
            item.file or "",
            item.line or 0,
            item.rule_id,
            item.message,
        ),
    )


def count_findings(findings: Iterable[Finding]) -> dict[str, int]:
    counts = {severity: 0 for severity in ("critical", "error", "warning", "info")}
    for finding in findings:
        counts[finding.severity] += 1
    return counts


def render_text(report: Report) -> str:
    summary = report.summary
    lines = [
        f"Agent Skill Doctor {report.version}",
        f"Target: {report.target}",
        (
            f"Skills: {summary['skills']} | critical: {summary['critical']} | "
            f"error: {summary['error']} | warning: {summary['warning']} | info: {summary['info']}"
        ),
    ]
    for skill in report.skills:
        label = skill.name or "unknown-skill"
        lines.append("")
        lines.append(f"{label} ({skill.root})")
        if not skill.findings:
            lines.append("  PASS No findings.")
            continue
        for finding in sorted_findings(skill.findings):
            location = finding.file or skill.root
            if finding.line:
                location += f":{finding.line}"
            lines.append(f"  [{finding.severity.upper()}] {finding.rule_id} {location}")
            lines.append(f"    {finding.message}")
            if finding.snippet:
                lines.append(f"    > {finding.snippet}")
            if finding.remediation:
                lines.append(f"    Fix: {finding.remediation}")
    return "\n".join(lines) + "\n"


def render_json(report: Report) -> str:
    return json.dumps(report.to_dict(), ensure_ascii=False, indent=2) + "\n"


def render_sarif(report: Report) -> str:
    active_rule_ids = sorted({finding.rule_id for finding in report.findings})
    rules = [
        {
            "id": rule_id,
            "name": RULES[rule_id].title.replace(" ", ""),
            "shortDescription": {"text": RULES[rule_id].title},
            "help": {"text": RULES[rule_id].remediation},
            "properties": {"defaultSeverity": RULES[rule_id].severity},
        }
        for rule_id in active_rule_ids
    ]
    results: list[dict[str, object]] = []
    for finding in sorted_findings(report.findings):
        result: dict[str, object] = {
            "ruleId": finding.rule_id,
            "level": "error" if finding.severity in {"critical", "error"} else "warning" if finding.severity == "warning" else "note",
            "message": {"text": finding.message},
            "properties": {"severity": finding.severity, "remediation": finding.remediation or ""},
        }
        if finding.file:
            region: dict[str, int] = {}
            if finding.line:
                region["startLine"] = finding.line
            location: dict[str, object] = {"physicalLocation": {"artifactLocation": {"uri": finding.file}}}
            if region:
                location["physicalLocation"]["region"] = region  # type: ignore[index]
            result["locations"] = [location]
        results.append(result)
    payload = {
        "$schema": "https://json.schemastore.org/sarif-2.1.0.json",
        "version": "2.1.0",
        "runs": [
            {
                "tool": {
                    "driver": {
                        "name": "Agent Skill Doctor",
                        "version": report.version,
                        "rules": rules,
                    }
                },
                "results": results,
            }
        ],
    }
    return json.dumps(payload, ensure_ascii=False, indent=2) + "\n"


def should_fail(report: Report, fail_on: str) -> bool:
    if fail_on == "never":
        return False
    threshold = SEVERITY_ORDER[fail_on]
    return any(SEVERITY_ORDER[finding.severity] >= threshold for finding in report.findings)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="skill-doctor",
        description="Statically audit Agent Skills without executing target code.",
    )
    parser.add_argument("path", help="Skill directory, SKILL.md, or repository to scan")
    parser.add_argument("--format", choices=("text", "json", "sarif"), default="text", dest="output_format")
    parser.add_argument("--output", help="Write the report to this file instead of stdout")
    parser.add_argument("--fail-on", choices=("error", "warning", "critical", "never"), default="error")
    parser.add_argument("--no-security", action="store_true", help="Skip static security rules")
    parser.add_argument("--version", action="version", version=f"%(prog)s {VERSION}")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    report = scan_path(args.path, include_security=not args.no_security)
    rendered = {
        "text": render_text,
        "json": render_json,
        "sarif": render_sarif,
    }[args.output_format](report)
    if args.output:
        output_path = Path(args.output).expanduser()
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(rendered, encoding="utf-8")
    else:
        sys.stdout.write(rendered)
    return 1 if should_fail(report, args.fail_on) else 0


if __name__ == "__main__":
    raise SystemExit(main())
