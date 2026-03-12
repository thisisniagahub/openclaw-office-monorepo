# OpenClaw Office Monorepo

A unified monorepo that merges:
- **Pixel Agents** (VS Code extension + Webview UI)
- **Agent Town** (Next.js + Phaser office world)

Goal: one shared OpenClaw gateway connector + shared visualization core, enabling **multi-agent** visualization in both VS Code and the web office.

## Repo layout

- `apps/agent-town/` – Web app (Next.js + Phaser)
- `apps/pixel-extension/` – VS Code extension (webview)
- `packages/` – shared libraries (gateway connector, viz core, assets)

## Requirements

- Node.js >= 22
- pnpm >= 9

## Getting started

```bash
pnpm install
pnpm -C apps/agent-town dev
```

## Notes

OpenClaw gateway default: `ws://127.0.0.1:18789/`

Token: set `OPENCLAW_GATEWAY_TOKEN` (or `NEXT_PUBLIC_GATEWAY_TOKEN` for the web UI during dev).
