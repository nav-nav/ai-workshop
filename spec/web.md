# Web view
A local page at `http://localhost:3000`.
## Input
A **GitHub repository** URL, typed into the field.
## Output
Every `SKILL.md`: **name**, **description**, **link** and the Markdown **body** — each in a collapsible card.
## Architecture
`src/web.ts` → bundled by esbuild → `web/web.js`, loaded by `web/index.html`.
The browser backend (`src/browser.ts`) calls the GitHub API directly from the page.
`src/serve.ts` serves the static files in `web/` and nothing outside it: a path that resolves outside `web/` (for example `/../package.json`) is a 404.
It listens on `127.0.0.1` only (`HOST` and `PORT` override). It keeps serving until it is stopped, also on a Node without `import.meta.main`. With `OPEN` set, it opens the page in the default browser once it listens.
## Commands
- `npm run build:web`: bundle for the browser
- `npm run serve`: build and start the server
- IntelliJ IDEA: the shared **Web UI** run configuration (`.run/Web UI.run.xml`) runs `npm run serve` with `OPEN=1`, so the page opens in the browser
