#!/usr/bin/env node
// The Node client: a GitHub repository, or an organization's or user's repositories, through the
// GitHub API, or a local directory; stdout and stderr. Nothing is stored.
import { spawn } from 'node:child_process';
import { run } from './commands.ts';
import { AtlasError } from './core/errors.ts';
import { isGitHubUrl, openGitHubUrl } from './core/github.ts';
import { openDirectory } from './local.ts';

const token = process.env.GITHUB_TOKEN || undefined;

function ask(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('claude', ['-p'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data: Buffer) => { stdout += data; });
    child.stderr.on('data', (data: Buffer) => { stderr += data; });
    child.on('error', () => reject(new AtlasError('claude is not installed; install it from https://claude.ai/download')));
    child.on('close', (code) => {
      if (code !== 0) reject(new AtlasError(`claude exited with code ${code}${stderr ? `: ${stderr.trim()}` : ''}`));
      else resolve(stdout);
    });
    child.stdin.write(prompt);
    child.stdin.end();
  });
}

process.exitCode = await run(process.argv.slice(2), {
  open: (input) => (isGitHubUrl(input) ? openGitHubUrl(input, { fetch, token }) : openDirectory(input)),
  print: (text) => console.log(text),
  error: (text) => console.error(text),
  ask,
});
