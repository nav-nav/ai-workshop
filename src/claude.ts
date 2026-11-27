// Asks `claude -p` (or another command, in tests) a question on stdin and returns its answer from stdout.
import { spawn } from 'node:child_process';
import { AtlasError } from './core/errors.ts';

export function askClaude(prompt: string, command = 'claude', args = ['-p']): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data: Buffer) => { stdout += data; });
    child.stderr.on('data', (data: Buffer) => { stderr += data; });
    child.on('error', () => reject(new AtlasError('claude is not installed; install it from https://claude.ai/download')));
    child.on('close', (code) => {
      if (code !== 0) reject(new AtlasError(`claude exited with code ${code}${stderr ? `: ${stderr.trim()}` : ''}`));
      else resolve(stdout);
    });
    // claude may exit before it reads the prompt; the close handler then reports its exit code and stderr.
    child.stdin.on('error', () => {});
    child.stdin.write(prompt);
    child.stdin.end();
  });
}
