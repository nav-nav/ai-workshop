// Asks in Slack whether a reproduced issue should be fixed, and waits for the answer in the thread.
//
//   node .claude/skills/issue-triage/slack.ts ask --text <message>
//     Posts the message to the channel and prints its thread timestamp (ts).
//   node .claude/skills/issue-triage/slack.ts wait --ts <ts> [--timeout <minutes>] [--interval <seconds>]
//     Polls the thread until someone replies, then prints the reply and exits 0.
//     Exits 2 when no reply arrives before the timeout (default 60 minutes).
//
// Needs SLACK_BOT_TOKEN (a bot with chat:write and channels:history / groups:history).
// The channel is C0CMJCT120L unless --channel is given.
import { parseArgs } from 'node:util';

const DEFAULT_CHANNEL = 'C0CMJCT120L';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    channel: { type: 'string', default: DEFAULT_CHANNEL },
    text: { type: 'string' },
    ts: { type: 'string' },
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

const command = positionals[0];
if (command === 'ask') {
  if (!values.text) fail('ask needs --text');
  const body = await slack('chat.postMessage', { channel: values.channel!, text: values.text }, true);
  console.log(body.ts);
} else if (command === 'wait') {
  if (!values.ts) fail('wait needs --ts');
  const deadline = Date.now() + Number(values.timeout) * 60_000;
  const interval = Number(values.interval) * 1000;
  for (;;) {
    const body = await slack('conversations.replies', { channel: values.channel!, ts: values.ts });
    // The first message is the question itself; replies from bots (including this one) do not count.
    const replies = (body.messages as SlackMessage[]).filter(m => m.ts !== values.ts && !m.bot_id);
    if (replies.length > 0) {
      for (const reply of replies) console.log(`${reply.user ?? 'unknown'}: ${reply.text ?? ''}`);
      process.exit(0);
    }
    if (Date.now() + interval > deadline) {
      console.error(`No reply in the thread after ${values.timeout} minutes`);
      process.exit(2);
    }
    await new Promise(r => setTimeout(r, interval));
  }
} else {
  fail('Usage: slack.ts ask --text <message> | wait --ts <ts> [--timeout <minutes>] [--interval <seconds>]');
}
