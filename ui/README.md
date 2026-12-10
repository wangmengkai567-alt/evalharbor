# A2E UI (React + Vite)

The evaluation workspace runs as a React SPA. The A2E server on port 6006 serves both the production build and the REST API.

## Development

```bash
# 1. Start the A2E server
uv run --project server --frozen --no-sync --env-file .env a2e serve

# 2. Start the Vite dev server (proxy /v1 → :6006)
pnpm --dir ui install
pnpm --dir ui dev
```

Alternatively, use `a2e serve --dev` with Vite HMR, which is already supported by the server templates.

## Production Build

```bash
pnpm --dir ui install
pnpm --dir ui build
uv run --project server --frozen --no-sync --env-file .env a2e serve
```

Build artifacts are written to `ui/dist/`. The server reads `ui/dist/.vite/manifest.json`, with `src/index.tsx` as the entry point. Restart the running A2E server after building so it reads the new manifest.

## Direct API Access

The frontend calls the server REST API directly from `src/api/`:

| Feature | REST |
|------|------|
| Experiment list | `GET /v1/datasets` + `GET /v1/datasets/{id}/experiments` |
| Sample records | `GET /v1/experiments/{id}/json` |
| Span tree | `GET /v1/projects/{project}/spans?trace_id=...` |
| Start an evaluation | `POST /v1/a2e/run-experiment` |
| Metrics catalog | Import `eval/metrics_catalog.json` at build time |

## Directory Structure

```
ui/
  src/           # React source code
  dist/          # pnpm build output (gitignored)
  public/        # Static assets (logos, etc.)
```

## Removal

```bash
rm -rf ui/
```

After removal, the AE2 server API continues to run normally at `:6006`; only the web viewer is unavailable.
