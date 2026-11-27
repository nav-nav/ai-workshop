// Integration tests for the issue-triage skill's Slack helper, with Slack's Web API stubbed:
// the helper runs as a child process with a preloaded module that replaces fetch.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';
import { execFile } from 'node:child_process';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const HELPER = resolve(ROOT, '.claude/skills/issue-triage/slack.ts');

// Answers each Slack call from SLACK_STUB_RESPONSES (a JSON array, one body per call; the last one
// repeats) and appends each request to SLACK_STUB_LOG.
const STUB = `
import { appendFileSync, readFileSync } from 'node:fs';
const responses = JSON.parse(readFileSync(process.env.SLACK_STUB_RESPONSES, 'utf8'));
let call = 0;
globalThis.fetch = async (url, init = {}) => {
  appendFileSync(process.env.SLACK_STUB_LOG, JSON.stringify({ url: String(url), method: init.method ?? 'GET', body: init.body ?? null }) + '\\n');
  const body = responses[Math.min(call++, responses.length - 1)];
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
};
`;

const QUESTION = { ts: '1764237479.000100', text: 'Should it be fixed?', bot_id: 'B1' };

let dir: string;
let stub: string;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'issue-triage-slack-'));
  stub = join(dir, 'stub.mjs');
  await writeFile(stub, STUB);
});

after(async () => {
  await rm(dir, { recursive: true, force: true });
});

let runs = 0;

type Result = { code: number; stdout: string; stderr: string; requests: { url: string; method: string; body: string | null }[] };

function run(responses: unknown[], ...args: string[]): Promise<Result> {
  return runWith({ responses, args });
}

// Runs the helper with `args` and `stdin`, or, with `script`, runs that bash script, in which
// the shell function `slack` runs the helper (node with the stub preloaded) with its arguments.
async function runWith({ responses, args = [], stdin = '', script }:
  { responses: unknown[]; args?: string[]; stdin?: string; script?: string }): Promise<Result> {
  const id = runs++;
  const responsesFile = join(dir, `responses-${id}.json`);
  const log = join(dir, `log-${id}.jsonl`);
  await writeFile(responsesFile, JSON.stringify(responses));
  await writeFile(log, '');
  const helper = [process.execPath, '--import', pathToFileURL(stub).href, HELPER];
  const [file, argv] = script === undefined ? [helper[0], [...helper.slice(1), ...args]] : ['bash', ['-c', 'slack() { "$NODE" --import "$STUB_URL" "$HELPER_PATH" "$@"; }\n' + script]];
  const result = await new Promise<{ code: number; stdout: string; stderr: string }>((done) => {
    const child = execFile(file, argv, {
      timeout: 30_000,
      env: {
        ...process.env, SLACK_BOT_TOKEN: 'xoxb-test', SLACK_STUB_RESPONSES: responsesFile, SLACK_STUB_LOG: log,
        NODE: helper[0], STUB_URL: helper[2], HELPER_PATH: helper[3],
      },
    }, (error, stdout, stderr) => {
      done({ code: error && 'code' in error ? (error.code as number) : 0, stdout, stderr });
    });
    child.stdin!.end(stdin);
  });
  const requests = (await readFile(log, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line));
  return { ...result, requests };
}

function thread(...messages: object[]) {
  return { ok: true, messages: [QUESTION, ...messages] };
}

test('ask posts the question from stdin to the channel and prints its ts', async () => {
  const { code, stdout, requests } = await runWith({ responses: [{ ok: true, ts: QUESTION.ts }], args: ['ask'], stdin: 'Should it be fixed?\n' });
  assert.equal(code, 0);
  assert.equal(stdout.trim(), QUESTION.ts);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://slack.com/api/chat.postMessage');
  assert.equal(requests[0].method, 'POST');
  assert.deepEqual(JSON.parse(requests[0].body!), { channel: 'C0CMJCT120L', text: 'Should it be fixed?' });
});

test('reply posts the message from stdin in the thread and prints the reply ts', async () => {
  const { code, stdout, requests } = await runWith({ responses: [{ ok: true, ts: '1764237600.000200' }],
    args: ['reply', '--ts', QUESTION.ts], stdin: 'Version 0.1.0\n' });
  assert.equal(code, 0);
  assert.equal(stdout.trim(), '1764237600.000200');
  assert.deepEqual(JSON.parse(requests[0].body!), { channel: 'C0CMJCT120L', thread_ts: QUESTION.ts, text: 'Version 0.1.0' });
});

// Text quoted from an issue title or a reply: shell syntax that must be posted, not run.
const HOSTILE = 'Issue #7 reproduces: "`touch PWNED` hangs" $(touch PWNED) $SLACK_BOT_TOKEN \\ \'q\'\nEOF\nShould it be fixed?';

