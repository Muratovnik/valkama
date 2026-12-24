<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useInspectorMutation } from '@/widgets/work-item-inspector/utils/useInspectorMutation.ts'

import { parentChoices } from '@/features/work-item-compose/composerChoices.ts'

import { ancestorsOf } from '@/entities/work-item/utils/workTree.ts'

import { updateWorkItemFacts } from '@/shared/api/planningApi.ts'
import type { OpenContainer, WorkItem } from '@/shared/api/planningModel.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { fetchOpenContainers } from '@/shared/api/spaceFrameApi.ts'
import { useStandingName } from '@/shared/lib/useStateName.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import ResultNotice from '@/shared/ui/ResultNotice.vue'
import SearchCombobox from '@/shared/ui/SearchCombobox.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  item: WorkItem
  space: PlanningSpaceRef
  reread: () => Promise<unknown>
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const standingName = useStandingName()

const original = props.item
const parent = ref('')
const containers = shallowRef<OpenContainer[]>([])
const loading = ref(true)
const readFailed = ref(false)
const stale = computed(() => props.item.revision !== original.revision)

const byId = computed(() => new Map(containers.value.map((item) => [item.work_item_id, item])))
function awaitingDecision(item: Pick<OpenContainer, 'state'>) {
  return item.state?.category === 'triage' || item.state?.category === 'deferred'
}

function canParent(candidate: OpenContainer) {
  if (candidate.work_item_id === original.parent_id) return false
  const accepted = original.open && original.acceptance && !awaitingDecision(original)
  return [candidate, ...ancestorsOf(candidate, byId.value)].every(
    (part) => part.work_item_id !== original.work_item_id && !(accepted && awaitingDecision(part)),
  )
}

const available = computed(
  () =>
    new Map(
      containers.value
        .filter((candidate) => canParent(candidate))
        .map((candidate) => [candidate.reference, candidate.work_item_id]),
    ),
)
const options = computed(() =>
  parentChoices(containers.value, '', standingName).filter((option) =>
    available.value.has(option.value),
  ),
)
const canSave = computed(
  () => !loading.value && !readFailed.value && !stale.value && available.value.has(parent.value),
)
const { pending, error, submit } = useInspectorMutation(
  () => props.item.work_item_id,
  () => props.reread(),
)
const notice = computed(() => (stale.value ? t('workItem.parentEdit.stale') : error.value))

async function readParents() {
  loading.value = true
  readFailed.value = false
  try {
    containers.value = await fetchOpenContainers(props.space)
  } catch {
    readFailed.value = true
  } finally {
    loading.value = false
  }
}

onMounted(() => void readParents())

async function save() {
  if (!canSave.value || pending.value) return
  const destination = parent.value
  const destinationId = available.value.get(destination)
  const saved = await submit(
    async () => {
      const answer = await updateWorkItemFacts({
        id: original.reference,
        expected_revision: original.revision,
        parent: destination,
      })
      if (answer.parent_id !== destinationId)
        throw new Error('The task stayed under its old parent.')
    },
    () => emit('close'),
  )
  if (!saved) await props.reread()
}
</script>

<template>
  <DialogFrame
    :open="true"
    :title="t('workItem.parentEdit.title')"
    :context="item.reference"
    :close-label="t('workItem.cancel')"
    :busy="pending"
    :error="notice"
    @close="emit('close')"
    @submit="save"
  >
    <ResultNotice
      v-if="readFailed"
      @retry="readParents"
      >{{ t('workItem.parentEdit.readFailed') }}</ResultNotice
    >
    <SearchCombobox
      v-else
      v-model="parent"
      :label="t('workItem.parentEdit.destination')"
      :options="options"
      :empty-label="t('workItem.parentEdit.empty')"
      :waiting="loading"
      :disabled="pending || stale"
    />
    <template #footer>
      <VButton
        :disabled="pending"
        @click="emit('close')"
        >{{ t('workItem.cancel') }}</VButton
      >
      <VButton
        type="submit"
        variant="primary"
        :disabled="!canSave || pending"
      >
        {{ t('workItem.parentEdit.move') }}
      </VButton>
    </template>
  </DialogFrame>
</template>
