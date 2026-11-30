/**
 * The harness page for the timeline's tracks (`TimelineTracks`), drawn where the analytics page
 * would draw them: the app's navigation, and beside it the page's rail of sections next to the
 * panel while the page has room for both, the panel alone in the rail's place with its way back
 * while it does not (`usePanelRoom`), so the tracks stand at the width a section has at each
 * width of the window. `case` picks the tracks' state: `ready`, `loading`, `empty`, `partial`
 * (read in part), `open` (a session still running), `card` (a card's strip over the tracks) or
 * `worst`, the worst case the tracks are drawn for, with its strip (`timelineWorstFixtures.ts`).
 * The one hint host shows each mark's hint, as the app's does.
 */
import { computed, defineComponent, h, ref } from 'vue'

import AnalyticsRail from '@/pages/analytics/components/AnalyticsRail.vue'
import { usePanelRoom } from '@/pages/analytics/composables/usePanelRoom.ts'

import AppNav from '@/widgets/app-nav/components/AppNav.vue'

import type { AnalyticsSection } from '@/shared/api/analyticsAddress.ts'
import { hasModuleRenderer } from '@/shared/api/platformModuleContract.ts'
import { OFFLINE_MODULE_FALLBACK } from '@/shared/api/platformModules.ts'
import { i18n } from '@/shared/i18n/index.ts'
import TimelineTracks from '@/shared/ui/TimelineTracks.vue'
import TooltipHost from '@/shared/ui/TooltipHost.vue'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

import { dayStrip, dayTracks, doneAt, openAt, openTracks, scope } from './timelineFixtures.ts'
import { worstDoneAt, worstScope, worstStrip, worstTracks } from './timelineWorstFixtures.ts'

const modules = structuredClone(OFFLINE_MODULE_FALLBACK).filter((module) =>
  hasModuleRenderer(module.module_id),
)

const CASES = ['ready', 'loading', 'empty', 'partial', 'open', 'card', 'worst'] as const
type TimelineCase = (typeof CASES)[number]

function requestedCase(): TimelineCase {
  const asked = new URLSearchParams(location.search).get('case')
  return CASES.find((one) => one === asked) ?? 'ready'
}

/** The moment the case is drawn at. */
function nowOf(kase: TimelineCase) {
  if (kase === 'worst') return worstDoneAt
  return kase === 'open' ? openAt : doneAt
}

/** The card's strip a case draws over its tracks, if any. */
function stripOf(kase: TimelineCase, language: 'en' | 'ru') {
  if (kase === 'worst') return worstStrip(language)
  return kase === 'card' ? dayStrip(language) : []
}

/** The rail's sections, the timeline among them, in the page's language. */
function railSections(en: boolean) {
  const { t } = i18n.global
  return [
    { label: t('analytics.frame.overview'), value: 'overview' },
    { label: t('analytics.kinds.section'), value: 'kinds' },
    { label: t('analytics.pauses.section'), value: 'pauses' },
    { label: en ? 'Timeline' : 'Шкала', value: 'timeline' },
  ].map((section) => ({ ...section, value: section.value as AnalyticsSection }))
}

export const TimelineSurface = defineComponent({
  name: 'TimelineSurface',
  setup() {
    const kase = requestedCase()
    const language = i18n.global.locale.value === 'en' ? 'en' : 'ru'
    const en = language === 'en'
    const page = ref<HTMLElement | null>(null)
    const rail = ref<{ $el?: unknown } | null>(null)
    const { narrow } = usePanelRoom(page, rail)
    const tracks = computed(() => {
      if (kase === 'empty') return []
      if (kase === 'worst') return worstTracks(language)
      return kase === 'open' ? openTracks(language) : dayTracks(language)
    })
    const props = computed(() => ({
      counted: kase === 'partial' ? 0.62 : null,
      label: en ? 'Timeline' : 'Шкала',
      loading: kase === 'loading',
      now: nowOf(kase),
      scope: kase === 'worst' ? worstScope : scope,
      strip: stripOf(kase, language),
      tracks: tracks.value,
    }))
    const sections = railSections(en)
    return () =>
      h('main', { 'class': 'harness-shell', 'data-case': kase }, [
        h(AppNav, { modules, badges: {}, active: 'analytics', connection: 'live' }),
        h('div', { class: 'app-main timeline-stage-main' }, [
          h(
            'section',
            {
              'ref': page,
              'class': 'timeline-stage-page',
              'data-narrow': narrow.value ? '' : undefined,
            },
            [
              h(AnalyticsRail, {
                ref: rail,
                class: 'timeline-stage-rail',
                label: i18n.global.t('analytics.frame.sections'),
                list: narrow.value,
                sections,
                selected: 'timeline' as AnalyticsSection,
                style: narrow.value ? { display: 'none' } : undefined,
                tiles: {},
              }),
              h('section', { 'class': 'timeline-stage-panel', 'data-region': 'section' }, [
                narrow.value
                  ? h(
                      VButton,
                      { class: 'timeline-stage-back', variant: 'text', size: 'compact' },
                      () => [
                        h(VIcon, { name: 'chevron-left', size: 16 }),
                        i18n.global.t('analytics.frame.back'),
                      ],
                    )
                  : null,
                h('h2', { class: 'timeline-stage-title' }, en ? 'Timeline' : 'Шкала'),
                h(TimelineTracks, props.value),
              ]),
            ],
          ),
        ]),
        h(TooltipHost),
      ])
  },
})
