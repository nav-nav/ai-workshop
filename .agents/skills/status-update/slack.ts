// Finds the last status update in Slack and posts the next one.
//
//   node .agents/skills/status-update/slack.ts last --repo <owner/name>
//     Prints the end of the window ("until", an ISO time) of the newest status update for the
//     repository posted by a bot in the channel. Exits 3 when there is none.
//   node .agents/skills/status-update/slack.ts post --repo <owner/name> --since <ISO> --until <ISO> --file <list>
//     Posts the status update: a header with the window, then the lines of <list> (one message per
//     merged pull request or resolved issue). A list longer than one Slack message continues as
//     replies in the thread. Prints the ts of the top-level message.
//
// Times are UTC, as YYYY-MM-DDTHH:MM:SSZ.
// Needs SLACK_BOT_TOKEN (a bot with chat:write and channels:history / groups:history).
// The channel is C0CMJCT120L unless --channel is given.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const DEFAULT_CHANNEL = 'C0CMJCT120L';
const USAGE = 'Usage: slack.ts last --repo <owner/name>'
  + ' | post --repo <owner/name> --since <ISO> --until <ISO> --file <list>';
// Slack truncates long messages; keep each one well below its limit.
const MAX_MESSAGE = 3500;
const MAX_HISTORY_PAGES = 20;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const EMPTY = 'No pull requests merged and no issues resolved.';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    channel: { type: 'string', default: DEFAULT_CHANNEL },
    repo: { type: 'string' },
    since: { type: 'string' },
    until: { type: 'string' },
    file: { type: 'string' },
  },
});

const token = process.env.SLACK_BOT_TOKEN;
if (!token) fail('SLACK_BOT_TOKEN is not set');

interface SlackMessage { ts: string; text?: string; user?: string; bot_id?: string }

async function slack(method: string, params: Record<string, string | boolean>, post = false): Promise<any> {
  const url = new URL(`https://slack.com/api/${method}`);
  const init: RequestInit = { headers: { Authorization: `Bearer ${token}` } };
  if (post) {
    init.method = 'POST';
    init.headers = { ...init.headers, 'Content-Type': 'application/json; charset=utf-8' };
    init.body = JSON.stringify(params);
  } else {
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  }
  const response = await fetch(url, init);
  const body = await response.json() as { ok: boolean; error?: string };
  if (!body.ok) fail(`Slack ${method} failed: ${body.error ?? response.status}`);
  return body;
}

function fail(message: string, code = 1): never {
  console.error(message);
  process.exit(code);
}

function need(name: 'repo' | 'since' | 'until' | 'file'): string {
  const value = values[name];
  if (!value) fail(`${positionals[0]} needs --${name}`);
  if ((name === 'since' || name === 'until') && !ISO.test(value)) {
    fail(`--${name} must be a UTC time as YYYY-MM-DDTHH:MM:SSZ, got ${value}`);
  }
  return value;
}

// The first line of every status update; `last` reads the window back from it.
function header(repo: string, since: string, until: string): string {
  return `*Status update* for ${repo}: ${since} to ${until}`;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Splits the lines into messages of at most MAX_MESSAGE characters, on line boundaries.
function chunks(lines: string[]): string[] {
  const out: string[] = [];
  let current = '';
  for (const line of lines) {
    const piece = line.length > MAX_MESSAGE ? `${line.slice(0, MAX_MESSAGE - 1)}…` : line;
    if (current && current.length + 1 + piece.length > MAX_MESSAGE) {
      out.push(current);
      current = piece;
    } else {
      current = current ? `${current}\n${piece}` : piece;
    }
  }
  if (current) out.push(current);
  return out;
}

const command = positionals[0];
if (command === 'last') {
  const repo = need('repo');
  const pattern = new RegExp(`^\\*Status update\\* for ${escapeRegExp(repo)}: (\\S+) to (\\S+)`);
  let cursor = '';
  // conversations.history returns the newest messages first.
  for (let page = 0; page < MAX_HISTORY_PAGES; page++) {
    const params: Record<string, string> = { channel: values.channel!, limit: '200' };
    if (cursor) params.cursor = cursor;
    const body = await slack('conversations.history', params);
    for (const message of body.messages as SlackMessage[]) {
      const match = message.bot_id ? pattern.exec(message.text ?? '') : null;
      if (match && ISO.test(match[2])) {
        console.log(match[2]);
        process.exit(0);
      }
    }
    cursor = body.response_metadata?.next_cursor ?? '';
    if (!body.has_more || !cursor) break;
  }
  fail(`No status update for ${repo} in the channel`, 3);
} else if (command === 'post') {
  const repo = need('repo');
  const since = need('since');
  const until = need('until');
  if (since >= until) fail(`--since (${since}) must be before --until (${until})`);
  const lines = readFileSync(need('file'), 'utf8').split('\n').map(l => l.trimEnd()).filter(Boolean);
  const [first, ...rest] = chunks([header(repo, since, until), ...(lines.length ? lines : [EMPTY])]);
  const top = await slack('chat.postMessage', { channel: values.channel!, text: first, unfurl_links: false }, true);
  for (const text of rest) {
    await slack('chat.postMessage', { channel: values.channel!, thread_ts: top.ts, text, unfurl_links: false }, true);
  }
  console.log(top.ts);
} else {
  fail(USAGE);
}
