# Web view
A local page at `http://localhost:3000`.
## Input
A **GitHub repository** URL, or an **organization's or user's** (`https://github.com/<owner>`), typed into the field. Any URL GitHub's address bar shows for the repository (`/tree/<branch>`, `/pulls`, `#readme`, …) scans the repository, as in the CLI (`spec/analysis.md`, *Input*; issue #39).
## Layout
A split-panel layout: the **skill list** on the right, the **detail panel** on the left. The list stays on the right while the detail panel is hidden. Each skill in the list is a button: it can be reached with Tab and activated with Enter or Space, as well as clicked. Clicking a skill in the list shows its **name**, **description**, **link** and Markdown **body** in the detail panel; the clicked card is highlighted. The detail panel is hidden until a skill is clicked, and cleared on each new scan.
## Output
Every `SKILL.md`: **name** and **description** in the skill list on the right.
## Organization or user
As in the CLI (`spec/analysis.md`): the owner, linked, with `N repositories · M skills`; then each repository as a group, with its own header (linked, with its skill count), warnings and cards. No repository with skills → "No SKILL.md files found in this organization's repositories." (or "this user's").
It needs the server's `GITHUB_TOKEN`; without it, the error says where to set it ("…needs a token; set GITHUB_TOKEN in .env at the project root, then restart npm run serve"), and nothing is asked of GitHub.
## Filter
A text field above the skill cards, shown only when skills are found. Typing filters the visible cards by **name** and **description** (case-insensitive). For an organization or user it filters across all repositories, and a repository without a matching card is hidden with them. Clearing the field shows all cards again. The filter is reset on each new scan.
## Architecture
`src/web.ts` → bundled by esbuild as an ES module → `web/web.js`, loaded by `web/index.html` with `<script type="module">`.
As a classic script its top-level names would be the window's: `status` is the legacy `window.status` string, and pressing **Scan** would show nothing — no "Scanning…", no error.
Pressing **Scan** shows "Scanning…" until GitHub answers, then the skills or the error (for example the rate limit).
Only the last scan pressed is shown. Pressing **Scan** again before a scan answers (a double-click, a corrected URL while a slow repository such as `JetBrains/kotlin` is scanned) drops the earlier scan: its skills or its error are never shown, whenever it answers, and the page shows "Scanning…" until the last one does (issue #35).
The browser backend (`src/browser.ts`) reaches GitHub through the server that served the page; without that server (no `/api/config`), directly from the page, without a token.
`src/serve.ts` serves the static files in `web/` and nothing outside it, and the two `/api/` paths below: a path that resolves outside `web/` (for example `/../package.json`) is a 404.
It listens on `127.0.0.1` only (`HOST` and `PORT` override). It keeps serving until it is stopped, also on a Node without `import.meta.main`. With `OPEN` set, it opens the page in the default browser once it listens.
## GITHUB_TOKEN
`GITHUB_TOKEN`, optional: a higher GitHub rate limit, and code search, as in the CLI; required for an organization or user. Set where `npm run serve` runs, or in a `.env` file at the project root (`GITHUB_TOKEN=…`), which `src/serve.ts` reads at startup (from the directory it runs in; npm runs `npm run serve` from the project root), so the **Web UI** run configuration gets it too (issue #22):
- `.env` is git-ignored; the shared run configuration holds no token.
- A non-empty `GITHUB_TOKEN` already in the environment (the run configuration's environment variables, the IDE's, the shell's) wins over `.env`.
- An *empty* one (`export GITHUB_TOKEN=` in a shell profile, an empty entry in the IDE's environment) counts as unset: `.env` fills it (issue #28). Node's own `--env-file` would keep the empty value, so it is not used. The same holds for every variable in `.env`.
- A `.env` saved with a UTF-8 BOM is read as without it.
- No `.env` → the server starts as before, with the environment's token or none.
- At startup the server prints `Skill Atlas → <url> (GitHub with GITHUB_TOKEN)`, or, without a token, `Skill Atlas → <url> (no GITHUB_TOKEN: set it in .env at the project root to scan organizations and users)`.

The page cannot read environment variables, so:
- `GET /api/config` → `{"token": true | false}`: whether the server has one; *never the token*. The page asks before every scan.
- `GET /api/github?url=<GitHub URL>` → GitHub's answer, status and body. The server adds `Authorization: Bearer $GITHUB_TOKEN` to every request, raw files too, as the CLI does: without it a private repository's raw files are a 404, and its skills would be skipped (issue #33).
  - Only `https://api.github.com/…` and `https://raw.githubusercontent.com/…`; any other URL → 400.
  - Only with the `X-Skill-Atlas: 1` header and a `Host` that is `localhost` or an IP address → else 403, so another site open in the browser cannot use the token (cross-site requests, DNS rebinding). With `HOST` set beyond `127.0.0.1`, whoever reaches the server can.
- Rate limit: with the server's token, "GitHub rate limit reached; try again in a minute"; without, "GitHub rate limit reached; set GITHUB_TOKEN in .env at the project root, then restart npm run serve".
## Commands
- `npm run build:web`: bundle for the browser
- `npm run serve`: build and start the server
- IntelliJ IDEA: the shared **Web UI** run configuration (`.run/Web UI.run.xml`) rebuilds the bundle first (a *Before launch* `npm run build:web`), then runs `npm run serve` with `OPEN=1`, so the page opens in the browser with the current code; with `GITHUB_TOKEN` from `.env` (above)
