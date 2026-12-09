/**
 * Working-directory URIs and workspace trust.
 *
 * Trust is not part of AHP. `workspaceTrust` is the convention VS Code's agent
 * host uses in the host-wide root config, so it is only used when the host's
 * root config schema lists it.
 */

import type { RootState } from '@microsoft/agent-host-protocol'

export const WORKSPACE_TRUST_KEY = 'workspaceTrust'

export interface WorkspaceTrust {
  /** `false` means the host does not restrict any folder. */
  enabled: boolean
  trustedUris: string[]
}

/** The host's current trust setting, or `null` when the host has none. */
export function readWorkspaceTrust(root: RootState): WorkspaceTrust | null {
  if (!root.config?.schema.properties[WORKSPACE_TRUST_KEY]) return null
  const value = root.config.values[WORKSPACE_TRUST_KEY] as Partial<WorkspaceTrust> | undefined
  return { enabled: value?.enabled ?? true, trustedUris: value?.trustedUris ?? [] }
}

/** The path of a `file:` URI, for display. */
export function folderPath(uri: string): string {
  return decodeURIComponent(uri.replace(/^file:\/\//, '')) || '/'
}

/** The last part of a folder's path, for compact display. */
export function folderName(uri: string): string {
  return folderPath(uri).split('/').filter(Boolean).pop() ?? '/'
}

/** A `file:` URI from what the user typed: an absolute path or a URI. */
export function folderUri(input: string): string | null {
  const text = input.trim()
  if (text.startsWith('file://')) return trimSlash(text)
  const path = text.replace(/\\/g, '/')
  if (!/^(\/|[a-z]:\/)/i.test(path)) return null
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  return trimSlash(`file://${encoded.startsWith('/') ? '' : '/'}${encoded}`)
}

export function childFolder(uri: string, name: string): string {
  return `${uri.replace(/\/$/, '')}/${encodeURIComponent(name)}`
}

export function parentFolder(uri: string): string | null {
  const path = uri.replace(/^file:\/\//, '')
  if (path === '/') return null
  const parent = path.slice(0, path.lastIndexOf('/'))
  return `file://${parent || '/'}`
}

export function sameFolder(a: string, b: string): boolean {
  return folderPath(trimSlash(a)) === folderPath(trimSlash(b))
}

/** Whether `uri` is inside (not equal to) `parent`. */
export function isInside(uri: string, parent: string): boolean {
  const base = folderPath(trimSlash(parent)).replace(/\/$/, '')
  return !sameFolder(uri, parent) && folderPath(uri).startsWith(`${base}/`)
}

function trimSlash(uri: string): string {
  return uri.replace(/(?<!file:\/\/)\/+$/, '')
}
