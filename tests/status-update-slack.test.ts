// Integration tests for the status-update skill's Slack helper, with Slack's Web API stubbed:
// the helper runs as a child process with a preloaded module that replaces fetch.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after, before, test } from 'node:test';
import { execFile } from 'node:child_process';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const HELPER = resolve(ROOT, '.claude/skills/status-update/slack.ts');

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

let dir: string;
let stub: string;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'status-update-slack-'));
  stub = join(dir, 'stub.mjs');
  await writeFile(stub, STUB);
});

after(async () => {
  await rm(dir, { recursive: true, force: true });
});

let runs = 0;

async function run(responses: unknown[], ...args: string[]):
  Promise<{ code: number; stdout: string; stderr: string; requests: { url: string; method: string; body: string | null }[] }> {
  const id = runs++;
  const responsesFile = join(dir, `responses-${id}.json`);
  const log = join(dir, `log-${id}.jsonl`);
  await writeFile(responsesFile, JSON.stringify(responses));
  await writeFile(log, '');
  const result = await new Promise<{ code: number; stdout: string; stderr: string }>((done) => {
    execFile(process.execPath, ['--import', pathToFileURL(stub).href, HELPER, ...args], {
      timeout: 30_000,
      env: { ...process.env, SLACK_BOT_TOKEN: 'xoxb-test', SLACK_STUB_RESPONSES: responsesFile, SLACK_STUB_LOG: log },
    }, (error, stdout, stderr) => {
      done({ code: error && 'code' in error ? (error.code as number) : 0, stdout, stderr });
    });
  });
  const requests = (await readFile(log, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line));
  return { ...result, requests };
}

const REPO = 'nav-nav/ai-workshop';
const SINCE = '2026-11-20T09:00:00Z';
const UNTIL = '2026-11-27T12:00:00Z';

async function list(name: string, text: string): Promise<string> {
  const file = join(dir, name);
  await writeFile(file, text);
  return file;
}

function posted(request: { body: string | null }) {
  return JSON.parse(request.body!);
}

test('last prints the end of the newest status update for the repository', async () => {
  const { code, stdout, requests } = await run([{ ok: true, has_more: false, messages: [
    { ts: '1795779555.000001', bot_id: 'B1', text: 'Issue #35 reproduces: …' },
    { ts: '1795779500.000001', user: 'U1', text: `*Status update* for ${REPO}: 2026-11-26T00:00:00Z to 2026-11-27T10:00:00Z` },
    { ts: '1795779400.000001', bot_id: 'B1', text: '*Status update* for other/repo: 2026-11-26T00:00:00Z to 2026-11-27T09:30:00Z' },
    { ts: '1795779300.000001', bot_id: 'B1', text: `*Status update* for ${REPO}: 2026-11-20T09:00:00Z to 2026-11-27T09:00:00Z\n:white_check_mark: Merged …` },
    { ts: '1795779200.000001', bot_id: 'B1', text: `*Status update* for ${REPO}: 2026-11-13T09:00:00Z to 2026-11-20T09:00:00Z` },
  ] }], 'last', '--repo', REPO);
  assert.equal(code, 0);
  // Not the human's message, not the other repository's update: the bot's newest one for REPO.
  assert.equal(stdout, '2026-11-27T09:00:00Z\n');
  const url = new URL(requests[0].url);
  assert.equal(url.pathname, '/api/conversations.history');
  assert.equal(url.searchParams.get('channel'), 'C0CMJCT120L');
});

test('last prints the latest end of a window, not the end of the newest message', async () => {
  // A default update up to Nov 27, then a one-off update for "last week" posted after it.
  const { code, stdout } = await run([{ ok: true, has_more: false, messages: [
    { ts: '1795779600.000001', bot_id: 'B1', text: `*Status update* for ${REPO}: 2026-11-16T00:00:00Z to 2026-11-23T00:00:00Z` },
    { ts: '1795779500.000001', bot_id: 'B1', text: `*Status update* for ${REPO}: 2026-11-20T09:00:00Z to 2026-11-27T12:00:00Z` },
    { ts: '1795779400.000001', bot_id: 'B1', text: `*Status update* for ${REPO}: 2026-11-13T09:00:00Z to 2026-11-20T09:00:00Z` },
  ] }], 'last', '--repo', REPO);
  assert.equal(code, 0);
  assert.equal(stdout, '2026-11-27T12:00:00Z\n');
});

test('last reads every page of the history and keeps the latest end', async () => {
  const { code, stdout, requests } = await run([
    { ok: true, has_more: true, response_metadata: { next_cursor: 'page2' }, messages: [
      { ts: '3.0', bot_id: 'B1', text: `*Status update* for ${REPO}: 2026-11-01T00:00:00Z to 2026-11-08T00:00:00Z` },
    ] },
    { ok: true, has_more: false, messages: [{ ts: '1.0', bot_id: 'B1', text: `*Status update* for ${REPO}: ${SINCE} to ${UNTIL}` }] },
  ], 'last', '--repo', REPO);
  assert.equal(code, 0);
  assert.equal(stdout, `${UNTIL}\n`);
  assert.equal(requests.length, 2);
});

