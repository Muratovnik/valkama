<script setup lang="ts">
/** The return carries this exact preview only after the owner includes it for this request. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ReviewNoteBundle from '@/entities/work-item/components/ReviewNoteBundle.vue'
import {
  includeNotes,
  noteKey,
  notesFor,
  notesToSend,
  removeNote,
  withNotes,
} from '@/entities/work-item/utils/reviewNotes.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { planningSpaceEntity } from '@/shared/api/platformPlanningRefs.ts'
import ToggleChip from '@/shared/ui/ToggleChip.vue'

const props = defineProps<{
  disabled: boolean
  entry: InputRequestEntry
  item: WorkItem
  note: string
}>()
const { t } = useI18n()
const key = computed(() =>
  noteKey(planningSpaceEntity(props.entry.target.space_ref).resource_id, props.item.work_item_id),
)
const rows = computed(() => notesFor(key.value))
const included = computed(() => notesToSend(key.value, props.entry.request.request_id) !== null)
const fits = computed(() => withNotes(props.note, rows.value).length <= 8000)
</script>

<template>
  <section
    v-if="rows.length"
    :aria-label="t('reviewLines.drafts')"
  >
    <strong>{{ t('reviewLines.drafts') }}</strong>
    <ReviewNoteBundle
      :rows="rows"
      :target="entry.target"
      :draft="!disabled"
      @remove="removeNote(key, $event)"
    />
    <p
      v-if="!fits"
      role="status"
    >
      {{ t('reviewLines.full') }}
    </p>
    <ToggleChip
      :pressed="included"
      :disabled="disabled || (!fits && !included)"
      @toggle="includeNotes(key, entry.request.request_id, !included)"
      >{{ t('reviewLines.include') }}</ToggleChip
    >
  </section>
</template>
