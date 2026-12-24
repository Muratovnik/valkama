<script setup lang="ts">
/**
 * The days of the reader's own period, in a panel under the period that opened it (`PeriodBar`).
 * It lies over the page, so choosing one's own days moves nothing: in the bar's line the two fields
 * took the filter's room and, on a narrower bar, a row of their own.
 *
 * What is typed stays in the panel until it names a period: two whole days, the last not before
 * the first. Then the page reads it at once, the panel still open over it. A day half typed, a
 * field emptied or the two the wrong way round leave the page the period it had. Two days in
 * place of a span between moments begin from the days it touches.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import PeriodOwnDays from '@/widgets/period-bar/components/PeriodOwnDays.vue'

import { dayOf, localDay } from '@/shared/lib/periodDays.ts'
import PopupPanel from '@/shared/ui/PopupPanel.vue'

const props = defineProps<{
  /** The control that opened the panel, which it stands under. */
  anchor: HTMLElement
  /** The first day of the period on show, or the first moment of a span. */
  from: string
  /** The box the panel keeps within across the page. */
  room: HTMLElement
  /** The last day of the period on show, or the last moment of a span. */
  to: string
  /** The day the read was asked on, the last a field can name. */
  today: string
}>()
/** Two days that name a period; and the panel to be closed, focus given back where `back`. */
const emit = defineEmits<{ close: [back: boolean]; days: [days: { from: string; to: string }] }>()

const { t } = useI18n()

/** The days the period on show touches. A span's end is the moment it stops before. */
const shown = computed(() => ({
  from: props.from.slice(0, 10),
  to: props.to.includes('T') ? localDay(new Date(Date.parse(props.to) - 1)) : props.to,
}))
/** What was typed and names no period yet. */
const typed = ref<{ from?: string; to?: string }>({})
watch(shown, () => {
  typed.value = {}
})
const days = computed(() => ({ ...shown.value, ...typed.value }))

function setDay(next: { from: string } | { to: string }) {
  typed.value = { ...typed.value, ...next }
  const { from, to } = days.value
  if (dayOf(from) && dayOf(to) && from <= to) emit('days', { from, to })
}
</script>

<template>
  <PopupPanel
    :anchor="anchor"
    :label="t('period.days')"
    :room="room"
    @close="(back) => emit('close', back)"
  >
    <PeriodOwnDays
      :from="days.from"
      :to="days.to"
      :today="today"
      @days="setDay"
    />
  </PopupPanel>
</template>
