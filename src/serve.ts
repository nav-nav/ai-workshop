import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';

const WEB = fileURLToPath(new URL('../web', import.meta.url));
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' };

/** Serves the files in `web/`, and nothing outside it. */
export function createWebServer(root = WEB): Server {
  return createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
      const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
      if (!file.startsWith(root + sep)) throw new Error('outside web/');
      const data = await readFile(file);
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });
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
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST || '127.0.0.1';
  const server = createWebServer();
  server.listen(port, host, () => {
    const address = server.address();
    const url = `http://localhost:${typeof address === 'object' && address ? address.port : port}`;
    console.log(`Skill Atlas → ${url}`);
    if (process.env.OPEN) {
      const [command, args] = browserCommand(url);
      spawn(command, args, { stdio: 'ignore', detached: true })
        .on('error', () => console.error(`Could not open a browser; visit ${url}`))
        .unref();
    }
  });
}