test('ask and reply post text with backticks, $( and quotes from a quoted heredoc unchanged', async () => {
  for (const [command, ts] of [['ask', ''], ['reply', ` --ts ${QUESTION.ts}`]]) {
    const cwd = await mkdtemp(join(dir, 'heredoc-'));
    const script = `cd '${cwd}'\nslack ${command}${ts} <<'SLACK_MESSAGE'\n${HOSTILE}\nSLACK_MESSAGE\n`;
    const { code, requests } = await runWith({ responses: [{ ok: true, ts: QUESTION.ts }], script });
    assert.equal(code, 0);
    assert.equal(JSON.parse(requests[0].body!).text, HOSTILE);
    await assert.rejects(readFile(join(cwd, 'PWNED')), { code: 'ENOENT' });
  }
});

test('ask posts a multi-line message from stdin unchanged', async () => {
  const { code, requests } = await runWith({ responses: [{ ok: true, ts: QUESTION.ts }], args: ['ask'], stdin: HOSTILE + '\n' });
  assert.equal(code, 0);
  assert.equal(JSON.parse(requests[0].body!).text, HOSTILE);
});

test('ask with an empty stdin exits 1 without posting', async () => {
  const { code, stderr, requests } = await runWith({ responses: [{ ok: true, ts: QUESTION.ts }], args: ['ask'], stdin: '' });
  assert.equal(code, 1);
  assert.match(stderr, /ask needs a message on stdin/);
  assert.equal(requests.length, 0);
});

test('wait prints the human replies with their ts and ignores the question and bot replies', async () => {
  const { code, stdout, requests } = await run([thread(
    { ts: '1764237500.000001', user: 'U1', text: 'which version?' },
    { ts: '1764237550.000001', bot_id: 'B1', text: 'Version 0.1.0' },
  )], 'wait', '--ts', QUESTION.ts, '--timeout', '0', '--interval', '0');
  assert.equal(code, 0);
  assert.equal(stdout, '1764237500.000001 U1: which version?\n');
  const url = new URL(requests[0].url);
  assert.equal(url.pathname, '/api/conversations.replies');
  assert.equal(url.searchParams.get('channel'), 'C0CMJCT120L');
  assert.equal(url.searchParams.get('ts'), QUESTION.ts);
});

test('wait --after skips replies already read and returns the later one', async () => {
  const { code, stdout } = await run([thread(
    { ts: '1764237500.000001', user: 'U1', text: 'which version?' },
    { ts: '1764237550.000001', bot_id: 'B1', text: 'Version 0.1.0' },
    { ts: '1764237600.000001', user: 'U1', text: 'yes' },
  )], 'wait', '--ts', QUESTION.ts, '--after', '1764237500.000001', '--timeout', '0', '--interval', '0');
  assert.equal(code, 0);
  assert.equal(stdout, '1764237600.000001 U1: yes\n');
});

test('wait --after compares ts exactly, down to the microsecond', async () => {
  const { code, stdout } = await run([thread(
    { ts: '1764237500.999999', user: 'U1', text: 'read' },
    { ts: '1764237501.000000', user: 'U2', text: 'new' },
  )], 'wait', '--ts', QUESTION.ts, '--after', '1764237500.999999', '--timeout', '0', '--interval', '0');
  assert.equal(code, 0);
  assert.equal(stdout, '1764237501.000000 U2: new\n');
});

test('wait keeps polling until a new human reply arrives', async () => {
  const { code, stdout, requests } = await run([
    thread(),
    thread({ ts: '1764237550.000001', bot_id: 'B1', text: 'still waiting' }),
    thread({ ts: '1764237550.000001', bot_id: 'B1', text: 'still waiting' }, { ts: '1764237600.000001', user: 'U2', text: 'fix it' }),
  ], 'wait', '--ts', QUESTION.ts, '--timeout', '1', '--interval', '0');
  assert.equal(code, 0);
  assert.equal(stdout, '1764237600.000001 U2: fix it\n');
  assert.equal(requests.length, 3);
});

test('wait exits 2 when no new human reply arrives before the timeout', async () => {
  const { code, stdout, stderr } = await run([thread(
    { ts: '1764237500.000001', user: 'U1', text: 'which version?' },
    { ts: '1764237550.000001', bot_id: 'B1', text: 'Version 0.1.0' },
  )], 'wait', '--ts', QUESTION.ts, '--after', '1764237500.000001', '--timeout', '0', '--interval', '0');
  assert.equal(code, 2);
  assert.equal(stdout, '');
  assert.match(stderr, /No new reply in the thread after 0 minutes/);
});

test('a Slack error exits 1 with the error', async () => {
  const { code, stderr } = await run([{ ok: false, error: 'thread_not_found' }],
    'wait', '--ts', QUESTION.ts, '--timeout', '0', '--interval', '0');
  assert.equal(code, 1);
  assert.match(stderr, /Slack conversations.replies failed: thread_not_found/);
});
