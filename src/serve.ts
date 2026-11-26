import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = fileURLToPath(new URL('../web', import.meta.url));
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' };
const PORT = Number(process.env.PORT) || 3000;

const server = createServer(async (req, res) => {
  const path = req.url === '/' ? '/index.html' : req.url ?? '/index.html';
  try {
    const data = await readFile(join(WEB, path));
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
});

server.listen(PORT, () => console.log(`Skill Atlas → http://localhost:${PORT}`));
