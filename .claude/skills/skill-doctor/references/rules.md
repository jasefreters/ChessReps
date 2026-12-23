# Rule catalog

## Structure and metadata

| Prefix | Checks |
| --- | --- |
| `PATH` / `SKILL` | Target discovery and readable `SKILL.md` |
| `FM` | Frontmatter delimiters, required fields, duplicate or unexpected keys |
| `NAME` | Lowercase hyphenated names and folder-name agreement |
| `DESC` | Placeholder, underspecified, or excessively long descriptions |
| `BODY` | Missing instructions, template remnants, or bodies over 500 lines |
| `AGENT` | Presence and completeness of `agents/openai.yaml` interface metadata |
| `PACKAGE` / `REF` | Skill-folder hygiene and long-reference navigation |

## References

| Rule | Severity | Meaning |
| --- | --- | --- |
| `LINK001` | error | A relative Markdown or icon reference does not exist. |
| `LINK002` | warning | A local absolute path makes the Skill non-portable. |
| `LINK003` | error | A bundled reference resolves outside the Skill directory. |

## Security

| Rule | Severity | Meaning |
| --- | --- | --- |
| `SEC001` | critical | Remote content is sent directly to an interpreter without an inspection or integrity boundary. |
| `SEC002` | error | A recursive deletion, destructive Git operation, disk formatting, or raw device write is present. |
| `SEC003` | warning | An instruction or script reads, copies, or prints a common secret-bearing path. |
| `SEC004` | warning | Dynamic code or shell execution is present and requires manual input-flow review. |
| `SEC005` | info | Outbound network behavior should be documented and constrained. |
| `SEC006` | warning | Encoded or obfuscated execution reduces auditability. |
| `SEC007` | error | A symbolic link resolves outside the Skill directory. |

`SCAN001` reports text resources that cannot be safely decoded or exceed the one-megabyte static scan limit.

## Interpretation limits

- Treat findings as review leads, not proof of malicious intent.
- Inspect the surrounding workflow before accepting dynamic execution or destructive commands.
- Require explicit destinations and data-flow documentation for networked Skills.
- Prefer narrow paths, dry runs, argument arrays, pinned downloads, and integrity verification.
- Combine this static audit with sandboxed forward tests before trusting a complex third-party Skill.
