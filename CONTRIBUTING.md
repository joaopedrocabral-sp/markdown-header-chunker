# Contributing

Thanks for your interest! Bug reports, ideas and pull requests are welcome.

## Setup

Requires Node.js >= 20 and [pnpm](https://pnpm.io).

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

`pnpm bench` runs the performance benchmark.

## Pull requests

- Open an issue first for larger changes.
- Add or update tests for any behaviour change (`node:test`, files named `src/*.test.ts`).
- Keep `pnpm typecheck`, `pnpm test` and `pnpm build` green.
- Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `perf:`, `test:`, `chore:`) and update `CHANGELOG.md` under "Unreleased".
