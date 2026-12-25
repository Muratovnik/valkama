<script setup lang="ts">
/**
 * The owner's window for one space of the main store: its name, its key, its projects and
 * which of them is the default, saved as one write. The same window creates a space, in two
 * steps: its name and key, then its projects, which may stay none; both are one write at the end,
 * and a refusal of the key or the name brings the first step back.
 *
 * The key is the server's for the name until the reader types one, and can be typed until the
 * space has issued a number: from then on it is in those numbers, and the window shows it as
 * text in the title; while the key's error says why it cannot be sent, which states the
 * key's form, no hint says the form again; the field holds the room of every hint and reason it
 * can come to say, so neither moves what stands under it. A renamed space says what a new name
 * changes under the form, over the foot's buttons and over a refusal there (`DialogFrame`'s
 * note), from the first letter typed, and the foot's buttons move down by its height. No room is
 * held for it: held over the buttons, it stood there as a blank while nothing was renamed, and
 * held under the name, as a gap between the name and the key.
 *
 * A space with no work items can be removed, after a question asked in the window; one with
 * work has no Remove, and where the foot cannot hold all three the way out and the save change
 * lines together. A refused save keeps what was typed and says why through the dialog's own
 * error, seen above the foot's buttons however long the form (`DialogFrame`). A save whose space
 * stood while the registry refused its projects says so above the fields, and its button
 * becomes «Retry binding», which saves the same draft as that space's edit.
 *
 * Its parts are `data-part` `notice` and `remove`.
 */
