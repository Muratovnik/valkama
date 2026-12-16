<script setup lang="ts">
/** Each row describes one client installation. The name alone can match several observations. */
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { SkillClient, SkillInstallation } from '@/shared/api/skillProfileApi.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { holdsTerm, termOf } from '@/shared/lib/textFold.ts'
import { useMoreRows } from '@/shared/lib/useMoreRows.ts'
import { vSlashBreaks } from '@/shared/ui/slashBreaks.ts'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  client: SkillClient
  current: boolean
  observed: ReadonlyMap<string, unknown> | null
  query: string
}>()
const { t, locale } = useI18n()
const say = (key: string, values: Record<string, string> = {}) =>
  t(`analytics.context.profile.${key}`, values)
const clientName = computed(() => say(`client.${props.client.client}`))
const preview = shallowRef<SkillInstallation | null>(null)
const PAGE_SIZE = 6
const nameBreaks = ':/_'
const results = useTemplateRef('results')

const matches = computed(() => {
  const phrase = termOf(props.query)
  return props.client.entries
    .filter(({ name, location }) => [name, location].some((value) => holdsTerm(value, phrase)))
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, locale.value) ||
        a.location.localeCompare(b.location, locale.value),
    )
})

function target(item: SkillInstallation) {
  if (item.rule === 'path' || item.rule === 'name') return 'file'
  if (item.plugin) return 'plugin'
  if (item.source === 'bundled' && item.state === 'off') return 'bundled'
  return props.client.client === 'claude' ? 'skill' : 'file'
}

function changeLabel(item: SkillInstallation, label: string) {
  const scope = target(item)
  const next = say(item.state === 'off' ? 'state.on' : 'state.off')
  if (scope === 'plugin' || scope === 'bundled') {
    const current = say(item.state === 'off' ? 'state.off' : 'state.on')
    return say(`switches.${scope}`, { current, next })
  }
  return say('fromTo', { current: label, next })
}

const { page, nextPage, revealMore } = useMoreRows(matches, PAGE_SIZE, [() => props.query])
const rows = computed(() =>
  page.value.map((item) => {
    const { name, location, state, rule, source } = item
    const label = say(`state.${state}`)
    const expanded = preview.value === item
    const action = say(expanded ? 'hide' : 'preview')
    const reason = rule === 'unknown' || rule === 'personal' ? '' : say(`rule.${rule}`)
    const origin = say(`source.${source}`)
    const observation = props.observed?.has(name) ? 'seen' : 'unseen'
    return {
      item,
      expanded,
      description: reason ? `${label} · ${reason}` : label,
      action,
      canPreview: state !== 'unknown' && state !== 'shadowed',
      actionLabel: say('action', { action, name, location }),
      origin,
      observation: props.observed ? say(observation) : '',
      change: expanded ? changeLabel(item, label) : '',
      scope: expanded ? say(`target.${target(item)}`, { plugin: item.plugin ?? '' }) : '',
    }
  }),
)

watch(
  () => props.query,
  () => {
    preview.value = null
  },
)
watch(
  () => props.current,
  () => {
    preview.value = null
  },
)

function toggle(item: SkillInstallation) {
  preview.value = preview.value === item ? null : item
}

async function showMore() {
  const first = rows.value.length
  revealMore()
  await nextTick()
  const row = results.value?.children[first]
  if (row instanceof HTMLElement) placeFocus(row)
}
</script>

<template>
  <div class="client">
    <h4 class="client-heading">{{ clientName }}</h4>
    <p
      v-if="client.status !== 'ready'"
      class="client-note"
    >
      {{ say(client.status) }}
    </p>
    <p
      v-if="!rows.length && client.entries.length"
      class="client-note"
    >
      {{ say('noMatch') }}
    </p>
    <p
      v-else-if="!client.entries.length && client.status === 'ready'"
      class="client-note"
    >
      {{ say('empty') }}
    </p>
    <ul
      v-if="rows.length"
      ref="results"
      class="client-list"
      :aria-label="clientName"
    >
      <li
        v-for="row in rows"
        :key="`${row.item.source}:${row.item.location}`"
        class="installation"
        tabindex="-1"
      >
        <div class="installation-head">
          <strong
            v-slash-breaks:[nameBreaks]="row.item.name"
            class="installation-name"
          />
          <VButton
            v-if="row.canPreview"
            variant="text"
            size="compact"
            :disabled="!current"
            :aria-label="row.actionLabel"
            :aria-expanded="row.expanded"
            @click="toggle(row.item)"
            >{{ row.action }}</VButton
          >
        </div>
        <span class="client-note">
          <strong>{{ row.origin }}</strong> · <span v-slash-breaks="row.item.location" />
        </span>
        <span>{{ row.description }}</span>
        <span
          v-if="row.observation"
          class="client-note"
          >{{ row.observation }}</span
        >
        <p
          v-if="row.expanded"
          role="status"
          class="change"
        >
          <strong>{{ row.change }}</strong>
          {{ row.scope }}
        </p>
      </li>
    </ul>
    <VButton
      v-if="nextPage"
      class="client-more"
      size="compact"
      @click="showMore"
    >
      {{ say('more', { client: clientName }) }}
    </VButton>
  </div>
</template>

<style scoped>
.client,
.client-list,
.installation,
.change {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

.client-list {
  gap: var(--space-4);
  padding: 0;
  list-style: none;
}

.installation,
.change {
  gap: var(--space-1);
  font: var(--font-detail);
}

.client-heading,
.installation-name {
  min-width: 0;
  margin: 0;
  font: var(--font-row-title);
}

.client-note {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.installation-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: baseline;
}

.client-more {
  justify-self: start;
}
</style>
