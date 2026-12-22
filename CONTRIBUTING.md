# Contributing

Contributions to Playwright FieldKit are welcome. Keep changes focused and open
an issue first when a proposal would significantly change package structure,
safety boundaries, generated-test conventions, or report formats.

Report vulnerabilities through [SECURITY.md](SECURITY.md), not a public issue.

## Development setup

```bash
cd .agents/skills/pw-playwright-fieldkit/scripts
npm ci
npx playwright install chromium
npm test
```

The normal suite runs entirely against localhost. It must pass before a pull
request is submitted. CI additionally runs the browser suite with Chromium,
Firefox, and WebKit and executes generated TypeScript and Python tests with
their native runners.

## Pull requests

- Preserve `.agents/skills/pw-playwright-fieldkit/` as the canonical package.
- Regenerate `.claude/skills/pw-playwright-fieldkit/` as a byte-identical copy
  after every skill change; CI fails when the two differ.
- Keep `references/workflows/` inside the skill as the single source of truth
  for playbooks. Do not commit harness shortcut files.
- Add or update deterministic self-tests for behavioral changes.
- Update the User Guide and the affected focused QE, setup, or reference guide
  when user-visible behavior changes.
- Do not include real credentials, auth state, HAR files, recordings, target
  reports, or private application details.
- Keep unrelated formatting or generated artifacts out of the change.

By contributing, you agree that your contribution is licensed under the
project's [MIT License](LICENSE).