test('last pages through the history until it finds a status update', async () => {
  const { code, stdout, requests } = await run([
    { ok: true, has_more: true, response_metadata: { next_cursor: 'page2' }, messages: [{ ts: '2.0', bot_id: 'B1', text: 'Issue #35 reproduces' }] },
    { ok: true, has_more: false, messages: [{ ts: '1.0', bot_id: 'B1', text: `*Status update* for ${REPO}: ${SINCE} to ${UNTIL}` }] },
  ], 'last', '--repo', REPO);
  assert.equal(code, 0);
  assert.equal(stdout, `${UNTIL}\n`);
  assert.equal(requests.length, 2);
  assert.equal(new URL(requests[1].url).searchParams.get('cursor'), 'page2');
});

test('last exits 3 when the channel has no status update for the repository', async () => {
  const { code, stdout, stderr } = await run([{ ok: true, has_more: false, messages: [
    { ts: '1.0', bot_id: 'B1', text: '*Status update* for other/repo: 2026-11-26T00:00:00Z to 2026-11-27T09:30:00Z' },
  ] }], 'last', '--repo', REPO);
  assert.equal(code, 3);
  assert.equal(stdout, '');
  assert.match(stderr, /No status update for nav-nav\/ai-workshop/);
});

test('post sends the header and one line per item, and prints the ts', async () => {
  const file = await list('items.txt', ':white_check_mark: Merged <https://github.com/nav-nav/ai-workshop/pull/34|#34 Fix>\n'
    + ':ballot_box_with_check: Resolved <https://github.com/nav-nav/ai-workshop/issues/33|#33 Bug>, fixed by #34\n\n');
  const { code, stdout, requests } = await run([{ ok: true, ts: '1795779600.000100' }],
    'post', '--repo', REPO, '--since', SINCE, '--until', UNTIL, '--file', file);
  assert.equal(code, 0);
  assert.equal(stdout, '1795779600.000100\n');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://slack.com/api/chat.postMessage');
  assert.equal(requests[0].method, 'POST');
  assert.deepEqual(posted(requests[0]), {
    channel: 'C0CMJCT120L',
    unfurl_links: false,
    text: `*Status update* for ${REPO}: ${SINCE} to ${UNTIL}\n`
      + ':white_check_mark: Merged <https://github.com/nav-nav/ai-workshop/pull/34|#34 Fix>\n'
      + ':ballot_box_with_check: Resolved <https://github.com/nav-nav/ai-workshop/issues/33|#33 Bug>, fixed by #34',
  });
});

test('post with an empty list says nothing was done', async () => {
  const file = await list('empty.txt', '');
  const { code, requests } = await run([{ ok: true, ts: '1.0' }],
    'post', '--repo', REPO, '--since', SINCE, '--until', UNTIL, '--file', file);
  assert.equal(code, 0);
  assert.equal(posted(requests[0]).text,
    `*Status update* for ${REPO}: ${SINCE} to ${UNTIL}\nNo pull requests merged and no issues resolved.`);
});

test('post continues a long list in the thread, without splitting a line', async () => {
  const lines = Array.from({ length: 100 }, (_, i) => `:white_check_mark: Merged #${i} ${'x'.repeat(80)}`);
  const file = await list('long.txt', lines.join('\n'));
  const { code, stdout, requests } = await run([{ ok: true, ts: '1795779600.000100' }],
    'post', '--repo', REPO, '--since', SINCE, '--until', UNTIL, '--file', file);
  assert.equal(code, 0);
  assert.equal(stdout, '1795779600.000100\n');
  assert.ok(requests.length > 1);
  const bodies = requests.map(posted);
  assert.equal(bodies[0].thread_ts, undefined);
  assert.ok(bodies[0].text.startsWith(`*Status update* for ${REPO}: ${SINCE} to ${UNTIL}\n`));
  for (const body of bodies.slice(1)) assert.equal(body.thread_ts, '1795779600.000100');
  for (const body of bodies) assert.ok(body.text.length <= 3500);
  const sent = bodies.map(b => b.text).join('\n').split('\n').slice(1);
  assert.deepEqual(sent, lines);
});

test('post rejects a time that is not UTC ISO, and an empty window, without calling Slack', async () => {
  const file = await list('one.txt', 'x');
  const local = await run([{ ok: true, ts: '1.0' }], 'post', '--repo', REPO, '--since', '2026-11-20', '--until', UNTIL, '--file', file);
  assert.equal(local.code, 1);
  assert.match(local.stderr, /--since must be a UTC time/);
  assert.equal(local.requests.length, 0);
  const backwards = await run([{ ok: true, ts: '1.0' }], 'post', '--repo', REPO, '--since', UNTIL, '--until', SINCE, '--file', file);
  assert.equal(backwards.code, 1);
  assert.match(backwards.stderr, /must be before --until/);
  assert.equal(backwards.requests.length, 0);
});

test('a Slack error exits 1 with the error', async () => {
  const file = await list('err.txt', 'x');
  const { code, stderr } = await run([{ ok: false, error: 'not_in_channel' }],
    'post', '--repo', REPO, '--since', SINCE, '--until', UNTIL, '--file', file);
  assert.equal(code, 1);
  assert.match(stderr, /Slack chat.postMessage failed: not_in_channel/);
});
