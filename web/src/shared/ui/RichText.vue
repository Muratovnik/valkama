<script setup lang="ts">
/**
 * Free text an agent or a person wrote, drawn as the markdown it is.
 *
 * The one place a description, a comment, a report section, a question or an
 * attempt's result becomes something to read. Before it existed every one of
 * them was a `pre-wrap` paragraph, so a report arrived as a wall of plain text
 * full of paths, hashes and references nobody could follow.
 *
 * The parse is `richText.ts` and is where the trust boundary sits; this file
 * draws the tree it returns and passes references to the layers that know what
 * they are (`referenceLinks.ts`). `inline` keeps the text on its line, for a
 * label or a preview held to a line count by its host.
 *
 * The host sets the type on this component's root, as it would on the
 * paragraph this replaces. The root records that it draws the text's plain
 * words (`plainText`), which is what a hint of the text gives, so the whole
 * words over it cut are a copy of this drawing (`drawnText.ts`).
 */
import { computed } from 'vue'

import { withLead } from '@/shared/lib/richLead.ts'
import { parseRichInline, parseRichText, plainText } from '@/shared/lib/richText.ts'
import { vDrawsText } from '@/shared/ui/drawnText.ts'
import RichBlocks from '@/shared/ui/RichBlocks.vue'
import RichInlines from '@/shared/ui/RichInlines.vue'

const props = withDefaults(
  defineProps<{
    source: string
    inline?: boolean
    /** Draws the first sentence of a long message as its heading (`richLead.ts`). */
    lead?: boolean
  }>(),
  { inline: false, lead: false },
)

const blocks = computed(() => {
  if (props.inline) return []
  const parsed = parseRichText(props.source)
  return props.lead ? withLead(parsed) : parsed
})
const nodes = computed(() => (props.inline ? parseRichInline(props.source) : []))
/** The words this draws, read only when a cut of them asks. */
const words = () => plainText(props.source)
</script>

<template>
  <span
    v-if="inline"
    v-draws-text="words"
    class="rich-text"
    ><RichInlines :nodes="nodes"
  /></span>
  <RichBlocks
    v-else
    v-draws-text="words"
    class="rich-text"
    :blocks="blocks"
  />
</template>

<style scoped>
.rich-text {
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
