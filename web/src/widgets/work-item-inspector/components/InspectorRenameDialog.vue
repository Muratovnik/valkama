<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useInspectorMutation } from '@/widgets/work-item-inspector/utils/useInspectorMutation.ts'

import { updateWorkItemFacts } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{ item: WorkItem; reread: () => Promise<unknown> }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()

// The write uses the revision the operator started from, even if the card is read again.
const original = props.item
const draft = ref(original.title)
const title = computed(() => draft.value.trim())
const stale = computed(() => props.item.revision !== original.revision)
const changed = computed(() => title.value !== original.title)
const canSave = computed(
  () =>
    !stale.value &&
    Boolean(title.value) &&
    !overLimit(title.value, TEXT_LIMITS.title) &&
    changed.value,
)
const { pending, error, submit } = useInspectorMutation(
  () => props.item.work_item_id,
  () => props.reread(),
)
const notice = computed(() =>
  stale.value ? t('workItem.rename.stale', { title: props.item.title }) : error.value,
)

async function save() {
  if (!canSave.value || pending.value) return
  const saved = await submit(
    () =>
      updateWorkItemFacts({
        id: original.reference,
        expected_revision: original.revision,
        title: title.value,
      }),
    () => emit('close'),
  )
  if (!saved) await props.reread()
}
</script>

<template>
  <DialogFrame
    :open="true"
    :title="t('workItem.rename.title')"
    :context="item.reference"
    :close-label="t('workItem.cancel')"
    :busy="pending"
    :error="notice"
    :unsaved="changed"
    @close="emit('close')"
    @submit="save"
  >
    <VTextInput
      v-model="draft"
      :label="t('workItem.title')"
      :maxlength="TEXT_LIMITS.title"
      :disabled="pending"
      focus-on-open
      wraps
    />
    <template #footer="{ leave }">
      <VButton
        :disabled="pending"
        @click="leave"
        >{{ t('workItem.cancel') }}</VButton
      >
      <VButton
        type="submit"
        variant="primary"
        :disabled="!canSave || pending"
        >{{ t('workItem.rename.save') }}</VButton
      >
    </template>
  </DialogFrame>
</template>
