# Napkin runbook

Rules that keep coming up here. Reprioritise on every read, keep at most 10 per category, and drop what no longer matters.

## Execution & validation
1. **[2026-12-23] Page addresses use dashes**
   Do instead: open `#edit-<id>`, `#lines-<id>` and `#train-<id>`. An unknown address quietly shows the home page, so a test can pass without testing anything.
2. **[2026-12-23] Tests need the file names spelled out**
   Do instead: run `node --test tests/*.test.js`, not `node --test tests/`.

## Domain behaviour guardrails
1. **[2026-12-23] Everything the user made is only in their browser**
   Do instead: read old saved data before changing its shape, and keep a copy of anything unreadable.
