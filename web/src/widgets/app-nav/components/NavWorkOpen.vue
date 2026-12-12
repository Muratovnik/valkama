<script setup lang="ts">
/**
 * «Open session» at the end of an item's row in the side panel's list: it opens the session
 * the row's state comes from, as the session button of a card does, through the list's one
 * opener (`useRowOpen`). A plan that takes more than one press goes on in the list's panel, so
 * the panel stays when a refresh takes the row away or moves it.
 *
 * It stands before the pin (`NavWorkPin`), out of sight at rest and up under the pointer and
 * the keyboard in its row and while its press is carried out (`reveal.css`). On the rail it has
 * no column at rest: it takes one, and the row's words give it up, only while it is up, so most
 * rows, which never show it, keep the room for their title (`reveal-room`). Where nothing can
 * hover, and on a phone, it stands in its column. Its glyph is the session's, the one a
 * session's own row carries in its number's column. Its name says whose session it opens.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useRowOpen } from '@/widgets/app-nav/composables/useRowOpen.ts'

import { clientGlyph } from '@/entities/work-item/utils/facetExecutor.ts'

import type { Executor } from '@/shared/api/executorModel.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  /** The session the row's state comes from. */
  executor: Executor & { session: string }
  reference: string
  size: 'rail' | 'touch'
  title: string
}>()

const { t } = useI18n()

const sized = computed(() => (props.size === 'touch' ? 'nav-row-open-touch' : 'reveal-room'))
const item = computed(() => `${props.reference} ${props.title}`)
const client = computed(() => props.executor.family || 'other')
const clientName = computed(() => t(`workItem.facet.client.${client.value}`))
const name = computed(() =>
  t('liveWork.openSession', { reference: props.reference, title: props.title }),
)
const opener = useRowOpen()
/** This control as the list's opener knows it, apart from a session's own row. */
const key = computed(() => `item:${props.reference}`)
/** Absent rather than false, because `aria-busy="false"` is a claim and not a default. */
const busyMark = computed(() => opener.busy(key.value) || undefined)

function press() {
  opener.press({
    key: key.value,
    name: item.value,
    target: {
      kind: 'session',
      session: props.executor.session,
      family: props.executor.family || undefined,
    },
  })
}
</script>

<template>
  <button
    v-tooltip.name="`${t('session.open')} · ${clientName}`"
    class="nav-row-open reveal"
    type="button"
    :class="sized"
    :aria-label="name"
    :aria-description="clientName"
    :aria-busy="busyMark"
    @click="press"
  >
    <VIcon
      :name="clientGlyph(client)"
      :size="14"
    />
  </button>
</template>

<style scoped>
/* Above the row's link, whose box is stretched over the whole row, as the pin is. It is as
   tall as the row's first line and stands at its top, so its glyph is level with the title. */
.nav-row-open {
  position: relative;
  z-index: 1;
  display: inline-flex;
  justify-content: center;
  align-items: center;
  align-self: start;
  inline-size: var(--size-control-inline);
  block-size: var(--nav-row-line, var(--size-control-inline));
  min-block-size: 0;
  padding: 0;
  border: 0;
  color: var(--color-navigation-text-muted);
  background: none;
  border-radius: var(--radius-control);
  cursor: pointer;

  &:hover {
    color: var(--color-text-on-dark);
  }

  &:focus-visible {
    outline-offset: -2px;
  }
}

.nav-row-open-touch {
  inline-size: var(--size-control-target);
}
</style>

<style scoped src="@/shared/ui/reveal.css"></style>
