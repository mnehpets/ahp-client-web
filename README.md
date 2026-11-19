# ahp-client

A Vue 3 component + plugin for the
[Agent Host Protocol](https://microsoft.github.io/agent-host-protocol/)
(AHP) — drive coding harnesses (Claude, opencode, pi, …) from the browser.

The `<ahp-client>` component connects to an AHP host over WebSocket and
renders its agent sessions. It is a view over host-owned state, not a source
of truth. See [docs/design.md](docs/design.md).

## Usage

Build the library:

```sh
cd app
pnpm install && pnpm build
```

Artifacts land in `dist/gen/ahp-client/` (ESM, UMD and a bundled stylesheet —
Tailwind utilities compiled with `theme(inline)`, no Tailwind config needed on
the consumer side). Controls come from
[Flowbite Vue](https://flowbite-vue.com): its class names are compiled into the
scoped utilities, and a small reset for form controls stands in for Tailwind's
preflight. Never import `flowbite-vue/standalone.css` or plain `tailwindcss`
in the library, as both reset the host page. Element and component rules are
scoped to the component's `.ahp-scope` root class or to class names; the
exceptions are Tailwind's `--tw-*` and theme custom properties. In a Vue app:

```ts
import { plugin } from 'ahp-client'
import 'ahp-client/style.css'

app.use(plugin) // registers <ahp-client>
```

```vue
<ahp-client :host-url="url" />
```

The component owns the connection; the host app owns the URL (and its
persistence — the component never touches localStorage):

| prop          | type            | default | notes                                                       |
| ------------- | --------------- | ------- | ----------------------------------------------------------- |
| `host-url`    | `string \| null` | `null`  | Reactive. Changing it disconnects and reconnects.            |
| `client-id`   | `string`        | generated | Stable ID for the AHP handshake.                          |
| `auto-connect`| `boolean`       | `true`  | Connect on mount / whenever `host-url` becomes set.          |

Events: `status-change` (`'idle' \| 'connecting' \| 'connected' \| 'error'`),
`connected`, `disconnected`, `error` (message). Slots: `#disconnected` and
`#error` (scoped: `connect` / `error` + `retry`) to replace the built-in
fallbacks. `connect()` / `disconnect()` are exposed on the component ref.

For embeds without an app shell, `<ahp-client-stored>` is self-managing: it
persists the server URL and client ID under `storagePrefix` (keys
`ahp-client.hostUrl` / `ahp-client.clientId` by default) and
renders a small header for editing the URL — no storage plumbing needed.
When no `client-id` prop is given, it also persists a generated client ID
so the server sees a stable identity across reloads:

```vue
<ahp-client-stored storage-prefix="myapp" />
```

It accepts the same `client-id` / `auto-connect` props and events as
`<ahp-client>` (an explicit `client-id` bypasses ID persistence), and exposes
`connect()` / `disconnect()` too.

`example/index.html` is a minimal standalone host app that consumes the built
artifact via `<ahp-client-stored>` — serve `dist/` at the web root and open it.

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
pnpm dev          # dev harness (HMR) on http://localhost:5173
pnpm mock-host    # optional: mock AHP host on ws://localhost:8765
pnpm build        # typecheck + library build
```

The dev harness (`dev/`) stands in for a host application: it owns the server
URL in its own localStorage key and passes it to `<ahp-client>` as a prop.

## Licence

MIT
