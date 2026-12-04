# ahp-web-client

This repo contains a standalone browser client for
[Agent Host Protocol](https://microsoft.github.io/agent-host-protocol/)
(AHP) servers. It connects to an AHP server via a WebSocket connection, and
runs supported agent harnesses like Claude or pi from a browser. No other backend
is needed. The client itself is in the form of one of two Vue 3 components,
`<ahp-client>` or `<ahp-client-stored>`, that you can embed in your own app.

## Live demo

Test out the client at <https://mnehpets.github.io/ahp-client-web/>.

Note: because the live demo is hosted on an HTTPS site, the AHP server either
needs to be on localhost (`ws://localhost:<port>`) or use secure WebSockets
(`wss://<host>`).

## Status

The client has been tested against:

- [pi-ahp server for Pi](https://github.com/Qusic/pi-ahp)
- [ahpd agent host platform](https://github.com/ahpio/ahpd) with the 
Claude (`@ahpd/agent-claude`) and pi (`@ahpd/agent-pi`) plugins.

The VS Code agent host hasn't been tested yet.

## Build

Build the library:

```sh
cd app
pnpm install && pnpm build

# add it to your own project as a local dependency:
cd /path/to/your/project
pnpm add /path/to/ahp-client-web/app
```

For extra fun, it uses controls from [Flowbite Vue](https://flowbite-vue.com).
Element and component styles are scoped to the component's `.ahp-scope` root class or
to the components themselves. In a Vue app, the component can be used thusly:

```ts
import { createApp, h } from 'vue'
import { AhpClientStored } from 'ahp-client'
import 'ahp-client/style.css'

const app = createApp({
  render: () => h(AhpClientStored, { style: 'height:100vh' }),
})
app.mount('#app')
```

The components `<ahp-client>` and `<ahp-client-stored>` own the connection and manage
the server protocol. `<ahp-client-stored>` also manages the persistent storage of the component under
`storage-prefix` (the default keys are `ahp-client.hostUrl` / `ahp-client.clientId`).
When no `client-id` prop is given, it also saves a generated client ID.

The components accept the following props:

| prop          | type            | default | notes                                                       |
| ------------- | --------------- | ------- | ----------------------------------------------------------- |
| `host-url`    | `string \| null` | `null`  | Only valid for `<ahp-client>`. Reactive. Changing it disconnects and reconnects. |
| `client-id`   | `string`        | generated | Stable client ID to distinguish this client from others.  |
| `auto-connect`| `boolean`       | `true`  | Connect on mount / whenever `host-url` becomes set.         |
| `storage-prefix` | `string`     | `'ahp-client'` | Only valid for `<ahp-client-stored>`. Prefix of the localStorage keys under which it saves the URL and client ID. |

The components emit the following events:

| event             | payload                                                  | notes                                                |
| ----------------- | -------------------------------------------------------- | ---------------------------------------------------- |
| `update:host-url` | the new URL (`string`)                                   | Only emitted by `<ahp-client>`. The user entered a different server URL. |
| `status-change`   | `'idle' \| 'connecting' \| 'connected' \| 'error'`       | The connection status changed.                       |
| `connected`       | none                                                     | The connection was established.                      |
| `disconnected`    | none                                                     | A connection was closed.                             |
| `error`           | message (`string`)                                       | The connection failed.                               |

`<ahp-client>` has the following slots. Each replaces a built-in view:

| slot            | slot props          | replaces                                           |
| --------------- | ------------------- | -------------------------------------------------- |
| `#disconnected` | `connect`           | The view shown when there is no connection.      |
| `#error`        | `error`, `retry`    | The view shown when the connection failed.       |

Both components have the following methods. Call them from your own code, using
a Vue `ref`:

| method         | notes                                                             |
| -------------- | ----------------------------------------------------------------- |
| `connect()`    | Connect to the server at the current URL.                         |
| `disconnect()` | Close the connection.                                             |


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
