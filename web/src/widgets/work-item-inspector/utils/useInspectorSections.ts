import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { provideMemorySource } from '@/widgets/work-item-inspector/utils/memorySource.ts'

import { useSettingsStore } from '@/shared/stores/settingsStore.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'
import { useTabIds } from '@/shared/ui/tabIds.ts'

export type InspectorSection =
  'activity' | 'agents' | 'analytics' | 'execution' | 'memory' | 'overview' | 'relations'

/** What the card says about itself that decides which sections it offers. */
interface SectionSources {
  /** How many agents the card's read names; null until it has answered. */
  agents: () => number | null
  hasUsage: () => boolean
  projectId: () => string
  scrollToStart: () => void
  writable: () => boolean
}

/**
 * Which section of a card is shown, the strip that chooses it, and the body's
 * scroll that follows the choice.
 *
 * Execution exists only for an item of the primary store, and only once the owner
 * has turned its tab on. Agents appears when the card names an agent. Analytics
 * also appears on an item with recorded usage alone. What decides those two can be read after
 * the strip is drawn, so they stand at its end, Agents and its count last: a tab that comes
 * later never moves one a reader is reaching for.
 *
 * A section shows the moment it is chosen, which is what lets the arrows choose as they
 * move: what one reads is read with the card, as its attempts are, and Memory's source
 * with them (`memorySource`).
 */
export function useInspectorSections(sources: SectionSources) {
  const { t } = useI18n()
  const { settings } = storeToRefs(useSettingsStore())
  const offersExecution = computed(() => sources.writable() && settings.value.executionTab)
  const agentCount = computed(sources.agents)
  const hasUsage = computed(sources.hasUsage)
  const section = ref<InspectorSection>('overview')
  provideMemorySource(sources.projectId)

  // Every tab starts at its own top. The body is one scroller, so a tab opened
  // after reading far down another used to open at that same depth.
  watch(section, sources.scrollToStart)

  const sections = computed<ChoiceOption[]>(() => [
    { value: 'overview' as const, label: t('workItem.overview') },
    ...(offersExecution.value
      ? [{ value: 'execution' as const, label: t('workItem.section.execution') }]
      : []),
    { value: 'memory' as const, label: t('workItem.section.memory') },
    { value: 'relations' as const, label: t('workItem.relations') },
    { value: 'activity' as const, label: t('workItem.activity') },
    ...(hasUsage.value || agentCount.value
      ? [{ value: 'analytics' as const, label: t('workItem.agents.usageTab') }]
      : []),
    ...(agentCount.value
      ? [{ value: 'agents' as const, label: t('workItem.agents.tab', { count: agentCount.value }) }]
      : []),
  ])

  /** Off a section once the card no longer offers it. */
  function leaveUnoffered() {
    const executionGone = section.value === 'execution' && !offersExecution.value
    const agentsGone =
      agentCount.value === 0 &&
      (section.value === 'agents' || (section.value === 'analytics' && !hasUsage.value))
    if (executionGone || agentsGone) section.value = 'overview'
  }
  watch([offersExecution, agentCount, hasUsage], leaveUnoffered)

  /**
   * The strip's model: any section name it offers, read back as one. A card coming back
   * by Back writes here too, and the section it was left in may be off by now.
   */
  const shownSection = computed({
    get: () => section.value as string,
    set: (value: string) => {
      // Older return points name the former Chain tab.
      section.value = value === 'chain' ? 'relations' : (value as InspectorSection)
      leaveUnoffered()
    },
  })

  return { offersExecution, section, sections, shownSection, tabs: useTabIds() }
}
