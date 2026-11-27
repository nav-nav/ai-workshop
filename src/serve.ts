import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import { spawn } from 'node:child_process';
import { SERVER } from './browser.ts';
import type { Fetch } from './core/github.ts';

const WEB = fileURLToPath(new URL('../web', import.meta.url));
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' };

export type WebServerOptions = {
  /** The static files; `web/` by default. */
  root?: string;
  /** GITHUB_TOKEN: sent with the page's requests to the GitHub API. It never reaches the page. */
  token?: string;
  /** How the server reaches GitHub; the global fetch by default. */
  fetch?: Fetch;
};

/** Where the page may send the server: GitHub, and nothing else. */
const API_HOST = 'api.github.com';
const GITHUB_HOSTS = new Set([API_HOST, 'raw.githubusercontent.com']);

/**
 * Serves the files in `web/`, and nothing outside it, and the page's GitHub requests with the
 * server's token (`SERVER` in src/browser.ts).
 */
export function createWebServer({ root = WEB, token, fetch: github = (url, init) => fetch(url, init) }: WebServerOptions = {}): Server {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname === SERVER.config) return send(res, 200, 'application/json', JSON.stringify({ token: Boolean(token) }));
      if (url.pathname === SERVER.github) return await proxy(req, res, url.searchParams.get('url') ?? '');
      const pathname = decodeURIComponent(url.pathname);
      const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
      if (!file.startsWith(root + sep)) throw new Error('outside web/');
      send(res, 200, TYPES[extname(file)] ?? 'application/octet-stream', await readFile(file));
    } catch {
      if (!res.headersSent) send(res, 404, 'text/plain', 'Not found');
    }
  });

  async function proxy(req: IncomingMessage, res: ServerResponse, target: string) {
    // A cross-site page cannot set the header without a CORS preflight, which is never allowed; a
    // DNS-rebinding page can, but then its Host is its own domain name.
    if (req.headers[SERVER.header.toLowerCase()] !== '1' || !isLocalHost(req.headers.host)) {
      return send(res, 403, 'application/json', JSON.stringify({ message: 'Forbidden' }));
    }
    const upstream = URL.canParse(target) ? new URL(target) : undefined;
    if (req.method !== 'GET' || upstream?.protocol !== 'https:' || !GITHUB_HOSTS.has(upstream.host)) {
      return send(res, 400, 'application/json', JSON.stringify({ message: `Not a GitHub URL: ${target}` }));
    }
    const headers: Record<string, string> = {};
    if (req.headers.accept) headers.Accept = req.headers.accept;
    // As in the CLI: the token goes to the API, not to raw files.
    if (token && upstream.host === API_HOST) headers.Authorization = `Bearer ${token}`;
    let answer: Response;
    try {
      answer = await github(upstream.href, { headers });
    } catch (error) {
      return send(res, 502, 'application/json', JSON.stringify({ message: `Cannot reach GitHub: ${error instanceof Error ? error.message : error}` }));
    }
    send(res, answer.status, answer.headers.get('content-type') ?? 'application/octet-stream', new Uint8Array(await answer.arrayBuffer()));
  }
}

function send(res: ServerResponse, status: number, type: string, body: string | Uint8Array) {
  res.writeHead(status, { 'Content-Type': type });
  res.end(body);
}

/** `localhost` or an IP address, with any port: not a domain name that could be rebound to us. */
function isLocalHost(host: string | undefined): boolean {
  if (!host || !URL.canParse(`http://${host}`)) return false;
  const { hostname } = new URL(`http://${host}`);
  return hostname === 'localhost' || isIP(hostname.replace(/^\[|\]$/g, '')) !== 0;
}

/**
 * Sets each variable of the `.env` file that is unset *or empty* in `env`; a non-empty one wins.
 * Not Node's `--env-file`: it keeps an empty variable, so an `export GITHUB_TOKEN=` in a shell
 * profile, or an empty entry in the IDE's environment, would hide the file's token (issue #28).
 * A UTF-8 BOM (Windows editors) is ignored, and a missing file changes nothing.
 */
export async function loadEnvFile(file: string, env: Record<string, string | undefined> = process.env): Promise<void> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  for (const [name, value] of Object.entries(parseEnv(text.replace(/^\uFEFF/, '')))) {
    if (!env[name]) env[name] = value;
  }
}

/** The command that opens a URL in the default browser on this platform. */
export function browserCommand(url: string, platform = process.platform): [string, string[]] {
  if (platform === 'darwin') return ['open', [url]];
  if (platform === 'win32') return ['cmd', ['/c', 'start', '', url]];
  return ['xdg-open', [url]];
}

// `import.meta.main` only exists from Node 24.2; older Nodes that still run .ts (IDEA's interpreter, say)
// leave it undefined, and the server would silently never start.
const { main } = import.meta as { main?: boolean };
const isMain = main ?? (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href);

if (isMain) {
  // npm runs `npm run serve` from the project root, so this is the project's `.env`.
  await loadEnvFile('.env');
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST || '127.0.0.1';
  const token = process.env.GITHUB_TOKEN || undefined;
  const server = createWebServer({ token });
  server.listen(port, host, () => {
    const address = server.address();
    const url = `http://localhost:${typeof address === 'object' && address ? address.port : port}`;
    console.log(`Skill Atlas → ${url} ${token ? '(GitHub with GITHUB_TOKEN)' : '(no GITHUB_TOKEN: set it in .env at the project root to scan organizations and users)'}`);
    if (process.env.OPEN) {
      const [command, args] = browserCommand(url);
      spawn(command, args, { stdio: 'ignore', detached: true })
        .on('error', () => console.error(`Could not open a browser; visit ${url}`))
        .unref();
    }
  });
}
