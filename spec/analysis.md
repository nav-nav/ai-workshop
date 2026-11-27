# Repository analysis
## Input
A **GitHub repository** URL, a GitHub **organization or user** URL (`https://github.com/<owner>`), or a local directory
- A repository URL is `https://github.com/<owner>/<repo>`, with or without the scheme, `www.` or `.git`; whatever GitHub's address bar adds after it is ignored: a further path (`/tree/<branch>`, `/blob/<branch>/README.md`, `/pulls`, `/issues`), a `?query` or a `#fragment` (`#readme`). The repository is scanned on its *default branch* even from `/tree/<branch>` (issue #39)
- An owner URL likewise ignores a `?query` (`?tab=repositories`) or a `#fragment`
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
- With **`GITHUB_TOKEN`**, every request carries it, the raw `SKILL.md` reads too: a *private* repository the token can see is scanned like a public one; without the token its raw files are a 404 (issue #33)
## Organization or user
`https://github.com/<owner>`, with or without the scheme or a trailing slash: every repository of the owner that has a `SKILL.md`, each scanned as a repository is.
- Needs **`GITHUB_TOKEN`**: one *code search* across the owner (`org:` or `user:`) finds every `SKILL.md`. Without a token there is no code search, and listing hundreds of trees is far beyond the anonymous rate limit, so the scan is *refused before any request*, with a clear message, exit code 1
- Only repositories with a file named exactly `SKILL.md` are resolved to their default branch's commit; each skill's link pins *its own repository's* commit
- Repositories sorted by name, case-insensitive
- Code search returns at most *1000 results*; more → a warning that some skills may be missing
- A repository code search finds but GitHub no longer has → a warning, the others are scanned
- Unknown owner → a clear message, exit code 1
## Clustering
`cluster` scans the same way `scan` does, then sends every skill's **name** and **description** to `claude -p`, which groups them by domain or purpose. The prompt asks for a JSON array of `{"cluster": "Group Name", "skills": ["name", …]}`; each skill appears in exactly one cluster.
- An organization or user: skills from all repositories are clustered together
- No skills → no clustering, just the count
- Each skill is sent under a *key* Claude answers with: its name; if another skill has the same name (the same skill in several repositories of an organization) `<repo>/<name>`; if that repeats too, its id `repo:path`
- Claude's response is parsed as JSON; a response that is not valid JSON, even one that looks like an array → a clear message, exit code 1
- The answer is checked against the scanned skills, so each skill is in exactly one cluster; each fix is a warning:
  - A key that is not a scanned skill (invented or misspelled) → dropped
  - A skill in more than one cluster → kept in the first
  - Skills left out → listed under an `Other` cluster
  - A cluster left empty → dropped
## Checked on
Recorded GitHub answers, both with and without a token (`npm run record` records them again):
- **JetBrains/MPS**: 43 skills, *copies* in `.claude/skills` and a plugin; its tree is too large → a warning
- **JetBrains/android**: *no skills*; a lowercase `skill.md` is not one
- **JetBrains/koog**: skills *outside* the skill roots, on a non-`main` default branch
- **Kotlin** (an organization, with a token only): 30 skills in 4 repositories, each on its own default branch; `Kotlin/KmpTestData`, whose only match is a lowercase `skill.md`, is neither resolved nor listed
What the CLI prints for each is *stored* in `tests/results/`; CI compares it on every commit.
