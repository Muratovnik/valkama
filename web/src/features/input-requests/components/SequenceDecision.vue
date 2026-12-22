<script setup lang="ts">
/** Selecting the next outcome never writes. Only Send, or the press of the part an answer opened, does. */
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestButtons from '@/features/input-requests/components/RequestButtons.vue'
import RequestStartMark from '@/features/input-requests/components/RequestStartMark.vue'
import { answerKey, opensPart } from '@/features/input-requests/utils/questionRecord.ts'
import type { KindAnswer } from '@/features/input-requests/utils/questionRecord.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  answers: readonly KindAnswer[]
  busy: boolean
  disabled: boolean
  entry: InputRequestEntry
  /** What an answer opens before it is sent stands open. */
  partOpen: boolean
  refreshable: boolean
  sending: boolean
}>()
const emit = defineEmits<{
  answer: [index: number, confirmed: boolean]
  refresh: []
  start: [onWord: boolean]
}>()
const { t } = useI18n()
const selected = defineModel<string>({ default: '' })
const offered = computed(() =>
  props.answers.map((answer) => ({
    // Send is the second press here, so only an answer that opens a part asks for more («…»).
    label: answer.approves || opensPart(answer) ? answer.label : answer.word,
    value: answerKey(answer),
    disabled: Boolean(answer.blocked),
    description: answer.blocked,
  })),
)
const index = computed(() => offered.value.findIndex((option) => option.value === selected.value))
const choice = computed(() => props.answers[index.value])
const opened = computed(() => choice.value !== undefined && opensPart(choice.value))
const blocked = computed(() => props.answers.find((answer) => answer.blocked)?.blocked)
watch([() => requestIdentity(props.entry), () => props.entry.request.revision], () => {
  selected.value = ''
})
function choose(value: string) {
  const next = offered.value.findIndex((option) => option.value === value)
  if (next < 0 || props.disabled || props.busy || props.answers[next]?.blocked) return
  const opening = props.answers.findIndex((answer) => opensPart(answer))
  selected.value = value
  if (opening >= 0 && props.partOpen !== (opening === next)) emit('answer', opening, false)
}
function send() {
  if (!props.disabled && !props.busy && choice.value && !choice.value.blocked && !opened.value) {
    emit('answer', index.value, true)
  }
}
</script>

<template>
  <div class="sequence-decision">
    <ChoiceSelect
      :label="t('requests.kinds.choose')"
      :placeholder="t('requests.kinds.choose')"
      :model-value="selected"
      :options="offered"
      :disabled="disabled || busy"
      @update:model-value="choose"
    />
    <p
      v-if="blocked"
      class="sequence-line"
    >
      {{ blocked }}
    </p>
    <p
      v-if="choice?.effect"
      class="sequence-line"
      role="status"
    >
      {{ choice.effect }}
    </p>
    <RequestStartMark
      v-if="choice?.start"
      :model-value="choice.start.onWord"
      :disabled="disabled || busy"
      @update:model-value="emit('start', $event)"
    />
    <RequestButtons
      v-if="!opened"
      :sending="sending"
    >
      <VButton
        variant="primary"
        :disabled="disabled || busy || !choice || !!choice.blocked"
        @click="send"
      >
        {{ t('requests.answer') }}
      </VButton>
    </RequestButtons>
    <VButton
      v-if="refreshable"
      :disabled="busy"
      @click="emit('refresh')"
      >{{ t('requests.checkStatus') }}</VButton
    >
  </div>
</template>

<style scoped>
.sequence-decision {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  min-width: 0;
  overflow-wrap: anywhere;
}

.sequence-line {
  margin: 0;
}
</style>
