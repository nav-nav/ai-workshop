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
