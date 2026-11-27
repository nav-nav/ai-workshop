// Asks in Slack whether a reproduced issue should be fixed, and waits for the answer in the thread.
//
//   node .claude/skills/issue-triage/slack.ts ask [--text <message>]
//     Posts the message to the channel and prints its thread timestamp (ts).
//   node .claude/skills/issue-triage/slack.ts reply --ts <thread ts> [--text <message>]
//     Posts the message as a reply in the thread and prints its ts.
//   Without --text, ask and reply read the message from stdin, so that text from an issue or a
//   reply can be passed through a quoted heredoc (<<'EOF') and never reaches the shell.
//   node .claude/skills/issue-triage/slack.ts wait --ts <thread ts> [--after <ts>] [--timeout <minutes>] [--interval <seconds>]
//     Polls the thread until a human replies after --after (default: after the question), then
//     prints those replies, one per line as "<ts> <user>: <text>", and exits 0.
//     Exits 2 when no such reply arrives before the timeout (default 60 minutes).
//
// Needs SLACK_BOT_TOKEN (a bot with chat:write and channels:history / groups:history).
// The channel is C0CMJCT120L unless --channel is given.
import { parseArgs } from 'node:util';

const DEFAULT_CHANNEL = 'C0CMJCT120L';
const USAGE = 'Usage: slack.ts ask [--text <message>] | reply --ts <ts> [--text <message>]'
  + ' (without --text the message is read from stdin)'
  + ' | wait --ts <ts> [--after <ts>] [--timeout <minutes>] [--interval <seconds>]';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    channel: { type: 'string', default: DEFAULT_CHANNEL },
    text: { type: 'string' },
    ts: { type: 'string' },
    after: { type: 'string' },
    timeout: { type: 'string', default: '60' },
    interval: { type: 'string', default: '30' },
  },
});

const token = process.env.SLACK_BOT_TOKEN;
if (!token) fail('SLACK_BOT_TOKEN is not set');

interface SlackMessage { ts: string; text?: string; user?: string; bot_id?: string }

async function slack(method: string, params: Record<string, string>, post = false): Promise<any> {
  const url = new URL(`https://slack.com/api/${method}`);
  const init: RequestInit = { headers: { Authorization: `Bearer ${token}` } };
  if (post) {
    init.method = 'POST';
    init.headers = { ...init.headers, 'Content-Type': 'application/json; charset=utf-8' };
    init.body = JSON.stringify(params);
  } else {
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  }
  const response = await fetch(url, init);
  const body = await response.json() as { ok: boolean; error?: string };
  if (!body.ok) fail(`Slack ${method} failed: ${body.error ?? response.status}`);
  return body;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

// A Slack ts ("1764237479.123456") as microseconds, so that two of them compare exactly.
function micros(ts: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(ts);
  if (!match) fail(`Not a Slack timestamp: ${ts}`);
  return BigInt(match[1]) * 1_000_000n + BigInt((match[2] ?? '').padEnd(6, '0'));
}

function minutes(name: string, value: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) fail(`--${name} must be a non-negative number, got ${value}`);
  return n;
}

// The message from --text, or else from stdin (one trailing newline, as a heredoc adds, removed).
async function message(command: string): Promise<string> {
  let text = values.text;
  if (text === undefined) {
    if (process.stdin.isTTY) fail(`${command} needs --text or the message on stdin`);
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    text = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
  }
  if (!text.trim()) fail(`${command} needs a non-empty message (--text or stdin)`);
  return text;
}

const command = positionals[0];
if (command === 'ask') {
  const text = await message('ask');
  const body = await slack('chat.postMessage', { channel: values.channel!, text }, true);
  console.log(body.ts);
} else if (command === 'reply') {
  if (!values.ts) fail('reply needs --ts');
  const text = await message('reply');
  const body = await slack('chat.postMessage', { channel: values.channel!, thread_ts: values.ts, text }, true);
  console.log(body.ts);
} else if (command === 'wait') {
  if (!values.ts) fail('wait needs --ts');
  const after = micros(values.after ?? values.ts);
  const deadline = Date.now() + minutes('timeout', values.timeout!) * 60_000;
  const interval = minutes('interval', values.interval!) * 1000;
  for (;;) {
    const body = await slack('conversations.replies', { channel: values.channel!, ts: values.ts, limit: '1000' });
    // Only human replies newer than --after count: the question itself, replies already read, and
    // replies from bots (including this one) do not.
    const replies = (body.messages as SlackMessage[])
      .filter(m => !m.bot_id && micros(m.ts) > after)
      .sort((a, b) => (micros(a.ts) < micros(b.ts) ? -1 : 1));
    if (replies.length > 0) {
      for (const reply of replies) console.log(`${reply.ts} ${reply.user ?? 'unknown'}: ${reply.text ?? ''}`);
      process.exit(0);
    }
    if (Date.now() + interval > deadline) {
      console.error(`No new reply in the thread after ${values.timeout} minutes`);
      process.exit(2);
    }
    await new Promise(r => setTimeout(r, interval));
  }
} else {
  fail(USAGE);
}
