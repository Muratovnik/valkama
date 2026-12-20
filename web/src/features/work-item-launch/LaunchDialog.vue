<script setup lang="ts">
/**
 * Start one attempt, offering only what the chosen client will accept.
 *
 * Every list here comes from `/api/execution/capabilities` rather than from a
 * literal in this file, and that is the point of the layer. A hard-coded form
 * offers every client every option and lets the client refuse afterwards: it
 * offered Codex an effort called `max`, which that client rejects, and hid
 * `minimal`, which it accepts. It also offered the executor role identically on
 * both clients, though only one of them can actually take delegation away.
 *
 * A client that is not installed stays in the chooser and says why. Removing it
 * would make a machine with no Codex look like a Valkama that has never heard
 * of Codex, which is a different and wrong answer.
 */
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { MAX_MODEL_CHARS, MAX_REPO_CHARS } from '@/shared/api/executionModel.ts'
import type { ExecutionCapabilities, ExecutionDriver } from '@/shared/api/executionModel.ts'
import { referencedTitleRuns } from '@/shared/lib/titleRuns.ts'
import type { LaunchPacket } from '@/shared/types/launch.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import SelectionControl from '@/shared/ui/SelectionControl.vue'
import VButton from '@/shared/ui/VButton.vue'
import VField from '@/shared/ui/VField.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  busy: boolean
  capabilities: ExecutionCapabilities | null
  error: string
  open: boolean
  reference: string
  repo: string
  title: string
  historyChecked?: boolean
  historyFailed?: boolean
  writeUnconfirmed?: boolean
  writing?: boolean
}>()

const emit = defineEmits<{
  'acknowledge-write': []
  'close': []
  'submit': [packet: LaunchPacket]
}>()

const { t } = useI18n()
const modelListId = `launch-models-${useId()}`

const client = ref('')
const role = ref('executor')
const environment = ref('workdir')
const enteredRepo = ref<string | null>(null)
const repo = computed({
  get: () => enteredRepo.value ?? props.repo,
  set: (value: string) => {
    enteredRepo.value = value
  },
})
const branch = ref('')
const distro = ref('')
const model = ref('')
const effort = ref('')
const expectedEffect = ref('change_required')
const reviewMode = ref('')
const prompt = ref('')
type SingleLine = 'branch' | 'distro' | 'model' | 'repo'
const refusedLines = ref(new Set<SingleLine>())

// A single-line input replaces pasted line breaks before the input event.
// Refuse that replacement while the original text is still available.
function singleLine(field: SingleLine) {
  const clear = () => refusedLines.value.delete(field)
  function receive(event: ClipboardEvent | DragEvent) {
    const data = 'clipboardData' in event ? event.clipboardData : event.dataTransfer
    if (!/[\r\n]/u.test(data?.getData('text/plain') ?? '')) return
    event.preventDefault()
    refusedLines.value.add(field)
  }
  // An optional field can already be empty, so clearing it need not send an input event.
  function keydown(event: KeyboardEvent) {
    if (event.key !== 'Backspace' && event.key !== 'Delete') return
    if (event.target instanceof HTMLInputElement && !event.target.value) clear()
  }
  return { paste: receive, drop: receive, input: clear, keydown }
}

const drivers = computed<readonly ExecutionDriver[]>(() => {
  const entries = props.capabilities?.drivers ?? []
  return environment.value === 'wsl'
    ? entries.map((entry) => ({ ...entry, ...entry.wsl }))
    : entries
})

const driver = computed(() => drivers.value.find((entry) => entry.client === client.value) ?? null)

watch(
  () => props.reference,
  () => {
    refusedLines.value.clear()
    client.value = ''
    role.value = ''
    environment.value = ''
    expectedEffect.value = ''
    enteredRepo.value = null
    branch.value = ''
    distro.value = ''
    model.value = ''
    effort.value = ''
    reviewMode.value = ''
    prompt.value = ''
  },
  { immediate: true },
)

watch(
  [() => props.open, () => props.reference, () => props.capabilities],
  ([isOpen, , capabilities]) => {
    if (!isOpen || !capabilities) return
    if (!capabilities.environments.includes(environment.value))
      environment.value = capabilities.environments[0] ?? 'workdir'
    if (!driver.value) {
      const ready = drivers.value.find((entry) => entry.health === 'ready')
      const next = ready?.client ?? capabilities.drivers[0]?.client ?? ''
      if (client.value) selectClient(next)
      else client.value = next
    }
    if (!capabilities.roles.includes(role.value)) role.value = capabilities.roles[0] ?? 'executor'
    if (!capabilities.expected_effects.includes(expectedEffect.value))
      expectedEffect.value = capabilities.expected_effects[0] ?? 'change_required'
  },
  { immediate: true },
)

function selectClient(next: string) {
  refusedLines.value.delete('model')
  client.value = next
  effort.value = ''
  model.value = ''
}

