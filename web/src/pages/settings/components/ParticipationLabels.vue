<script setup lang="ts">
/**
 * The labels group of the Participation tab: a row for each label that has a rule or a
 * description in the scope on show, and a field that adds a rule to another one.
 *
 * Only labels with a rule are listed: a space may carry any number of labels, and few of them
 * have one. A new rule is found among the labels the scope's work carries, or typed whole. A
 * rule has two fields — whether its findings are ready at once, and what the label means —
 * and a scope keeps each one or takes it from above on its own, so a change of one field
 * leaves the other as the scope's record has it. In a space a label inherits the shared rule until
 * one of its fields is changed there, as every scoped row does, and the row's way back gives the
 * whole rule back. In the shared scope «Remove rule» takes a rule away; its row leaves with
 * the server's answer, and a refusal keeps it with the reason under it. A row that leaves
 * while the focus is in it hands the focus to the field that adds a rule.
 *
 * Each row carries `data-participation-label` with its label, the hook a check selects it by.
 */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import SettingsGroup from '@/pages/settings/components/SettingsGroup.vue'
import SettingsRow from '@/pages/settings/components/SettingsRow.vue'
import SettingsScopedRow from '@/pages/settings/components/SettingsScopedRow.vue'
import type { LabelRule } from '@/pages/settings/composables/useParticipation.ts'

import { useLabelError } from '@/entities/work-item/composables/useLabelError.ts'

import type { ParticipationLabel } from '@/shared/api/participationApi.ts'
import { collatorOf } from '@/shared/lib/collator.ts'
import { enterCommits } from '@/shared/lib/enterCommits.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import SearchCombobox from '@/shared/ui/SearchCombobox.vue'
import ToggleSwitch from '@/shared/ui/ToggleSwitch.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  failedLabels: readonly (LabelRule & { descriptionDraft?: string })[]
  /** The labels the work of the scope carries, the most used first. */
  known: readonly string[]
  /** Until they have been read, a label the list lacks may still be in use. */
  knownRead: 'failed' | 'reading' | 'read'
  rules: readonly ParticipationLabel[]
  scope: 'global' | 'space'
  failureOf: (label: string) => FailureWords
}>()

const emit = defineEmits<{
  /** Take the scope's own rule off a label; the rule as it stood is what brings it back. */
  drop: [rule: LabelRule]
  edit: [edit: LabelRule, descriptionDraft?: string]
}>()

const { locale, t } = useI18n()
const orderedRules = computed(() => {
  const { compare } = collatorOf(locale.value)
  return [...props.rules].sort((a, b) => compare(a.label, b.label))
})
const labelError = useLabelError()

/** What is typed into a description until it is left, by label. */
const drafts = ref(new Map<string, string>())
const picked = ref<string[]>([])

const addRow = useTemplateRef<{ $el: HTMLElement }>('addRow')
/** The label whose row last took the focus; not shown, so not reactive. */
let focusedIn: string | null = null

/* A focused control that leaves the page leaves the focus nowhere, on the body. */
watch(
  () => orderedRules.value.map((rule) => rule.label),
  async (labels, previous) => {
    for (const label of previous) if (!labels.includes(label)) drafts.value.delete(label)
    if (focusedIn === null || labels.includes(focusedIn)) return
    focusedIn = null
    await nextTick()
    if (focusOnNothing()) placeFocus(addRow.value?.$el.querySelector<HTMLInputElement>('input'))
  },
)

// Already configured labels must participate in matching. Otherwise typing
// one by hand offers to create it and overwrites its description.
const ruled = computed(() => new Set(orderedRules.value.map((rule) => rule.label)))
const failedAdds = computed(() =>
  props.failedLabels
    .filter(({ label }) => !ruled.value.has(label))
    .map((edit) => ({
      ...edit,
      hint: drafts.value.get(edit.label) ?? edit.description ?? '',
    })),
)
const nothingFound = computed(() =>
  t(`settings.participation.labels.${props.knownRead === 'failed' ? 'unread' : 'none'}`),
)
const waiting = computed(() => props.knownRead === 'reading')
const options = computed(() =>
  [...new Set([...props.known, ...ruled.value])].map((label) => ({
    value: label,
    label,
    disabled: ruled.value.has(label),
  })),
)

