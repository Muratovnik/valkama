/**
 * The font an element draws its words in, as a canvas takes it (`canvasFont`), so a component can
 * measure its words before it places them; read when the element mounts and again each time the
 * page's fonts arrive, since a word measured in the fallback font is narrower or wider than it is
 * drawn. Empty until the element is there.
 */
import type { Ref } from 'vue'
import { onMounted, ref, triggerRef, watch } from 'vue'

import { canvasFont } from '@/shared/lib/textWidth.ts'
import { useFontRevision } from '@/shared/lib/useFontRevision.ts'

export function useCanvasFont(target: Readonly<Ref<Element | null>>) {
  const font = ref('')
  const read = () => {
    if (target.value) font.value = canvasFont(getComputedStyle(target.value))
  }
  onMounted(read)
  watch(useFontRevision(), () => {
    const before = font.value
    read()
    if (font.value === before) triggerRef(font)
  })
  return font
}
