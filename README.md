# Skill Atlas

Every agent skill in a repository, or in every repository of an organization: `./skill-atlas scan`
finds each `SKILL.md` and prints its name, description and link.

```console
$ npm ci
$ ./skill-atlas scan https://github.com/JetBrains/kotlin
JetBrains/kotlin · 6 skills
…
build-tools-bump-gradle-api — Bumps the Gradle API version that Kotlin Gradle plugins are compiled against in the Kotlin compiler repository.
  https://github.com/JetBrains/kotlin/blob/5ab6270ab772d113e8ad52ebfcaa0109c522ae00/.claude/skills/build-tools-bump-gradle-api/SKILL.md
…
```

`./skill-atlas scan https://github.com/JetBrains` scans every repository of the organization; that
needs `GITHUB_TOKEN` (code search).

Set `GITHUB_TOKEN` for a higher GitHub rate limit, for the CLI and for `npm run serve` (the web view). `npm test` runs the tests; `npm run record` records
again what GitHub answers for the repositories they scan end to end ([tests/recordings/](tests/recordings/)),
and `npm run results` stores again what the CLI prints for them ([tests/results/](tests/results/)). CI fails
when a commit changes what it prints and the stored results were not updated with it.

- [spec/](spec/): what it does. [AGENTS.md](AGENTS.md): the definition of done.
- [fixture/](fixture/README.md): a small repository for the tests.
- [.claude/skills/review/](.claude/skills/review/SKILL.md): `/review`, the review checklist for a change.
- [.claude/skills/record-demo/](.claude/skills/record-demo/SKILL.md): `/record-demo`, a video of the web view in [demo/](demo/).
