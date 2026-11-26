# Web view
A local page at `http://localhost:3000`.
## Input
A **GitHub repository** URL, typed into the field.
## Output
Every `SKILL.md`: **name**, **description**, **link** and the Markdown **body** — each in a collapsible card.
## Filter
A text field above the skill cards, shown only when skills are found. Typing filters the visible cards by **name** and **description** (case-insensitive). Clearing the field shows all cards again. The filter is reset on each new scan.
## Architecture
`src/web.ts` → bundled by esbuild as an ES module → `web/web.js`, loaded by `web/index.html` with `<script type="module">`.
As a classic script its top-level names would be the window's: `status` is the legacy `window.status` string, and pressing **Scan** would show nothing — no "Scanning…", no error.
Pressing **Scan** shows "Scanning…" until GitHub answers, then the skills or the error (for example the rate limit).
The browser backend (`src/browser.ts`) calls the GitHub API directly from the page.
`src/serve.ts` serves the static files in `web/` and nothing outside it: a path that resolves outside `web/` (for example `/../package.json`) is a 404.
It listens on `127.0.0.1` only (`HOST` and `PORT` override). It keeps serving until it is stopped, also on a Node without `import.meta.main`. With `OPEN` set, it opens the page in the default browser once it listens.
## Commands
- `npm run build:web`: bundle for the browser
- `npm run serve`: build and start the server
- IntelliJ IDEA: the shared **Web UI** run configuration (`.run/Web UI.run.xml`) rebuilds the bundle first (a *Before launch* `npm run build:web`), then runs `npm run serve` with `OPEN=1`, so the page opens in the browser with the current code
