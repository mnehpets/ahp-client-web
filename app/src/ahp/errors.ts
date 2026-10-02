/**
 * Error provenance + human-readable messages, shared across the AHP layer.
 *
 * Every error surfaced to the UI is classified by where it originates, so a
 * failure is never ambiguous between the three layers behind the client:
 *
 * - `internal` — triggered inside this web client (validation, client-side
 *   timeouts, our own guards).
 * - `host` — produced by the AHP layer: JSON-RPC error responses, transport
 *   failures, rejected dispatches.
 * - `harness` — a message tunneled through AHP state from the harness behind
 *   the host (turn error parts, tool-call errors, `creationError`); its
 *   `errorType` names the inner subsystem that actually failed.
 *
 * The origin names the layer where the error was observed: a `host` message
 * may still quote a failure from behind it (e.g. an `AuthRequired` (-32007)
 * whose text is the harness's own) — `codeName`/`errorType` give the class.
 */

import {
  AhpClientError,
  ClientClosedError,
  RpcError,
  RpcTimeoutError,
  TransportError,
} from '@microsoft/agent-host-protocol/client'

export type ErrorOrigin = 'internal' | 'host' | 'harness'

export interface DescribedError {
  origin: ErrorOrigin
  /** The author's message (SDK framing like `RPC error -32008: ` stripped). */
  message: string
  /** JSON-RPC error code, when the error came back over RPC. */
  code?: number
  /** AHP classification for `code`, when it is a standard code. */
  codeName?: string
  /** `ErrorInfo.errorType` for errors carried in AHP state. */
  errorType?: string
}

/** Standard JSON-RPC + AHP error code names (the protocol's `common/errors`). */
const RPC_CODE_NAMES: Record<number, string> = {
  [-32700]: 'ParseError',
  [-32600]: 'InvalidRequest',
  [-32601]: 'MethodNotFound',
  [-32602]: 'InvalidParams',
  [-32603]: 'InternalError',
  [-32001]: 'SessionNotFound',
  [-32002]: 'ProviderNotFound',
  [-32003]: 'SessionAlreadyExists',
  [-32004]: 'TurnInProgress',
  [-32005]: 'UnsupportedProtocolVersion',
  [-32007]: 'AuthRequired',
  [-32008]: 'NotFound',
  [-32009]: 'PermissionDenied',
  [-32010]: 'AlreadyExists',
  [-32011]: 'Conflict',
}

/** Classify a caught exception and reduce it to a displayable error. */
export function describeError(e: unknown): DescribedError {
  if (e instanceof RpcError) {
    const codeName = RPC_CODE_NAMES[e.code]
    return {
      origin: 'host',
      // The SDK frames server messages as `RPC error <code>: <message>`.
      message: e.message.replace(/^RPC error -?\d+: /, ''),
      code: e.code,
      ...(codeName !== undefined ? { codeName } : {}),
    }
  }
  if (e instanceof TransportError) return { origin: 'host', message: e.message }
  if (e instanceof RpcTimeoutError || e instanceof ClientClosedError) {
    // No server error occurred — the wait elapsed or the client shut down.
    return { origin: 'internal', message: e.message }
  }
  if (e instanceof AhpClientError) return { origin: 'host', message: e.message }
  if (e instanceof Error) return { origin: 'internal', message: e.message }
  return { origin: 'internal', message: String(e) }
}

/**
 * Describe an error payload carried in AHP state: an `ErrorInfo` (turn error
 * parts, `creationError`) or a tool result's `{ message, code }`. Both are
 * authored behind the host, hence `harness`; `errorType`/`code` names the
 * inner subsystem that actually failed.
 */
export function describeErrorInfo(info: {
  message: string
  errorType?: string
  code?: string
}): DescribedError {
  return { origin: 'harness', message: info.message, errorType: info.errorType ?? info.code }
}
