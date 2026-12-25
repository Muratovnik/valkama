<script setup lang="ts">
/**
 * Until when put-off work waits, what will be done then and why, behind an «i» after its state
 * (`InspectorStateRow`): the state says that the work waits, and its terms are asked about once.
 * The sign's name says until when. A line of the terms under the state stood between the card's
 * facts for as long as the work waited.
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
 * `data-put-off` marks the parts a check reads: `line`, `checked`, `reason` and `drop`.
 */
import { computed, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { putOffWords } from '@/widgets/work-item-inspector/utils/workEventWords.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { plainText } from '@/shared/lib/richText.ts'
import { useComposedText } from '@/shared/lib/useComposedText.ts'
import { usePutOffDay } from '@/shared/lib/usePutOffDay.ts'
import ConfirmStrip from '@/shared/ui/ConfirmStrip.vue'
import InfoTip from '@/shared/ui/InfoTip.vue'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'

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
const name = computed(() => plainText(lead.value))
/** The latest day beside a condition, then what will be done. */
const after = computed(() => {
  const { comes_back: goes, until: at, until_comments: n } = props.put
  const facts: string[] = []
  if (condition.value && at !== null) {
    const said = t('outside.latest', { until: day(at) })
    facts.push(n === null ? said : `${said} ${t('outside.orComments', { n }, n)}`)
  }
  if (waiting.value) facts.push(t(`workItem.closeActions.deferred.then.${goes}`))
  return facts
})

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
  <InfoTip
    side="bottom"
    :label="name"
    interactive
  >
    <div
      data-hindrance="deferred"
      class="put-off"
    >
      <p
        class="put-off-line"
        data-put-off="line"
      >
        <RichText
          class="put-off-lead"
          :source="lead"
          inline
        />
        <span
          v-for="fact in checks"
          :key="fact"
          data-put-off="checked"
          >{{ ` · ${fact}` }}</span
        >
        <span
          v-for="fact in after"
          :key="fact"
          >{{ ` · ${fact}` }}</span
        >
      </p>
      <p
        v-if="put.reason"
        class="put-off-line"
        data-put-off="reason"
      >
        <RichText
          :source="put.reason"
          inline
        />
      </p>
      <VButton
        v-if="droppable"
        class="put-off-drop"
        data-put-off="drop"
        size="compact"
        :aria-label="t('outside.dropLabel', { condition })"
        :aria-expanded="asking"
        :aria-disabled="writing"
        @click="asking = true"
        >{{ t('outside.drop') }}</VButton
      >
      <ConfirmStrip
        v-if="droppable && asking"
        :message="t('outside.question', { until: day(put.until ?? '') })"
        :confirm-label="t('outside.confirm')"
        :cancel-label="t('outside.keep')"
        @confirm="drop"
        @cancel="asking = false"
      />
    </div>
  </InfoTip>
</template>

<style scoped>
.put-off {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  overflow-wrap: anywhere;
}

.put-off-line {
  min-width: 0;
  margin: 0;
}

.put-off-lead {
  font: var(--font-name);
}
</style>
