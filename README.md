# ahp-client

A web client for the [Agent Host Protocol](https://microsoft.github.io/agent-host-protocol/)
(AHP) — drive coding harnesses (Claude, opencode, pi, …) from the browser.

The app connects to an AHP host over WebSocket and renders its agent sessions.
It is a view over host-owned state, not a source of truth. See
[docs/design.md](docs/design.md).

## Stack

- pnpm, Vite, Vue 3, flowbite-vue
- `@microsoft/agent-host-protocol` (official TS client)

## Status

Early design phase — not usable yet.

## Licence

MIT
