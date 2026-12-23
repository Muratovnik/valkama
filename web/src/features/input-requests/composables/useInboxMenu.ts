import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Inbox } from '@/features/input-requests/composables/useInbox.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import { distinguishedSpaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'

const EVERY_SPACE = ''
const spaceKey = (space: { data_scope_id: string; space_key: string }) =>
  JSON.stringify([space.data_scope_id, space.space_key])

/**
 * What the menu beside the tabs of «Needs my answer» holds, for the tab on show: accepting what is
 * recommended; the kind of question, while there is more than one; and the space the whole section
 * is narrowed to. Narrowed to a space alone, it also keeps the space's own cards or every card its
 * board holds.
 */
export function useInboxMenu(inbox: Inbox, narrow: (scope: QuestionScope | null) => void) {
  const { t } = useI18n()
  const spaces = useSpaceNames()

  const views = computed<MenuEntry[]>(() => {
    const list = inbox.inList ? inbox.list : null
    const entries: MenuEntry[] = []
    if (list?.kindOptions?.length)
      entries.push({
        kind: 'choice',
        key: 'kind',
        label: t('requests.kinds.label'),
        options: list.kindOptions,
        value: inbox.kindTab,
        select: (value) => {
          inbox.kindTab = value
        },
      })
    return [...(list?.menuEntries ?? []), ...entries]
  })

  const places = computed<MenuEntry[]>(() => {
    if (!spaces.value.length) return []
    const now = inbox.scope
    const entries: MenuEntry[] = [
      {
        kind: 'choice',
        key: 'space',
        label: t('requests.hub.space'),
        options: [
          { value: EVERY_SPACE, label: t('requests.backToAll') },
          ...spaces.value.map((space) => ({
            value: spaceKey(space),
            label: distinguishedSpaceName(spaces.value, space),
          })),
        ],
        value: now?.space ? spaceKey(now.space) : EVERY_SPACE,
        select: (value) => {
          const space = spaces.value.find((candidate) => spaceKey(candidate) === value)
          if (!space) {
            narrow(null)
            return
          }
          const { data_scope_id, space_key } = space
          narrow({ space: { data_scope_id, space_key }, project: null, kinds: [], labels: [] })
        },
      },
    ]
    if (now?.space && !now.project && !now.kinds.length && !now.labels.length)
      entries.push({
        kind: 'toggle',
        key: 'own',
        label: t('requests.hub.ownCards'),
        checked: Boolean(now.ownQuestionsOnly),
        select: (checked) => narrow({ ...now, ownQuestionsOnly: checked }),
      })
    return entries
  })
  return computed(() => [...views.value, ...places.value])
}
