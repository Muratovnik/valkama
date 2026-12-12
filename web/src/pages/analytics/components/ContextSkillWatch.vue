<script setup lang="ts">
/** The value of each definition is identified by its `data-figure`: listing, load or window. */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useStorage } from '@vueuse/core'

import type { ContextRead } from '@/pages/analytics/composables/useContextRead.ts'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import { observedSkills } from '@/pages/analytics/utils/contextLines.ts'
import type { ObservedSkill } from '@/pages/analytics/utils/contextLines.ts'

import { useUsageWords } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import ToggleChip from '@/shared/ui/ToggleChip.vue'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{ anew: boolean; read: ContextRead }>()
const { locale, t } = useI18n()
const words = useSpendingWords()
const usageWords = useUsageWords()
const say = (key: string, values: Record<string, string> = {}) =>
  t(`analytics.context.watch.${key}`, values)

const PAGE_SIZE = 12
const open = ref(false)
const query = ref('')
const onlyUnloaded = ref(false)
const limit = ref(PAGE_SIZE)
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
const status = computed(() => {
  if (props.anew || props.read.status === 'loading') return 'loading'
  if (props.read.status === 'no-period') return 'choosePeriod'
  if (props.read.status === 'failed') return 'unavailable'
  if (props.read.refreshing) return 'refreshing'
  return props.read.failedAgain ? 'stale' : ''
})

const matches = computed(() => {
  const phrase = query.value.trim().toLocaleLowerCase(locale.value)
  const names = new Set<string>([...pinned.value, ...observed.value.keys()])
  return [...names]
    .filter((name) => {
      if (!name.toLocaleLowerCase(locale.value).includes(phrase)) return false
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
const shown = computed(() =>
  [...pinnedMatches.value, ...otherMatches.value.slice(0, limit.value)].map((name) => {
    const saved = pinned.value.has(name)
    return {
      name,
      skill: observed.value.get(name),
      action: say(saved ? 'unpin' : 'pin'),
      actionLabel: say(saved ? 'unpinName' : 'pinName', { name }),
    }
  }),
)
watch([query, onlyUnloaded], () => {
  limit.value = PAGE_SIZE
})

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
  limit.value += PAGE_SIZE
  await nextTick()
  placeFocus(results.value?.children[firstNewRow]?.querySelector('button'))
}

const measures = ['listing', 'load', 'window'] as const
const number = computed(() => new Intl.NumberFormat(locale.value))

function figure(key: (typeof measures)[number], skill: ObservedSkill) {
  const part = skill[key]
  if (!part) return say('unobserved')
  const priced = usageWords.cost(part.cost)
  const cost =
    priced && part.unpriced > 0 ? say('partialCost', { cost: priced }) : priced || say('noPrice')
  const tokens = words.scale('tokens', part.tokens)
  if (key === 'listing') {
    const share = skill.listing?.share
    return say('listingFigures', {
      tokens,
      cost,
      share: share == null ? say('unknownShare') : words.share(share),
    })
  }
  const count = part.count === null ? say('unknownCount') : number.value.format(part.count)
  return say(`${key}Figures`, { tokens, cost, count })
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
      <p class="skill-watch-note">{{ say('about') }}</p>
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
      <ul
        v-if="shown.length"
        ref="results"
        class="skill-watch-list"
        :aria-label="say('results')"
      >
        <li
          v-for="{ name, skill, action, actionLabel } in shown"
          :key="name"
          class="skill-watch-row"
        >
          <div class="skill-watch-row-head">
            <strong class="skill-watch-name">{{ name }}</strong>
            <VButton
              variant="secondary"
              size="compact"
              :aria-label="actionLabel"
              @click="togglePin(name, $event)"
            >
              {{ action }}
            </VButton>
          </div>
          <dl
            v-if="skill"
            class="skill-watch-measures"
          >
            <div
              v-for="key in measures"
              :key="key"
            >
              <dt>{{ say(key) }}</dt>
              <dd
                class="skill-watch-value"
                :data-figure="key"
              >
                {{ figure(key, skill) }}
              </dd>
            </div>
          </dl>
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
        v-if="otherMatches.length > limit"
        variant="secondary"
        size="compact"
        class="skill-watch-more"
        @click="showMore"
      >
        {{ say('more') }}
      </VButton>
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
.skill-watch-row-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: flex-end;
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
  gap: var(--space-1);
  min-width: 0;
}

.skill-watch-row-head {
  flex-wrap: nowrap;
  justify-content: space-between;
  align-items: flex-start;
}

.skill-watch-name {
  min-width: 0;
  padding-block: var(--space-1);
  overflow-wrap: anywhere;
}

.skill-watch-measures {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
  gap: var(--space-1) var(--space-3);
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.skill-watch-value {
  margin: 0;
  color: var(--color-text);
  overflow-wrap: anywhere;
}

.skill-watch-more {
  justify-self: start;
}
</style>
