<script setup lang="ts">
/**
 * The outlines a description can start from, one for each kind of work, behind one button on the
 * description's label line. Choosing one puts its headings in the field, for the writer to fill.
 *
 * Nothing written is lost to it: an outline goes under the words the field already has, and only
 * another outline nobody has written in gives its place. That one can also be taken out again.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { kindGlyph } from '@/entities/work-item/utils/facets.ts'

import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

defineProps<{ disabled: boolean }>()
/** The field took an outline or gave one back, and is to be written in next. */
const emit = defineEmits<{ placed: [] }>()
const description = defineModel<string>({ required: true })

const { t } = useI18n()

const KINDS = ['task', 'bug', 'improvement', 'goal'] as const
type Kind = (typeof KINDS)[number]

const outline = (kind: Kind) => t(`compose.templates.${kind}`)
/** The outline the field holds with nothing written in it. */
const bare = computed(() => KINDS.find((kind) => description.value === outline(kind)))

function place(text: string) {
  const written = bare.value ? '' : description.value.trimEnd()
  description.value = written && text ? `${written}\n\n${text}` : text
  emit('placed')
}

const entries = computed<MenuEntry[]>(() => [
  ...KINDS.map((kind) => ({
    key: kind,
    kind: 'action' as const,
    label: t(`workItem.kind.${kind}`),
    icon: kindGlyph(kind),
    disabled: bare.value === kind,
    opens: true,
    select: () => place(outline(kind)),
  })),
  ...(bare.value
    ? [
        {
          key: 'none',
          kind: 'action' as const,
          label: t('compose.templates.none'),
          apart: true,
          opens: true,
          select: () => place(''),
        },
      ]
    : []),
])
</script>

<template>
  <VMenu
    :entries="entries"
    :label="t('compose.templates.label')"
  >
    <template #trigger>
      <VButton
        size="inline"
        :disabled="disabled"
        >{{ t('compose.templates.label')
        }}<VIcon
          name="chevron-down"
          :size="16"
      /></VButton>
    </template>
  </VMenu>
</template>
