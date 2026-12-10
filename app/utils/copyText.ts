/**
 * Copies a text to the clipboard and says whether it worked. The browser can refuse, and has no clipboard at all when the
 * studio is opened from another computer over plain http (LAN mode): a button then shows nothing instead of "copied",
 * and no error is left unhandled.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
