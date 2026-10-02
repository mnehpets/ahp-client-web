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

Tested end-to-end against:

- **[pi-ahp](https://github.com/Qusic/pi-ahp)** — pi harness.
- **[ahpd](https://github.com/softov/ahpd)** — Claude (`@ahpd/agent-claude`) and pi
  (`@ahpd/agent-pi`) plugins.

The **VS Code agent host** is yet to be tested: its authentication requirements
(tokens pushed per host process, no documented standalone login path) make setup
non-trivial. Both pi-ahp and ahpd inherit the harness credentials and work out
of the box.

## Development

```sh
cd app
pnpm install
pnpm dev          # Vite dev server
pnpm mock-host    # optional: mock AHP host on ws://localhost:8765
pnpm build        # typecheck + production build
```

## Licence

MIT
