#!/usr/bin/env node
// The Node client: a GitHub repository, or an organization's or user's repositories, through the
// GitHub API, or a local directory; stdout and stderr. Nothing is stored.
import { run } from './commands.ts';
import { askClaude } from './claude.ts';
import { isGitHubUrl, openGitHubUrl } from './core/github.ts';
import { openDirectory } from './local.ts';

const token = process.env.GITHUB_TOKEN || undefined;

process.exitCode = await run(process.argv.slice(2), {
  open: (input) => (isGitHubUrl(input) ? openGitHubUrl(input, { fetch, token }) : openDirectory(input)),
  print: (text) => console.log(text),
  error: (text) => console.error(text),
  ask: (prompt) => askClaude(prompt),
});
