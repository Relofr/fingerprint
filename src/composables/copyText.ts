/**
 * Copies text to the clipboard. Uses the async Clipboard API when available,
 * and falls back to a hidden textarea + `execCommand('copy')` for contexts where
 * that API is missing or blocked (plain-http LAN addresses, embedded iframes
 * such as editor preview panes). Resolves to true on success.
 */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Blocked by permissions policy or focus rules; try the fallback below.
    }
  }
  return legacyCopy(text)
}

function legacyCopy(text: string): boolean {
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  // Keep it out of view and out of the layout without using display:none,
  // which would make it unselectable.
  textarea.style.position = 'fixed'
  textarea.style.top = '0'
  textarea.style.left = '0'
  textarea.style.opacity = '0'
  textarea.style.pointerEvents = 'none'

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  document.body.appendChild(textarea)
  textarea.select()
  textarea.setSelectionRange(0, text.length)

  let copied = false
  try {
    // Deprecated but still the only option where the Clipboard API is unavailable.
    copied = document.execCommand('copy')
  } catch {
    copied = false
  }

  textarea.remove()
  previousFocus?.focus()
  return copied
}