const clientOptions = computed<ChoiceOption[]>(() =>
  drivers.value.map((entry) => ({
    value: entry.client,
    label:
      entry.health === 'ready'
        ? entry.client
        : t('launch.clientUnavailable', { client: entry.client }),
  })),
)

const roleOptions = computed<ChoiceOption[]>(() =>
  (props.capabilities?.roles ?? []).map((value) => ({ value, label: t(`launch.role.${value}`) })),
)

const environmentOptions = computed<ChoiceOption[]>(() =>
  (props.capabilities?.environments ?? []).map((value) => ({
    value,
    label: t(`launch.environment.${value}`),
  })),
)

const effortOptions = computed<ChoiceOption[]>(() => [
  { value: '', label: t('launch.clientDefault') },
  ...(driver.value?.efforts ?? []).map((value) => ({ value, label: value })),
])

const effectOptions = computed<ChoiceOption[]>(() =>
  (props.capabilities?.expected_effects ?? []).map((value) => ({
    value,
    label: t(`launch.effect.${value}`),
  })),
)

const reviewOptions = computed<ChoiceOption[]>(() =>
  (props.capabilities?.review_modes ?? []).map((value) => ({
    value,
    label: value ? t(`launch.review.${value}`) : t('launch.review.none'),
  })),
)

/** A `list` pointing at an empty datalist opens on nothing, so it must be absent. */
const modelListMark = computed(() => (driver.value?.models.length ? modelListId : undefined))

/**
 * What this client cannot honour, said before the attempt rather than after it.
 * Each line is a capability the driver reports false, so the note appears and
 * disappears with the chooser instead of being a sentence about one client.
 */
const advisories = computed(() => {
  const chosen = driver.value
  if (!chosen) return []
  const notes: string[] = []
  if (chosen.health !== 'ready') notes.push(chosen.unavailable_reason)
  else if (environment.value === 'wsl') notes.push(t('launch.advisoryWsl'))
  if (role.value === 'executor' && !chosen.mechanical_executor)
    notes.push(t('launch.advisoryExecutor', { client: chosen.client }))
  if (!chosen.assigns_session_identity) notes.push(t('launch.advisoryIdentity'))
  if (chosen.telemetry_configuration === 'client-config')
    notes.push(t('launch.advisoryTelemetry', { client: chosen.client }))
  return notes
})

/** What a review of this mode must return, as one readable sentence fragment. */
const verdicts = computed(() =>
  reviewMode.value ? (props.capabilities?.review_verdicts[reviewMode.value] ?? []).join(', ') : '',
)

// Native maxlength clips pasted text before the owner can see what would be sent.
function argumentError(value: string, limit: number, multiline: boolean) {
  let position = 0
  for (const character of value) {
    position++
    if (position > limit) return t('launch.tooLong', { limit })
    if (multiline && '\r\n\t'.includes(character)) continue
    if (/[\p{Cc}\p{Cs}]/u.test(character)) return t('launch.unsupportedCharacter', { position })
  }
  return ''
}

function fieldError(field: SingleLine, value: string, limit: number) {
  if (refusedLines.value.has(field)) return t('launch.singleLine')
  if (field === 'model' && (value.startsWith('-') || value !== value.trim()))
    return t('launch.invalidModel')
  return argumentError(value, limit, false)
}
// Keep a draft for each destination, but only validate and send the visible one.
const chosenBranch = computed(() => (environment.value === 'worktree' ? branch.value : null))
const chosenDistro = computed(() => (environment.value === 'wsl' ? distro.value : null))
const repoError = computed(() => fieldError('repo', repo.value, MAX_REPO_CHARS))
const branchError = computed(() =>
  chosenBranch.value === null ? '' : fieldError('branch', chosenBranch.value, 120),
)
const distroError = computed(() =>
  chosenDistro.value === null ? '' : fieldError('distro', chosenDistro.value, 64),
)
const modelError = computed(() => fieldError('model', model.value, MAX_MODEL_CHARS))
const promptError = computed(() =>
  argumentError(prompt.value, props.capabilities?.max_prompt_chars ?? 8000, true),
)

const submittable = computed(
  () =>
    !props.busy &&
    !props.writing &&
    !props.writeUnconfirmed &&
    driver.value?.health === 'ready' &&
    repo.value.trim().length > 0 &&
    !repoError.value &&
    !branchError.value &&
    !distroError.value &&
    !modelError.value &&
    !promptError.value,
)

const writeAction = computed(() =>
  t(props.historyChecked ? 'launch.discardDraft' : 'launch.checkHistory'),
)
const writeWarning = computed(() => (props.historyFailed ? t('launch.checkFailed') : undefined))

function submit() {
  if (!submittable.value) return
  emit('submit', {
    work_item: props.reference,
    client: client.value,
    role: role.value as LaunchPacket['role'],
    environment: environment.value as LaunchPacket['environment'],
    repo: repo.value.trim(),
    branch: chosenBranch.value?.trim() ?? '',
    distro: chosenDistro.value?.trim() ?? '',
    model: model.value,
    effort: effort.value,
    expected_effect: expectedEffect.value as LaunchPacket['expected_effect'],
    review_mode: reviewMode.value as LaunchPacket['review_mode'],
    prompt: prompt.value,
  })
}
</script>

