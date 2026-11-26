#!/usr/bin/env node
// The Node client: a GitHub repository or organization through the GitHub API, or a local
// directory; stdout and stderr. Nothing is stored.
import { run } from './commands.ts';
import { openGitHub, openGitHubOrganization, parseGitHubOrganizationUrl, parseGitHubUrl } from './core/github.ts';
import { openDirectory } from './local.ts';

const token = process.env.GITHUB_TOKEN || undefined;
/** GitHub asked to wait: say so, as a scan can stand still for a minute. */
const wait = (seconds: number) => {
  console.error(`GitHub asks to wait ${seconds} s (rate limit); waiting…`);
  return new Promise<void>((resolve) => setTimeout(resolve, seconds * 1000));
};

process.exitCode = await run(process.argv.slice(2), {
  open: (input) => {
    if (parseGitHubUrl(input)) return openGitHub(input, { fetch, token, wait });
    if (parseGitHubOrganizationUrl(input)) return openGitHubOrganization(input, { fetch, token, wait });
    return openDirectory(input);
  },
  print: (text) => console.log(text),
  error: (text) => console.error(text),
});
