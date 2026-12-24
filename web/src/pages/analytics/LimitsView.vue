<script setup lang="ts">
/**
 * Every account's subscription quota as one small page: what the desktop app opens at its icon by
 * the clock, and, as `mini`, keeps in a small window over every other. Each window of an account
 * is its name, the share spent over its bar, its forecast and its reset, in the words and by the
 * rules of the quota's panel (`QuotaWindow`), which the heading's link opens. The mini form leaves
 * out the heading and the forecasts, and is dragged by any part of it.
 *
 * It reads as the Analytics page does, once a minute, and shows the last answer while a read again
 * fails, saying so. The window around it is as tall as its content: the page tells the app that
 * height each time it changes, once there is something to show (`limitsHeight`).
 */
import { computed, useTemplateRef, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import { useElementSize, useEventListener, useIntervalFn, useNow } from '@vueuse/core'

import { useQuotaRead } from '@/pages/analytics/composables/useQuotaRead.ts'
import { useQuotaWords } from '@/pages/analytics/composables/useQuotaWords.ts'
import {
  accountKey,
  answerMoment,
  forecastCourses,
  forecastEnds,
  sectionWindows,
  stands,
  stateAt,
  uncollected,
  windowKey,
} from '@/pages/analytics/utils/quotaFigures.ts'

import { DEFAULT_VIEW } from '@/shared/api/analyticsAddress.ts'
import type { QuotaShareWindow } from '@/shared/api/analyticsApi.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { uiEmpty, uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { useAccountNamesStore } from '@/shared/stores/accountNamesStore.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import ScreenLink from '@/shared/ui/ScreenLink.vue'
import WindowBar from '@/shared/ui/WindowBar.vue'

const { mini } = defineProps<{ mini: boolean }>()

const { t, locale } = useI18n()
const words = useQuotaWords()
void useAccountNamesStore().read()

const TICK_MS = 5000
const clock = useNow({ scheduler: (tick) => useIntervalFn(tick, TICK_MS) })
// The page draws no window before the current ones, so it asks for the shortest past there is.
const { read, refresh } = useQuotaRead({
  view: () => ({ ...DEFAULT_VIEW, period: 'now' }),
  visible: () => true,
})

/**
 * What one window says: its bar, and under it how old an older reading is, the forecast and the
 * reset; past the reset, that alone.
 */
function windowLines(window: QuotaShareWindow, now: number, today: string, freshFor: number) {
  const ended = words.ended(window, now, today)
  const old = stateAt(window, now, freshFor) === 'silent'
  return {
    key: windowKey(window),
    name: words.windowName(window),
    used: window.latest.used_percent,
    value: t('analytics.quota.tile.used', { share: words.share(window.latest.used_percent) }),
    even: ended ? null : window.even_percent,
    forecast: ended ? null : forecastEnds(forecastCourses(window, Date.parse(today))),
    muted: !stands(window, now),
    label: words.barRead(window, now, today, freshFor),
    details: ended
      ? [ended.lead]
      : [
          ...(old ? [words.stateWords(window, now, freshFor)] : []),
          ...(mini ? [] : [words.forecastLine(window, today)]),
          words.reset(window, now, today),
        ],
  }
}

const accounts = computed(() => {
  if (read.value.status !== 'ready') return []
  const { quota } = read.value
  const now = clock.value.getTime()
  const today = answerMoment(quota)
  return quota.accounts.map((account) => {
    const windows = [
      ...sectionWindows(account, 'quota_five_hour'),
      ...sectionWindows(account, 'quota_week'),
    ].filter((window) => !uncollected(window, quota.poll, now))
    return {
      key: accountKey(account),
      name: words.accountName(account),
      windows: windows.map((window) => windowLines(window, now, today, quota.fresh_for_seconds)),
    }
  })
})

const state = computed<PlatformUiState<typeof accounts.value>>(() => {
  if (read.value.status === 'loading') return uiLoading()
  if (read.value.status === 'failed') return uiError('analytics.quota.panel.failed')
  if (!accounts.value.length) return uiEmpty('analytics.quota.panel.none')
  return uiReady(accounts.value)
})
const stale = computed(() => read.value.status === 'ready' && read.value.failedAgain)

const analyticsHref = serializePlatformRoute({
  module_id: 'analytics',
  scope: { kind: 'global' },
  state: { by: 'quota_five_hour' },
})

const content = useTemplateRef<HTMLElement>('content')
const { height } = useElementSize(content, undefined, { box: 'border-box' })
// Measured once the answer is drawn: the height the observer last saw is still the wait's.
watch(
  [height, () => read.value.status],
  ([, status]) => {
    const tall = content.value?.offsetHeight ?? 0
    if (tall > 0 && status !== 'loading') window.valkamaDesktop?.limitsHeight?.(tall)
  },
  { flush: 'post' },
)

watchEffect(() => {
  document.title = t('limits.title')
  document.documentElement.lang = locale.value
})
// The language is chosen in the workspace's window, which may change it while this one stands.
useEventListener(window, 'storage', ({ key, newValue }) => {
  if (key === 'valkama-locale' && (newValue === 'ru' || newValue === 'en')) locale.value = newValue
})
</script>

<template>
  <main
    class="limits"
    :class="{ 'limits-mini': mini }"
  >
    <div
      ref="content"
      class="limits-content"
    >
      <header
        class="limits-head"
        :class="{ 'visually-hidden': mini }"
      >
        <h1 class="limits-title">{{ t('limits.title') }}</h1>
        <ScreenLink
          v-if="!mini"
          :href="analyticsHref"
          >{{ t('platform.modules.analytics') }}</ScreenLink
        >
      </header>
      <p
        v-if="stale"
        class="limits-stale"
        role="status"
      >
        {{ t('limits.stale') }}
      </p>
      <PlatformStatePanel
        :state="state"
        compact
        @retry="refresh"
      >
        <template #default="{ payload }">
          <ul class="limits-accounts">
            <li
              v-for="account in payload"
              :key="account.key"
              class="limits-account"
              :data-account="account.name"
            >
              <h2 class="limits-name">{{ account.name }}</h2>
              <p
                v-if="!account.windows.length"
                class="limits-detail"
              >
                {{ t('analytics.quota.panel.noSource') }}
              </p>
              <div
                v-for="row in account.windows"
                :key="row.key"
                class="limits-window"
                data-limit
              >
                <p class="limits-line">
                  <span>{{ row.name }}</span>
                  <span class="limits-value">{{ row.value }}</span>
                </p>
                <WindowBar
                  :used="row.used"
                  :label="row.label"
                  :even="row.even"
                  :forecast="row.forecast"
                  :muted="row.muted"
                  compact
                />
                <p
                  v-for="detail in row.details"
                  :key="detail"
                  class="limits-detail"
                >
                  {{ detail }}
                </p>
              </div>
            </li>
          </ul>
        </template>
      </PlatformStatePanel>
    </div>
  </main>
</template>

<style scoped>
/* The ground a drawer has. Windows draws the edge and the shadow of the window around it. */
.limits {
  position: relative;
  height: 100%;
  background: var(--color-surface);
  overflow: auto;
}

.limits-content {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-4);
}

.limits-mini {
  /* The whole of it is the handle it is moved by; it holds nothing to press. */
  app-region: drag;

  & .limits-content {
    gap: 0;
    padding: var(--space-3);
  }
}

.limits-head {
  display: flex;
  gap: var(--space-3);
  justify-content: space-between;
  align-items: baseline;
}

.limits-title {
  font: var(--font-heading);
}

.limits-stale {
  color: var(--color-warning);
}

.limits-accounts {
  display: grid;
  gap: var(--space-6);
}

.limits-account {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.limits-name {
  font: var(--font-label);
  overflow-wrap: anywhere;
}

.limits-window {
  display: grid;
  gap: var(--space-1);
}

.limits-line {
  display: flex;
  gap: var(--space-3);
  justify-content: space-between;
  align-items: baseline;
}

.limits-value {
  flex: none;
  font: var(--font-chip);
}

.limits-detail {
  color: var(--color-text-muted);
}
</style>