function hintOf(rule: ParticipationLabel): string {
  if (rule.description) return rule.description
  return t(
    rule.ready ? 'settings.participation.labels.ready' : 'settings.participation.labels.waits',
  )
}

function readyWords(ready: boolean): string {
  return t(
    ready ? 'settings.participation.labels.readyOn' : 'settings.participation.labels.readyOff',
  )
}

/** In the shared scope the rule is always its own; in a space while it sets a field itself. */
function ownOf(rule: ParticipationLabel): boolean | null {
  return props.scope === 'global' || rule.own.ready || rule.own.description ? rule.ready : null
}

/** The shared rule's answer, which a space inherits; nothing in the shared scope. */
function inheritedOf(rule: ParticipationLabel): boolean | undefined {
  return props.scope === 'space' ? rule.inherited.ready : undefined
}

/** Each field the way back takes from the space: named by one alone, it took the other unsaid. */
function givesBack(rule: ParticipationLabel): string {
  const fields: string[] = []
  if (rule.own.ready) fields.push(readyWords(rule.inherited.ready))
  if (rule.own.description)
    fields.push(
      t(`settings.participation.labels.${rule.inherited.description ? 'itsWords' : 'noWords'}`),
    )
  return fields.join(', ')
}

function isReady(value: boolean | null): boolean {
  return value === true
}

/**
 * A new write clears the whole row's failure, even when only readiness changes: the rejected
 * text is kept until a retry or the row's removal.
 */
function keepRefused(label: string) {
  const refused = refusedDrafts.value.get(label)
  if (refused !== undefined && !drafts.value.has(label)) drafts.value.set(label, refused)
}

function write(label: string, ready: boolean | null, description: string | null) {
  keepRefused(label)
  emit('edit', { label, ready, description })
}

/*
 * A change of one field writes the other as the scope's own record holds it: null where the
 * record leaves it to the rule above, so that it stays inherited and follows that rule later.
 */
function writeReady(rule: ParticipationLabel, ready: boolean) {
  write(rule.label, ready, rule.own.description ? rule.description : null)
}

/** A changed answer becomes the scope's own; null lets the whole rule inherit. */
function setOwn(rule: ParticipationLabel, ready: boolean | null) {
  if (ready === null) drop(rule)
  else writeReady(rule, ready)
}

const refusedDrafts = computed(
  () => new Map(props.failedLabels.map((edit) => [edit.label, edit.descriptionDraft])),
)

function descriptionDraft(label: string) {
  return drafts.value.get(label) ?? refusedDrafts.value.get(label)
}

const labelDescription = (rule: ParticipationLabel) =>
  descriptionDraft(rule.label) ?? rule.description ?? ''

function draftDescription(label: string, value: string) {
  drafts.value.set(label, value)
}

function commitDescription(rule: ParticipationLabel) {
  const typed = descriptionDraft(rule.label)
  // A longer one stays in its field, which says why, until it is shortened.
  if (typed === undefined || overLimit(typed.trim(), TEXT_LIMITS.description)) return
  drafts.value.delete(rule.label)
  const description = typed.trim() || null
  if (description === rule.description && refusedDrafts.value.get(rule.label) === undefined) return
  const ready = rule.own.ready ? rule.ready : null
  emit('edit', { label: rule.label, ready, description }, typed)
}

function press(event: KeyboardEvent, rule: ParticipationLabel) {
  if (enterCommits(event)) commitDescription(rule)
}

/** Takes the scope's own rule away: the shared one is gone, and a space reads the shared one. */
function drop(rule: ParticipationLabel) {
  keepRefused(rule.label)
  emit('drop', {
    label: rule.label,
    ready: props.scope === 'global' || rule.own.ready ? rule.ready : null,
    description: rule.own.description ? rule.description : null,
  })
}

