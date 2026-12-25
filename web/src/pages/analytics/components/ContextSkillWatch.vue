<script setup lang="ts">
/** Skill watch filters the current report. `data-part="skill-name"` holds the exact name. */
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useStorage } from '@vueuse/core'

import AnalyticsMetricGroup from '@/pages/analytics/components/AnalyticsMetricGroup.vue'
import type { ContextRead } from '@/pages/analytics/composables/useContextRead.ts'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import { observedSkills } from '@/pages/analytics/utils/contextLines.ts'
import type { ObservedSkill } from '@/pages/analytics/utils/contextLines.ts'

import { useUsageWords } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { holdsTerm, termOf } from '@/shared/lib/textFold.ts'
import { useMoreRows } from '@/shared/lib/useMoreRows.ts'
import InfoTip from '@/shared/ui/InfoTip.vue'
import ToggleChip from '@/shared/ui/ToggleChip.vue'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

const props = defineProps<{ anew: boolean; read: ContextRead }>()
const { locale, n, t } = useI18n()
const words = useSpendingWords()
const usageWords = useUsageWords()
const say = (key: string, values: Record<string, string> = {}) =>
  t(`analytics.context.watch.${key}`, values)

const PAGE_SIZE = 12
const open = ref(false)
const query = ref('')
const onlyUnloaded = ref(false)
const search = useTemplateRef('search')
const results = useTemplateRef('results')
const storageFailed = ref(false)

function readPins(raw: string): string[] {
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) return []
  return [
    ...new Set(
      parsed.filter(
        (name): name is string =>
          typeof name === 'string' && name !== '*' && /^[^\u{0}]{1,512}$/u.test(name),
      ),
    ),
  ]
}

const pins = useStorage<string[]>('valkama-context-skill-watch', [], undefined, {
  serializer: { read: readPins, write: (names) => JSON.stringify(names) },
  flush: 'sync',
  writeDefaults: false,
  onError() {
    storageFailed.value = true
  },
})
const pinned = computed(() => new Set(pins.value))

const usage = computed(() =>
  props.read.status === 'ready' && !props.anew ? props.read.usage : null,
)
const noSkills: ReadonlyMap<string, ObservedSkill> = new Map()
const observed = computed(() => (usage.value ? observedSkills(usage.value) : noSkills))
const reading = computed(() => props.anew || props.read.status === 'loading')
const status = computed(() => {
  if (props.anew || props.read.status === 'loading') return ''
  if (props.read.status === 'no-period') return 'choosePeriod'
  if (props.read.status === 'failed') return 'unavailable'
  return props.read.failedAgain ? 'stale' : ''
})

const matches = computed(() => {
  const phrase = termOf(query.value)
  const names = new Set<string>([...pinned.value, ...observed.value.keys()])
  return [...names]
    .filter((name) => {
      if (!holdsTerm(name, phrase)) return false
      const skill = observed.value.get(name)
      return (
        !onlyUnloaded.value ||
        (skill?.listing !== undefined && !skill.window && (!skill.load || skill.load.count === 0))
      )
    })
    .sort((left, right) => left.localeCompare(right, locale.value))
})
const pinnedMatches = computed(() => matches.value.filter((name) => pinned.value.has(name)))
const otherMatches = computed(() => matches.value.filter((name) => !pinned.value.has(name)))
const { page, nextPage, revealMore } = useMoreRows(otherMatches, PAGE_SIZE, [query, onlyUnloaded])
const shown = computed(() =>
  [...pinnedMatches.value, ...page.value].map((name) => {
    const saved = pinned.value.has(name)
    const skill = observed.value.get(name)
    return {
      name,
      skill,
      figures: skill ? measures.map((key) => figure(key, skill)) : [],
      action: say(saved ? 'unpin' : 'pin'),
      actionLabel: say(saved ? 'unpinName' : 'pinName', { name }),
    }
  }),
)

async function togglePin(name: string, event: MouseEvent) {
  const button = event.currentTarget as HTMLButtonElement
  const hadFocus = button === document.activeElement
  pins.value = pinned.value.has(name)
    ? pins.value.filter((item) => item !== name)
    : [...pins.value, name]
  if (!hadFocus) return
  await nextTick()
  placeFocus(button.isConnected ? button : search.value?.control())
}

async function showMore() {
  const firstNewRow = shown.value.length
  revealMore()
  await nextTick()
  placeFocus(results.value?.children[firstNewRow]?.querySelector('button'))
}

