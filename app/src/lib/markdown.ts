/**
 * Markdown rendering for agent response parts.
 *
 * `MarkdownResponsePart.content` accumulates markdown via `chat/delta`
 * appends; this turns it into sanitized HTML. `marked` does not sanitize, so
 * every render passes through DOMPurify — agent output is untrusted input.
 */

import { marked } from 'marked'
import DOMPurify from 'dompurify'

marked.setOptions({ gfm: true, breaks: true })

/** Render untrusted markdown to sanitized HTML. */
export function renderMarkdown(markdown: string): string {
  return DOMPurify.sanitize(marked.parse(markdown, { async: false }) as string)
}