<template>
  <DialogFrame
    :open="open"
    :busy="busy"
    :writing="writing"
    :write-unconfirmed="writeUnconfirmed"
    :write-action="writeAction"
    :write-warning="writeWarning"
    :error="error"
    :title="t('launch.title')"
    :subtitle="t('launch.subtitle')"
    :context="referencedTitleRuns(reference, title)"
    :close-label="t('workItem.cancel')"
    @acknowledge-write="emit('acknowledge-write')"
    @close="emit('close')"
    @submit="submit"
  >
    <div class="launch-grid">
      <VField
        as="div"
        :label="t('launch.client')"
      >
        <SelectionControl
          mode="combobox"
          :options="clientOptions"
          :label="t('launch.client')"
          :model-value="client"
          :disabled="writing"
          @update:model-value="selectClient"
        />
      </VField>
      <VField
        as="div"
        :label="t('launch.roleLabel')"
      >
        <SelectionControl
          v-model="role"
          mode="combobox"
          :disabled="writing"
          :options="roleOptions"
          :label="t('launch.roleLabel')"
        />
      </VField>
      <VField
        as="div"
        :label="t('launch.environmentLabel')"
      >
        <SelectionControl
          v-model="environment"
          mode="combobox"
          :disabled="writing"
          :options="environmentOptions"
          :label="t('launch.environmentLabel')"
        />
      </VField>
      <VField
        as="div"
        :label="t('launch.effort')"
      >
        <SelectionControl
          v-model="effort"
          mode="combobox"
          :disabled="writing"
          :options="effortOptions"
          :label="t('launch.effort')"
        />
      </VField>
      <div class="launch-model">
        <VTextInput
          v-model="model"
          :disabled="writing"
          :label="t('launch.model')"
          :list="modelListMark"
          :error="modelError"
          :placeholder="t('launch.clientDefault')"
          v-on="singleLine('model')"
        />
        <datalist
          v-if="driver?.models.length"
          :id="modelListId"
        >
          <option
            v-for="name in driver.models"
            :key="name"
            :value="name"
          />
        </datalist>
      </div>
      <VField
        as="div"
        :label="t('launch.effectLabel')"
      >
        <SelectionControl
          v-model="expectedEffect"
          mode="combobox"
          :disabled="writing"
          :options="effectOptions"
          :label="t('launch.effectLabel')"
        />
      </VField>
      <VField
        as="div"
        :label="t('launch.reviewLabel')"
      >
        <SelectionControl
          v-model="reviewMode"
          mode="combobox"
          :disabled="writing"
          :options="reviewOptions"
          :label="t('launch.reviewLabel')"
        />
      </VField>
      <VTextInput
        v-if="environment === 'worktree'"
        v-model="branch"
        :disabled="writing"
        :label="t('launch.branch')"
        :hint="t('launch.branchHint')"
        :error="branchError"
        v-on="singleLine('branch')"
      />
      <VTextInput
        v-if="environment === 'wsl'"
        v-model="distro"
        :disabled="writing"
        :label="t('launch.distro')"
        :hint="t('launch.distroHint')"
        :error="distroError"
        v-on="singleLine('distro')"
      />
    </div>

    <VTextInput
      v-model="repo"
      class="launch-wide"
      :disabled="writing"
      :label="t('launch.repo')"
      :hint="t('launch.repoHint')"
      :error="repoError"
      v-on="singleLine('repo')"
    />
    <VTextInput
      v-model="prompt"
      class="launch-wide"
      :disabled="writing"
      :label="t('launch.prompt')"
      :hint="t('launch.promptHint')"
      :rows="5"
      :error="promptError"
    />

    <p
      v-if="verdicts"
      class="launch-note"
    >
      {{ t('launch.verdicts', { verdicts }) }}
    </p>
    <ul
      v-if="advisories.length"
      class="launch-advisories"
    >
      <li
        v-for="note in advisories"
        :key="note"
      >
        {{ note }}
      </li>
    </ul>

    <template #footer>
      <VButton
        :disabled="writing"
        @click="emit('close')"
        >{{ t('workItem.cancel') }}</VButton
      >
      <VButton
        variant="primary"
        type="submit"
        :disabled="!submittable"
      >
        {{ t('launch.start') }}
      </VButton>
    </template>
  </DialogFrame>
</template>

<style scoped>
.launch-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
}

.launch-model {
  min-width: 0;
}

.launch-wide {
  margin-top: var(--space-4);
}

.launch-note {
  margin: var(--space-3) 0 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.launch-advisories {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: var(--space-3) 0 0;
  color: var(--color-warning);
  font: var(--font-detail);
  list-style: none;
}

@container overlay (width >= 600px) {
  .launch-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
