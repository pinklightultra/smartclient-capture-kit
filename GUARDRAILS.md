# Guardrails (Tool-Agnostic)

These rules apply to every skill and agent interaction across the pinklightultra portfolio.

**Core Rules**
- Default to read-only unless the user explicitly confirms a write after seeing a diff.
- Gate every write with: dry-run → show diff → explicit confirmation → verify result.
- Use real parsers for JSON, HTML, YAML, ADF. Never guess.
- Never output credentials, tokens, PII, PHI, internal paths, or secrets.
- Resolve all paths, keys, and configuration from `config.yml` when present.

**Error Handling**
- Degrade gracefully: record skips and continue.
- Distinguish `NOT VERIFIED (NO ACCESS)`, `NO KB SOURCE`, `NO SIGNAL`, and clean results.
- Hard stop instead of fabricating data or using `[CONFIRM]` placeholders.

**Output**
- Follow the exact fenced templates where specified.
- Make reports diffable across runs.

These guardrails are written to be portable across any agent (Claude Code, OpenCode, Grok, Cursor, etc.).
