/** Small formatting helpers for timestamps in the session UI. */

/** Locale date + time, e.g. "Oct 1, 14:32". Falls back to the raw string. */
export function formatTimestamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Compact relative time, e.g. "3m ago" / "in 2h". Falls back to the raw string. */
export function formatRelativeTime(iso: string): string {
  const time = new Date(iso).getTime()
  if (Number.isNaN(time)) return iso
  const seconds = Math.round((time - Date.now()) / 1000)
  const abs = Math.abs(seconds)
  const suffix = seconds < 0 ? ' ago' : ''
  const prefix = seconds < 0 ? '' : 'in '
  if (abs < 60) return `${prefix}${abs}s${suffix}`
  if (abs < 3600) return `${prefix}${Math.round(abs / 60)}m${suffix}`
  if (abs < 86400) return `${prefix}${Math.round(abs / 3600)}h${suffix}`
  return `${prefix}${Math.round(abs / 86400)}d${suffix}`
}

/**
 * A host URL safe to display: everything from `?` on is replaced by `?…`,
 * because the query usually carries the access token.
 */
export function maskHostUrl(url: string): string {
  const i = url.indexOf('?')
  return i === -1 ? url : `${url.slice(0, i)}?…`
}
