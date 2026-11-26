# AGENTS.md
## Specs
Read [./spec](spec/) first. Update it with the code.
## Tests
Integration tests for every case in the spec.
## Definition of done
- All tests pass locally

## Commands
- `npm ci && npx playwright install --with-deps chromium`: first, in a fresh checkout (the manual-qa tests need the browser)
- `npm test`: the tests
