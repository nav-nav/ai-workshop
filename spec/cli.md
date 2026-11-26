# Command line
`./skill-atlas scan <GitHub URL | directory>`: a repository, or an organization (`https://github.com/<owner>`)
Prints the result **at once**; *nothing is stored*.
`GITHUB_TOKEN`, optional: a higher GitHub rate limit. Required for an organization.
## Output
```
JetBrains/kotlin · 6 skills
build-tools-bump-gradle-api — Bumps the Gradle API…
  https://github.com/JetBrains/kotlin/blob/<commit>/…
```
For an organization: a header, then each repository as above, after a blank line, sorted by **id**:
```
JetBrains · 357 skills in 35 repositories

JetBrains/Exposed · 2 skills
…
```
- Sorted by **name**; the description's *first sentence*
- `also in <paths>` for copies; warnings go to *stderr*
- While GitHub asks to wait: `GitHub asks to wait <n> s (rate limit); waiting…` on *stderr*
