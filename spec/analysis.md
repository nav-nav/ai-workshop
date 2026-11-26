# Repository analysis
## Input
A **GitHub repository** URL, a **GitHub organization** URL (`https://github.com/<owner>`, a user works too), or a local directory
## Output
Every `SKILL.md`: **name**, **description**, **link**; for an organization, grouped by **repository**
## Architecture
Core: fetch → find → parse. CLI: a *thin client*.
Skill: id = `repo:path`, name, description, commit
## Details
- **GitHub API**, no clone; *under 5 s* for intellij-community
- The name: front matter, else the directory
- The link pins the *scanned commit*
- Malformed front matter → a *warning*, the scan goes on
- Unreachable repository → a clear message, exit code 1
- GitHub asks to wait (`Retry-After`, or a used-up limit that resets within *2 minutes*) → the scan waits and asks again, up to 10 times; a longer wait, or none given → the rate limit message
## Organizations
- **One code search** over all its repositories: needs `GITHUB_TOKEN`; without it → a clear message, exit code 1, *no request*
- Each repository with a `SKILL.md` is scanned as above, its links pinned to *its own* default branch's commit; the others (a lowercase `skill.md`) are *left out*
- Unknown organization or user → a clear message, exit code 1
- Code search lists at most *1000 files*: more → a warning; a search that timed out → a warning
- Code search allows only a few requests a minute: an organization with several pages of results (JetBrains: 6) waits for GitHub between them
- A repository's warnings start with its id
## Checked on
Recorded GitHub answers, both with and without a token (`npm run record` records them again):
- **JetBrains/MPS**: 43 skills, *copies* in `.claude/skills` and a plugin; its tree is too large → a warning
- **JetBrains/android**: *no skills*; a lowercase `skill.md` is not one
- **JetBrains/koog**: skills *outside* the skill roots, on a non-`main` default branch
- **Kotlin** (organization): 30 skills in 4 repositories, through code search; `Kotlin/KmpTestData` has only a lowercase `skill.md`
What the CLI prints for each is *stored* in `tests/results/`; CI compares it on every commit.
