# Web view
A local page at `http://localhost:3000`.
## Input
A **GitHub repository** URL, typed into the field.
## Output
Every `SKILL.md`: **name**, **description**, **link** and the Markdown **body** — each in a collapsible card.
## Architecture
`src/web.ts` → bundled by esbuild → `web/web.js`, loaded by `web/index.html`.
The browser backend (`src/browser.ts`) calls the GitHub API directly from the page.
`src/serve.ts` serves the static files.
## Commands
- `npm run build:web`: bundle for the browser
- `npm run serve`: build and start the server
