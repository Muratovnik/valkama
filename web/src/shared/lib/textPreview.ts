/** The limit counts Unicode code points. A quote may reserve its last place for the ellipsis. */
export function textPreview(text: string, limit: number, keep = limit) {
  if (text.length <= limit) return text
  const prefix = Array.from(text.slice(0, 2 * (limit + 1)))
  return prefix.length > limit ? `${prefix.slice(0, keep).join('')}…` : text
}
