# Command line
`./skill-atlas scan <GitHub URL | directory>`: a repository, or an organization's or user's repositories
Prints the result **at once**; *nothing is stored*.
`GITHUB_TOKEN`, optional: a higher GitHub rate limit. *Required* for an organization or user.
## Output
```
JetBrains/kotlin · 6 skills
build-tools-bump-gradle-api — Bumps the Gradle API…
  https://github.com/JetBrains/kotlin/blob/<commit>/…
```
- Sorted by **name**; the description's *first sentence*
- `also in <paths>` for copies; warnings go to *stderr*
## Organization or user
```
Kotlin · 4 repositories · 30 skills

Kotlin/dataframe · 1 skill
operation-website-documentation — Write or update…
  https://github.com/Kotlin/dataframe/blob/<commit>/…

Kotlin/kotlin-agent-skills · 10 skills
…
```
- The owner, the number of repositories and of skills; then each repository, after a blank line, as its own scan prints it
- A repository's warnings start with its name: `warning: Kotlin/multik: <path>: …`
## Cluster
`./skill-atlas cluster <GitHub URL | directory>`: scans, then groups the skills with `claude -p`
### Output
```
JetBrains/kotlin · 6 skills · 2 clusters

Build & Release
  build-tools-bump-gradle-api — Bumps the Gradle API…
  release-checklist — Follows the release checklist…

Code Quality
  code-style — Follow the project's code style.
```
- The repository or owner, the skill count and the cluster count; then each cluster after a blank line: the cluster name, then each skill indented with two spaces, with the description's *first sentence*
- No link: the reader already knows the repository
### Organization or user
```
Kotlin · 30 skills · 3 clusters

Build & Release
  build-tools-bump-gradle-api — Bumps the Gradle API…
  …
```
- Skills from all repositories clustered together
- A skill whose name another repository's skill shares is shown as `<repo>/<name>`, for example `Kotlin/a/deploy`
- Warnings about Claude's answer: `warning: claude left out deploy, testing; listed under Other`
- No skills → `<id> · 0 skills`, no clustering
- `claude` not installed → `claude is not installed; install it from https://claude.ai/download`, exit code 1
- `claude` fails → `claude exited with code <N>: <its stderr>`, exit code 1, even when it exits before reading the prompt