/** A label chosen or typed gets a rule that its findings are ready at once. */
function add(values: string[]) {
  const label = values.at(-1)?.trim()
  picked.value = []
  if (!label || ruled.value.has(label)) return
  const failed = failedAdds.value.find((edit) => edit.label === label)
  if (failed) retryAdd(failed)
  else write(label, true, null)
}

function retryAdd(edit: LabelRule) {
  const typed = drafts.value.get(edit.label)
  write(edit.label, edit.ready, typed === undefined ? edit.description : typed.trim() || null)
}
</script>

<template>
  <SettingsGroup :title="t('settings.participation.labels.title')">
    <SettingsScopedRow
      v-for="rule in orderedRules"
      :key="rule.label"
      :data-participation-label="rule.label"
      :label="rule.label"
      :hint="hintOf(rule)"
      :scope="scope"
      :own="ownOf(rule)"
      :inherited="inheritedOf(rule)"
      :failure="failureOf(rule.label)"
      :gives-back="givesBack(rule)"
      :words-of="readyWords"
      wide
      @focusin="focusedIn = rule.label"
      @update:own="(ready) => setOwn(rule, ready)"
    >
      <template #default="{ names, value, update }">
        <ToggleSwitch
          :aria-describedby="names['aria-describedby']"
          :aria-labelledby="names['aria-labelledby']"
          :label="t('settings.participation.labels.readyName', { label: rule.label })"
          :model-value="isReady(value)"
          :on-label="t('settings.participation.labels.readyOn')"
          :off-label="t('settings.participation.labels.readyOff')"
          @update:model-value="update"
        />
        <VTextInput
          class="participation-description"
          :label="t('settings.participation.labels.description', { label: rule.label })"
          :placeholder="t('settings.participation.labels.describe')"
          :maxlength="TEXT_LIMITS.description"
          :model-value="labelDescription(rule)"
          hide-label
          @update:model-value="(typed) => draftDescription(rule.label, typed)"
          @focusout="commitDescription(rule)"
          @keydown="press($event, rule)"
        />
        <VButton
          v-if="scope === 'global'"
          class="participation-remove"
          variant="ghost"
          size="compact"
          :aria-label="t('settings.participation.labels.removeName', { label: rule.label })"
          @click="drop(rule)"
        >
          {{ t('settings.participation.labels.remove') }}
        </VButton>
      </template>
    </SettingsScopedRow>
    <SettingsRow
      v-for="edit in failedAdds"
      :key="edit.label"
      :data-participation-label="edit.label"
      :label="edit.label"
      :hint="edit.hint"
      :failure="failureOf(edit.label)"
    >
      <VButton
        variant="secondary"
        size="compact"
        @click="retryAdd(edit)"
      >
        {{ t('platform.actions.retry') }}
      </VButton>
    </SettingsRow>
    <p
      v-if="rules.length === 0 && failedAdds.length === 0"
      class="participation-labels-empty"
    >
      {{ t('settings.participation.labels.empty') }}
    </p>
    <SettingsRow
      ref="addRow"
      :label="t('settings.participation.labels.add')"
    >
      <SearchCombobox
        :model-value="picked"
        :label="t('settings.participation.labels.add')"
        :placeholder="t('settings.participation.labels.find')"
        :options="options"
        :empty-label="nothingFound"
        :waiting="waiting"
        :create-label="(label) => t('settings.participation.labels.create', { label })"
        :max="1"
        :create-error="labelError"
        hide-label
        @update:model-value="add"
      />
    </SettingsRow>
  </SettingsGroup>
</template>

<style scoped>
.participation-description {
  width: 100%;
}

/* The choice column stacks its controls with no gap; the switch keeps its own room. */
.participation-remove {
  margin-top: var(--space-2);
}

.participation-labels-empty {
  padding: var(--space-3) var(--space-4);
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
