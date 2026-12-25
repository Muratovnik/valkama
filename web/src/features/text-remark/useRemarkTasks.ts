/**
 * The task a remark on a document goes to: the ones its section is worked in, offered as the
 * form opens with the first of them chosen, and any other open task by its number or title.
 */
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useTimeoutFn } from '@vueuse/core'

import { readSectionTasks } from '@/features/text-remark/sectionTasks.ts'
import type { SectionTasks } from '@/features/text-remark/sectionTasks.ts'

import { searchOpenPlanningWorkItems } from '@/shared/api/planningSearchApi.ts'
import type { NamingWorkItem } from '@/shared/api/planningSearchApi.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { titleRuns } from '@/shared/lib/titleRuns.ts'
import { useStandingName } from '@/shared/lib/useStateName.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'

const NONE: SectionTasks = { leading: [], naming: [] }
const TYPED_MS = 200

export function useRemarkTasks(section: () => { path: string; plan: readonly string[] } | null) {
  const { t } = useI18n()
  const standingName = useStandingName()
  const { holderName } = useSessionNames()
  const tasks = shallowRef(NONE)
  const found = shallowRef<readonly NamingWorkItem[]>([])
  const chosen = shallowRef<NamingWorkItem | null>(null)
  const reading = ref(false)
  const failed = ref(false)
  /** The last search ended without an answer, so nothing found says nothing of the tasks. */
  const searchFailed = ref(false)

  watch(
    section,
    async (now, _before, cleanup) => {
      if (!now) return
      const controller = new AbortController()
      cleanup(() => controller.abort())
      tasks.value = NONE
      found.value = []
      chosen.value = null
      failed.value = false
      reading.value = true
      try {
        const read = await readSectionTasks(now.path, now.plan, controller.signal)
        if (controller.signal.aborted) return
        tasks.value = read
        chosen.value ??= read.leading.at(0) ?? null
      } catch {
        if (!controller.signal.aborted) failed.value = true
      } finally {
        if (!controller.signal.aborted) reading.value = false
      }
    },
    { immediate: true },
  )

  let searching: AbortController | null = null
  let words = ''
  const { start } = useTimeoutFn(
    async () => {
      const controller = new AbortController()
      searching = controller
      try {
        const items = await searchOpenPlanningWorkItems(words, controller.signal)
        if (!controller.signal.aborted) found.value = items
      } catch {
        if (controller.signal.aborted) return
        found.value = []
        searchFailed.value = true
      }
      if (searching === controller) searching = null
    },
    TYPED_MS,
    { immediate: false },
  )
  function search(query: string) {
    searching?.abort()
    words = query.trim()
    searchFailed.value = false
    if (words) start()
    else found.value = []
  }

  const groups = computed(() => {
    const listed = new Set<string>()
    const once = (items: readonly NamingWorkItem[]) =>
      items.filter(({ work_item_id: id }) => !listed.has(id) && listed.add(id))
    return [
      { name: 'leading', items: once(tasks.value.leading) },
      { name: 'naming', items: once(tasks.value.naming) },
      { name: 'found', items: once([...found.value, ...(chosen.value ? [chosen.value] : [])]) },
    ]
  })
  const options = computed<ChoiceOption[]>(() =>
    groups.value.flatMap(({ items, name }) =>
      items.map((item) => {
        const label = `${item.reference} · ${item.title}`
        const facts = [
          t(`textPlace.form.${name}`),
          ...(item.state ? [standingName(item)] : []),
          ...(item.claim_ref ? [holderName(item.claim_ref)] : []),
        ]
        return {
          value: item.work_item_id,
          label,
          runs: titleRuns(label),
          description: facts.join(' · '),
        }
      }),
    ),
  )
  const task = computed({
    get: () => chosen.value?.work_item_id ?? '',
    set: (id: string) => {
      chosen.value =
        groups.value.flatMap(({ items }) => items).find((item) => item.work_item_id === id) ?? null
    },
  })
  /** The other tasks of the section, whose holders are told of the remark (`mentions`). */
  const others = computed(() =>
    tasks.value.leading
      .filter((item) => item.state && item.work_item_id !== chosen.value?.work_item_id)
      .map(({ reference }) => reference),
  )
  const note = computed(() => {
    if (reading.value) return ''
    if (failed.value) return t('textPlace.form.untold')
    if (!tasks.value.leading.length) return t('textPlace.form.nobody')
    return others.value.length ? t('textPlace.form.others', { tasks: others.value.join(', ') }) : ''
  })
  const emptyLabel = computed(() =>
    t(searchFailed.value ? 'finder.failures.request_failed' : 'textPlace.form.taskEmpty'),
  )
  return { chosen, emptyLabel, note, options, others, reading, search, task }
}
