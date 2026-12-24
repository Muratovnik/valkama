import { onScopeDispose, watch } from 'vue'
import type { Ref } from 'vue'

import { waitingMark } from '@/app/composables/requestWindowTitle.ts'

import type { PendingCount } from '@/features/input-requests/composables/useInputRequests.ts'

/** Two signs are all a tab's 16 pixels hold; the title beside them says the exact number. */
const LIMIT = 9

/**
 * The mark with `sign` on it. A tab resolves no custom property, so the badge takes the colours
 * the page has for them, and `ring` cuts it out of the mark.
 */
export function badgedIcon(
  icon: string,
  sign: string,
  { ground, ink, ring }: { ground: string; ink: string; ring: string },
) {
  const [width, size] = sign.length > 1 ? [58, 32] : [40, 36]
  const middle = 62 - width / 2
  const line = 42 + size * 0.35
  const badge =
    `<rect x="${62 - width}" y="22" width="${width}" height="40" rx="20" fill="${ground}" stroke="${ring}" stroke-width="4"/>` +
    `<text x="${middle}" y="${line}" text-anchor="middle" font-family="Segoe UI, system-ui, sans-serif" font-size="${size}" font-weight="700" fill="${ink}">${sign}</text>`
  const drawing = icon.replace(/<\/svg>\s*$/u, `${badge}</svg>`)
  return `data:image/svg+xml,${encodeURIComponent(drawing)}`
}

/** The window's icon carries the number its title does, and is the plain mark while nothing waits. */
export function useWindowIcon(count: Readonly<Ref<PendingCount | null>>) {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  const plain = link?.getAttribute('href')
  if (!link || !plain) return
  let drawing: Promise<string> | undefined
  const read = async () => {
    const answer = await fetch(plain)
    if (!answer.ok) throw new Error(`icon: ${answer.status}`)
    return answer.text()
  }
  const show = (href: string) => {
    if (link.getAttribute('href') !== href) link.setAttribute('href', href)
  }
  const mark = () => waitingMark(count.value, LIMIT)
  watch(
    mark,
    async (sign) => {
      if (!sign) {
        show(plain)
        return
      }
      drawing ??= read()
      try {
        const icon = await drawing
        // The number may have moved while the drawing was on its way.
        if (mark() !== sign) return
        const page = getComputedStyle(document.documentElement)
        const color = (name: string) => page.getPropertyValue(name).trim()
        show(
          badgedIcon(icon, sign, {
            ground: color('--color-accent'),
            ink: color('--color-text-on-action'),
            ring: color('--color-navigation'),
          }),
        )
      } catch {
        // Without the drawing a mark of an older number would lie; the title still says it.
        drawing = undefined
        if (mark() === sign) show(plain)
      }
    },
    { immediate: true },
  )
  onScopeDispose(() => show(plain))
}
