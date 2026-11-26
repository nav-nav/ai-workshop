# Repository analysis
## Input
A **GitHub repository** URL, or a local directory
## Output
Every `SKILL.md`: **name**, **description**, **link**
## Architecture
Core: fetch → find → parse. CLI: a *thin client*.
Skill: id = `repo:path`, name, description, commit
## Details
- **GitHub API**, no clone; *under 5 s* for intellij-community
- The name: front matter, else the directory
- The link pins the *scanned commit*
- Malformed front matter → a *warning*, the scan goes on
- Unreachable repository → a clear message, exit code 1
## Checked on
Recorded GitHub answers, both with and without a token (`npm run record` records them again):
- **JetBrains/MPS**: 43 skills, *copies* in `.claude/skills` and a plugin; its tree is too large → a warning
- **JetBrains/android**: *no skills*; a lowercase `skill.md` is not one
- **JetBrains/koog**: skills *outside* the skill roots, on a non-`main` default branch
What the CLI prints for each is *stored* in `tests/results/`; CI compares it on every commit.
