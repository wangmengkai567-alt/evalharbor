# EvalHarbor Web Console (React + Vite)

The evaluation workspace runs as a React SPA. The EvalHarbor server on port 6006 serves both the production build and the REST API.

Both startup commands work without a `.env` file. See the [model credential setup](../README.md#configure-credentials-for-evaluations) when running evaluations.

## Frontend Development

```bash
pnpm --dir ui install
uv run --project server --frozen --no-sync a2e serve --dev
```

Open [http://127.0.0.1:6006](http://127.0.0.1:6006). React Fast Refresh uses the same HTTP port as the API. The development server binds to loopback by default.

## Build and Serve

```bash
pnpm --dir ui install
pnpm --dir ui build
uv run --project server --frozen --no-sync a2e serve
```

Build artifacts are written to `ui/dist/`. The server reads `ui/dist/.vite/manifest.json`, with `src/index.tsx` as the entry point. Restart the running server after building so it reads the new manifest.

## Direct API Access

The frontend calls the server REST API directly from `src/api/`:

| Feature | REST |
|------|------|
| Datasets and experiments | `GET /v1/a2e/workspace` |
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

After removal, the server API continues to run normally at `:6006`; only the web viewer is unavailable.
