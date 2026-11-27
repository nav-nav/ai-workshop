# Repository analysis
## Input
A **GitHub repository** URL, a GitHub **organization or user** URL (`https://github.com/<owner>`), or a local directory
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
- GitHub not answering (a network error such as a connection reset, including one while the body is read after the headers arrived) or answering 502, 503 or 504 → the request is *tried again*, twice, after 0.25 s and 1 s; still failing → as unreachable. Other statuses, 500 included, are not tried again; any 5xx is unreachable as well
## Organization or user
`https://github.com/<owner>`, with or without the scheme or a trailing slash: every repository of the owner that has a `SKILL.md`, each scanned as a repository is.
- Needs **`GITHUB_TOKEN`**: one *code search* across the owner (`org:` or `user:`) finds every `SKILL.md`. Without a token there is no code search, and listing hundreds of trees is far beyond the anonymous rate limit, so the scan is *refused before any request*, with a clear message, exit code 1
- Only repositories with a file named exactly `SKILL.md` are resolved to their default branch's commit; each skill's link pins *its own repository's* commit
- Repositories sorted by name, case-insensitive
- Code search returns at most *1000 results*; more → a warning that some skills may be missing
- A repository code search finds but GitHub no longer has → a warning, the others are scanned
- A repository GitHub cannot be reached for, after the retries, when resolving it or reading one of its `SKILL.md` files → a warning (`<repo>: <the message>; skipped`), the others are scanned, exit code 0 (issue #30). The rate limit or a rejected token still stops the whole scan: every other repository would fail the same way
- Unknown owner → a clear message, exit code 1
## Checked on
Recorded GitHub answers, both with and without a token (`npm run record` records them again):
- **JetBrains/MPS**: 43 skills, *copies* in `.claude/skills` and a plugin; its tree is too large → a warning
- **JetBrains/android**: *no skills*; a lowercase `skill.md` is not one
- **JetBrains/koog**: skills *outside* the skill roots, on a non-`main` default branch
- **Kotlin** (an organization, with a token only): 30 skills in 4 repositories, each on its own default branch; `Kotlin/KmpTestData`, whose only match is a lowercase `skill.md`, is neither resolved nor listed
What the CLI prints for each is *stored* in `tests/results/`; CI compares it on every commit.