const measures = ['listing', 'load', 'window'] as const
function figure(key: (typeof measures)[number], skill: ObservedSkill) {
  const part = skill[key]
  const name = say(key)
  if (!part) return { key, name, text: say('unobserved') }
  const priced = usageWords.cost(part.cost)
  const cost =
    priced && part.unpriced > 0 ? say('partialCost', { cost: priced }) : priced || say('noPrice')
  const tokens = usageWords.tokenCount(part.tokens)
  let value: string
  if ('share' in part) value = part.share === null ? say('unknownShare') : words.share(part.share)
  else value = part.count === null ? say('unknownCount') : n(part.count)
  return { key, name, text: value, detail: say('metricDetail', { tokens, cost }) }
}
</script>

<template>
  <VDisclosure
    v-model:open="open"
    heading="h3"
  >
    <template #summary>{{ say('title') }}</template>
    <div
      v-if="open"
      class="skill-watch-body"
    >
      <div class="skill-watch-controls">
        <VTextInput
          ref="search"
          v-model="query"
          type="search"
          autocomplete="off"
          size="compact"
          class="skill-watch-search"
          :label="say('search')"
          :spellcheck="false"
        />
        <ToggleChip
          class="skill-watch-filter"
          :pressed="onlyUnloaded"
          @toggle="onlyUnloaded = !onlyUnloaded"
        >
          {{ say('onlyUnloaded') }}
        </ToggleChip>
      </div>
      <div class="skill-watch-intro">
        <p class="skill-watch-note">{{ say('browserPins') }}</p>
        <InfoTip :label="say('readingsHelp')">
          <ul class="skill-watch-method">
            <li>{{ say('aboutNames') }}</li>
            <li>{{ say('aboutListing') }}</li>
            <li>{{ say('aboutLoads') }}</li>
            <li>{{ say('aboutWindows') }}</li>
          </ul>
        </InfoTip>
      </div>
      <div role="status">
        <p
          v-if="storageFailed"
          class="skill-watch-note"
        >
          {{ say('storageFailed') }}
        </p>
        <p
          v-if="status"
          class="skill-watch-note"
        >
          {{ say(status) }}
        </p>
        <p
          v-if="usage?.reading.runs_waiting"
          class="skill-watch-note"
        >
          {{ say('partial') }}
        </p>
        <p
          v-if="!status && usage && !observed.size"
          class="skill-watch-note"
        >
          {{ say('noObserved') }}
        </p>
        <p
          v-if="!status && usage && (observed.size || pinned.size) && !shown.length"
          class="skill-watch-note"
        >
          {{ say('noMatches') }}
        </p>
      </div>
      <WaitPlace
        form="rows"
        :waiting="reading"
      >
        <ul
          v-if="shown.length"
          ref="results"
          class="skill-watch-list"
          :aria-label="say('results')"
        >
          <li
            v-for="{ name, skill, figures, action, actionLabel } in shown"
            :key="name"
            class="skill-watch-row"
          >
            <div class="skill-watch-row-head">
              <strong
                class="skill-watch-name"
                data-part="skill-name"
                >{{ name }}</strong
              >
              <VButton
                variant="ghost"
                size="compact"
                :aria-label="actionLabel"
                @click="togglePin(name, $event)"
              >
                {{ action }}
              </VButton>
            </div>
            <AnalyticsMetricGroup
              v-if="skill"
              :figures="figures"
            />
            <p
              v-else-if="usage"
              class="skill-watch-note"
            >
              {{ say('notInView') }}
            </p>
            <p
              v-if="skill?.listing?.running || skill?.load?.running"
              class="skill-watch-note"
            >
              {{ say('running') }}
            </p>
          </li>
        </ul>
        <VButton
          v-if="nextPage"
          variant="secondary"
          size="compact"
          class="skill-watch-more"
          @click="showMore"
        >
          {{ say('more') }}
        </VButton>
      </WaitPlace>
    </div>
  </VDisclosure>
</template>

<style scoped>
.skill-watch-body {
  display: grid;
  gap: var(--space-2);
}

.skill-watch-note {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.skill-watch-controls,
.skill-watch-intro,
.skill-watch-row-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: flex-end;
}

.skill-watch-intro {
  flex-wrap: nowrap;
  column-gap: var(--space-2);
  align-items: center;
}

.skill-watch-method {
  display: grid;
  gap: var(--space-2);
  padding-inline-start: var(--space-4);
  margin: 0;
  font: var(--font-detail);
}

.skill-watch-search {
  flex: 1 1 14rem;
  min-width: 0;
  max-inline-size: 24rem;
}

.skill-watch-filter {
  max-inline-size: 100%;
  padding-block: var(--space-2);
  white-space: normal;
}

.skill-watch-list {
  display: grid;
  gap: var(--space-4);
  padding: 0;
  margin: 0;
  list-style: none;
}

.skill-watch-row {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.skill-watch-row-head {
  align-items: baseline;
}

.skill-watch-name {
  min-width: 0;
  max-inline-size: 100%;
  font: var(--font-name);
  overflow-wrap: anywhere;
}

.skill-watch-more {
  justify-self: start;
}
</style>
