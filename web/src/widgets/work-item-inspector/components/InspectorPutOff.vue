<script setup lang="ts">
/**
 * Why put-off work waits, under its state (`InspectorStateRow`): one line that says until when it
 * is put off, what will be done then and why, in plain sight and whole, since the reader opens
 * put-off work to learn that.
 *
 * Work that also waits for a condition says the condition first, then how its checks go: what
 * stands there now, when it was read, and since when and why it cannot be; the day follows as the
 * latest one. What a site or a registry wrote is drawn as plain words, never as markup. «Stop
 * waiting» takes the condition off and leaves the work put off until its day; it asks first, in
 * place, as a watch's cancel does, since the owner cannot set the condition again from here.
 *
 * Once what it waits for came, the question whether to do it stands on the card: neither what
 * will be done, nor the checks, nor the button stand beside it.
 *
 * `data-put-off` marks the parts a check reads: `line`, `checked` and `drop`.
 */
import { computed, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { putOffWords } from '@/widgets/work-item-inspector/utils/workEventWords.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { useComposedText } from '@/shared/lib/useComposedText.ts'
import { usePutOffDay } from '@/shared/lib/usePutOffDay.ts'
import ConfirmStrip from '@/shared/ui/ConfirmStrip.vue'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

type PutOff = NonNullable<WorkItem['deferred']>

const props = defineProps<{ busy: boolean; put: PutOff; writable: boolean }>()
/** Wait until this alone, as a write of `until` takes it. */
const emit = defineEmits<{ until: [value: string] }>()

const { t } = useI18n()
const composed = useComposedText()
const day = usePutOffDay()

const waiting = computed(() => props.put.reached_at === null)
const condition = computed(() =>
  props.put.when === null ? '' : composed.watch(props.put.when.condition_message),
)
const checks = computed(() => {
  const checked = props.put.when?.checked
  return waiting.value && checked ? composed.checked(checked) : []
})

/** Until when, as the owner reads a day, the count of new comments or both, or a card's close. */
const until = computed(() => {
  const { until: at, until_comments: comments, until_item: item } = props.put
  return putOffWords({ comments, item, until: at }, t, day)
})
const lead = computed(() =>
  condition.value
    ? t('outside.waits', { condition: condition.value })
    : `${t('workItem.closeActions.deferred.label')} ${until.value}`,
)
const latest = computed(() => {
  const { until: at, until_comments: n } = props.put
  if (!condition.value || at === null) return []
  const said = t('outside.latest', { until: day(at) })
  return [n === null ? said : `${said} ${t('outside.orComments', { n }, n)}`]
})
const tail = computed(() => {
  const then = t(`workItem.closeActions.deferred.then.${props.put.comes_back}`)
  const parts = [...latest.value, ...(waiting.value ? [then] : [])].join(' · ')
  return [parts, props.put.reason && `— ${props.put.reason}`].filter(Boolean).join(' ')
})
/** What stands before the last words: a point between facts, a space before the reason alone. */
const joint = computed(() => (condition.value || waiting.value ? ' · ' : ' '))

const droppable = computed(
  () => props.writable && waiting.value && condition.value !== '' && props.put.until !== null,
)
const asking = shallowRef(false)
/** Absent rather than false while nothing is out: the button then takes a press. */
const writing = computed(() => props.busy || undefined)
watch(condition, () => {
  asking.value = false
})

function drop() {
  const { until: at, until_comments: n } = props.put
  asking.value = false
  if (at !== null && !props.busy) emit('until', n === null ? at : `${at} or ${n} comments`)
}
</script>

<template>
  <div
    data-hindrance="deferred"
    class="put-off"
  >
    <VIcon
      class="put-off-glyph"
      name="clock"
      :size="14"
    />
    <p
      class="put-off-line"
      data-put-off="line"
    >
      <RichText
        :source="lead"
        inline
      />
      <span
        v-for="fact in checks"
        :key="fact"
        data-put-off="checked"
        >{{ ` · ${fact}` }}</span
      >
      <template v-if="tail">{{ joint }}</template>
      <RichText
        v-if="tail"
        :source="tail"
        inline
      />
    </p>
    <VButton
      v-if="droppable"
      class="put-off-drop"
      data-put-off="drop"
      variant="ghost"
      size="inline"
      :aria-label="t('outside.dropLabel', { condition })"
      :aria-expanded="asking"
      :aria-disabled="writing"
      @click="asking = true"
      >{{ t('outside.drop') }}</VButton
    >
    <ConfirmStrip
      v-if="droppable && asking"
      class="put-off-asking"
      :message="t('outside.question', { until: day(put.until ?? '') })"
      :confirm-label="t('outside.confirm')"
      :cancel-label="t('outside.keep')"
      @confirm="drop"
      @cancel="asking = false"
    />
  </div>
</template>

<style scoped>
.put-off {
  display: grid;
  flex-basis: 100%;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: var(--space-1);
  align-items: baseline;
  min-width: 0;

  /* The type of the reasons under a blocked state (`InspectorHindrances`). */
  font: var(--font-line);
  overflow-wrap: anywhere;
}

/* A glyph's baseline is its bottom edge; it stands where a letter's descender ends. */
.put-off-glyph {
  margin-bottom: calc(-2 * var(--space-hair));
}

.put-off-line {
  min-width: 0;
  margin: 0;
}

.put-off-asking {
  grid-column: 1 / -1;
}
</style>