import { computed, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { draftChanged, projectChoices } from '@/features/space-window/spaceDraft.ts'
import SpaceProjects from '@/features/space-window/SpaceProjects.vue'
import { useSpaceWindowState } from '@/features/space-window/spaceWindowHost.ts'
import { useSpaceWindowForm } from '@/features/space-window/useSpaceWindowForm.ts'

import { failureSentence } from '@/shared/lib/failureWords.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import ConfirmStrip from '@/shared/ui/ConfirmStrip.vue'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

/** Eight of the widest letter, the most room a key of 2 to 8 letters and digits takes. */
const WIDEST_KEY = 'W'.repeat(8)

const { locale, t } = useI18n()
const host = useSpaceWindowState()
const target = computed(() => host?.target.value ?? null)
const opened = computed(() => target.value !== null)
const close = () => host?.close()
const {
  draft,
  error,
  gap,
  keyError,
  keyReasons,
  needsReview,
  notice,
  origin,
  phase,
  registered,
  registryKnown,
  remove,
  retry,
  save,
  saving,
  typeKey,
} = useSpaceWindowForm(target, (outcome, closes) => {
  host?.saved(outcome)
  if (closes) close()
})

const addingProjects = computed(
  () => target.value?.kind === 'edit' && target.value.focus === 'projects',
)
const excluding = ref(false)
const folderOpen = ref(false)
const asking = ref(false)
watch(target, () => {
  asking.value = false
  excluding.value = false
  folderOpen.value = false
})

const ready = computed(() => phase.value === 'ready')
const reading = computed(() => phase.value === 'reading')
/** The step of a creation the reader is on; an edit shows both parts at once. */
const step = ref<1 | 2>(1)
const making = computed(() => ready.value && origin.value === null)
const named = computed(() => !making.value || step.value === 1)
const placed = computed(() => !making.value || step.value === 2)
watch([target, gap, keyError], ([opening, missing, refused], [before]) => {
  if (opening !== before || missing || refused) step.value = 1
})
// The draft is not authoritative until this opening's read has finished.
const editingKey = computed(() => {
  if (ready.value) return origin.value?.key ?? null
  return target.value?.kind === 'edit' ? target.value.space.space_key : null
})
const title = computed(() => {
  const key = editingKey.value
  if (key === null) return t('spaceWindow.create')
  const name = ready.value && origin.value?.name
  const space = name && name !== key ? `${name} (${key})` : key
  return t(addingProjects.value ? 'spaceWindow.addTitle' : 'spaceWindow.editTitle', { space })
})
const renamed = computed(
  () =>
    ready.value &&
    origin.value !== null &&
    gap.value !== 'name' &&
    draft.value.name.trim() !== origin.value.name,
)
const keyLocked = computed(() => origin.value?.keyLocked === true)
/** A typed key other than the space's: an emptied one is no key for the projects to move to. */
const keyMoves = computed(
  () =>
    origin.value !== null &&
    !keyLocked.value &&
    draft.value.key !== '' &&
    draft.value.key !== origin.value.key,
)
/** What the key's field says under it; nothing while its error says why, which states the form. */
const keyHint = computed(() => {
  if (keyError.value) return ''
  if (keyMoves.value) return t('spaceWindow.keyMoves', { key: draft.value.key })
  return draft.value.key
    ? t('spaceWindow.keyHint', { key: draft.value.key })
    : t('spaceWindow.reasons.key_invalid')
})
/**
 * Every hint and reason the key's field can come to say, whose room it holds from the start, so
 * a reason appearing or another taking its place moves nothing under the field: given room only
 * while it stood, a reason a line longer than the hint pushed the projects down. The hint that
 * names the key holds the room of the widest key there can be.
 */
const keyWords = computed(() => ({
  hints: [
    t('spaceWindow.keyHint', { key: WIDEST_KEY }),
    t('spaceWindow.reasons.key_invalid'),
    ...(origin.value ? [t('spaceWindow.keyMoves', { key: WIDEST_KEY })] : []),
  ],
  errors: keyReasons.value,
}))
const choices = computed(() =>
  projectChoices(draft.value, registered.value, origin.value?.ref ?? null, locale.value),
)
const takenIds = computed(() => registered.value.map((project) => project.project_id))
const removable = computed(
  () =>
    registryKnown.value &&
    !needsReview.value &&
    !addingProjects.value &&
    origin.value !== null &&
    origin.value.workItems === 0,
)
/** Saved as it stands, the edit would change nothing: its button waits for a change. */
const unchanged = computed(
  () => origin.value !== null && !notice.value && !draftChanged(draft.value, origin.value),
)
/**
 * The name alone can be saved without a project list. A key change moves every binding.
 */
const sendable = computed(
  () =>
    ready.value &&
    placed.value &&
    !folderOpen.value &&
    !excluding.value &&
    !asking.value &&
    !saving.value &&
    !needsReview.value &&
    gap.value === null &&
    !keyError.value &&
    !unchanged.value &&
    (registryKnown.value || (origin.value !== null && !keyMoves.value)),
)
/** The first step holds a name and a key that can be sent, and the projects can be chosen. */
const passable = computed(
  () => ready.value && gap.value === null && !keyError.value && registryKnown.value,
)
const goes = computed(() => (named.value && making.value ? passable.value : sendable.value))
function submit() {
  if (!goes.value) return
  if (sendable.value) save()
  else step.value = 2
}
const subtitle = computed(() =>
  making.value ? t('spaceWindow.step', { step: step.value }) : undefined,
)
/** Nothing chosen yet is what the second step is for, so its search is ready at once. */
const searchReady = computed(
  () => addingProjects.value || (making.value && !draft.value.projects.length),
)
const registryLine = computed(() =>
  t(origin.value === null ? 'spaceWindow.registryUnreadableNew' : 'spaceWindow.registryUnreadable'),
)
const closeLabel = computed(() =>
  notice.value || needsReview.value ? t('spaceWindow.close') : t('spaceWindow.cancel'),
)
const busy = computed(() => saving.value || reading.value)
/**
 * What a new name changes, said over the foot while the name differs from the space's, and
 * nothing before: the form above stays where it stood, and the foot moves down by its height.
 */
const renameNote = computed(() => (renamed.value ? t('spaceWindow.renamed') : ''))
const renameDetail = computed(() => (renamed.value ? t('spaceWindow.renameDetail') : undefined))
const renameHintId = useId()
/** The name is described by what a new name changes while it stands, and by nothing before. */
const nameDescribedBy = computed(() => (renamed.value ? renameHintId : undefined))
/**
 * A new space's caret goes into its name as the field appears: the reader opened the window
 * to type one. An edit leaves focus where the dialog puts it.
 */
const nameField = useTemplateRef<{ control: () => HTMLInputElement | null }>('nameField')
watch(
  nameField,
  (shown) => {
    if (origin.value === null) placeFocus(shown?.control())
  },
  { flush: 'post' },
)
/** Typed and not yet in the space: a project chosen for a new one comes back at a press. */
const unsaved = computed(() => {
  if (!ready.value) return false
  return origin.value === null
    ? Boolean(draft.value.name.trim() || draft.value.key)
    : draftChanged(draft.value, origin.value)
})
const backs = computed(() => making.value && step.value === 2)
/** The foot's way out: to the step before, where there is one, else out of the window. */
function goBack(leave: () => void) {
  if (backs.value) step.value = 1
  else leave()
}
const leaveLabel = computed(() => (backs.value ? t('spaceWindow.back') : closeLabel.value))
const submitLabel = computed(() => {
  if (making.value) {
    if (step.value === 1) return t('spaceWindow.next')
    return t(draft.value.projects.length ? 'spaceWindow.createButton' : 'spaceWindow.createBare')
  }
  return t(
    notice.value && !renamed.value && !keyMoves.value
      ? 'spaceWindow.retryBinding'
      : 'spaceWindow.save',
  )
})
</script>

<template>
  <DialogFrame
    :open="opened"
    :title="title"
    :subtitle="subtitle"
    :close-label="closeLabel"
    :busy="busy"
    :writing="saving"
    :error="error"
    :note="renameNote"
    :note-id="renameHintId"
    :unsaved="unsaved"
    steady-scroll
    @close="!saving && close()"
    @submit="submit"
  >
    <p
      v-if="notice"
      class="space-notice"
      role="status"
      data-part="notice"
    >
      {{ failureSentence(notice) }}
    </p>
    <FailureAnswer
      v-if="notice"
      :failure="notice"
    />
    <WaitPlace
      form="fields"
      :waiting="reading"
      announced
    >
      <div
        v-if="phase === 'failed'"
        class="space-failed"
        role="alert"
      >
        <p class="space-failed-text">{{ t('spaceWindow.readFailed') }}</p>
        <VButton @click="retry">{{ t('platform.actions.retry') }}</VButton>
      </div>
      <template v-else>
        <template v-if="named && !addingProjects">
          <VTextInput
            ref="nameField"
            v-model="draft.name"
            autocomplete="off"
            :disabled="saving"
            :label="t('spaceWindow.name')"
            :maxlength="TEXT_LIMITS.title"
            :describedby="nameDescribedBy"
            :detail="renameDetail"
          />
          <VTextInput
            v-if="!keyLocked"
            autocomplete="off"
            :model-value="draft.key"
            :disabled="saving"
            :label="t('spaceWindow.key')"
            :spellcheck="false"
            :hint="keyHint"
            :error="keyError"
            :held-words="keyWords"
            @update:model-value="typeKey"
          />
        </template>
        <SpaceProjects
          v-if="placed && registryKnown"
          v-model="draft"
          v-model:excluding="excluding"
          v-model:folder-open="folderOpen"
          :saved-ids="origin?.projects"
          :focus-add="searchReady"
          :choices="choices"
          :disabled="saving || asking"
          :taken-ids="takenIds"
        />
        <p
          v-if="!registryKnown"
          class="space-registry-unread"
          role="status"
        >
          {{ registryLine }}
        </p>
        <ConfirmStrip
          v-if="asking && origin && !needsReview"
          tone="danger"
          :message="t('spaceWindow.removeAsk', { key: origin.key })"
          :cancel-label="t('spaceWindow.removeKeep')"
          :confirm-label="t('spaceWindow.removeGo')"
          @cancel="asking = false"
          @confirm="remove"
        />
      </template>
    </WaitPlace>
    <template #footer="{ leave }">
      <VButton
        v-if="ready && removable && !asking && !folderOpen && !excluding"
        class="space-remove"
        variant="danger"
        data-part="remove"
        :disabled="saving"
        @click="asking = true"
        >{{ t('spaceWindow.remove') }}</VButton
      >
      <span class="space-foot-pair">
        <VButton
          :disabled="saving"
          @click="goBack(leave)"
          >{{ leaveLabel }}</VButton
        >
        <VButton
          variant="primary"
          type="submit"
          :disabled="!goes"
          >{{ submitLabel }}</VButton
        >
      </span>
    </template>
  </DialogFrame>
</template>

<style scoped>
/* The way out and the save change lines together: where the foot cannot hold all three, Remove
   stands alone on the first line and the two on the next, rather than the save alone. */
.space-foot-pair {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  justify-content: flex-end;
}

.space-notice {
  padding: var(--space-3) var(--space-4);
  margin: 0;
  font-size: var(--font-size-interface);
  background: var(--color-surface-muted);
  border-radius: var(--radius-card);
}

.space-failed-text,
.space-registry-unread {
  margin: 0;
  color: var(--color-text-muted);
}

.space-failed {
  display: grid;
  gap: var(--space-3);
  justify-items: start;
}

/* Remove stands apart from the way out and the save, at the foot's start. */
.space-remove {
  margin-inline-end: auto;
}
</style>
