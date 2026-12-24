/**
 * The service's own words for a refused call, or null for any other failure, off an error whose
 * reader keeps them as `detail`. They are English: `callFailure` words them for the screen.
 */
export function serviceRefusal(error: unknown): string | null {
  const detail = error instanceof Error && 'detail' in error ? error.detail : null
  return typeof detail === 'string' && detail.trim() ? detail : null
}
