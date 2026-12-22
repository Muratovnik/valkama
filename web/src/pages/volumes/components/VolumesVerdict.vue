<script setup lang="ts">
/**
 * Whether the work is kept up with, in one line over the numbers: how many tasks stand open, how
 * many came and how many closed in the last days up to today, and what that does to the debt. It
 * grows where more came than closed, shrinks where fewer did and holds where as many did, with no
 * margin, since both counts stand beside the word.
 *
 * It is the pace the flow section says (`VolumesFlow`), read from the same field of the same
 * answer, so the two never differ: its window stays put whatever period the page is of, and it
 * counts tasks of the main store alone, which the line says while an attached store holds work.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Volumes } from '@/shared/api/volumesReadApi.ts'

const props = defineProps<{
  /** Whether a store attached beside the main one holds work this line does not count. */
  attached: boolean
  pace: Volumes['flow']['pace']
}>()

const { n, t } = useI18n()

const verdict = computed(() => {
  const { open, recent } = props.pace
  const { closed, created, days, trend } = recent
  const moved = created + closed > 0
  return [
    t('volumes.verdict.open', { count: n(open) }, open),
    moved
      ? t('volumes.verdict.moved', {
          days,
          created: created ? `+${n(created)}` : '0',
          closed: closed ? `−${n(closed)}` : '0',
        })
      : t('volumes.verdict.quiet', { days }),
    open ? t(`volumes.verdict.${trend}`) : '',
    props.attached ? t('volumes.verdict.ownStore') : '',
  ]
    .filter(Boolean)
    .join(' ')
})
</script>

<template>
  <p
    class="volumes-verdict"
    data-region="verdict"
  >
    {{ verdict }}
  </p>
</template>

<style scoped>
.volumes-verdict {
  margin: 0;
  color: var(--color-text);
  font: var(--font-section-title);
  text-wrap: pretty;
}
</style>
