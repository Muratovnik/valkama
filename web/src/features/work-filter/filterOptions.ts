/**
 * What the Work filter is over, as the shared filter field reads it (`FacetSource`), and what a
 * picked token is called, a project by its name and a goal by its reference and title where the
 * work in sight names them (`filterWords`).
 *
 * The values come from the work the bar counts — the labels and holders that
 * are actually there, the states the workflow has — so the menu never offers
 * a value that matches nothing it could show. Kind and priority are closed
 * vocabularies and are offered whole.
 */
import { choiceMark } from '@/entities/work-item/utils/facetChoices.ts'
import { holderKey } from '@/entities/work-item/utils/facetExecutor.ts'
import type { FacetMark } from '@/entities/work-item/utils/facets.ts'
import {
  filterTokens,
  hasToken,
  NO_PROJECT,
  WORK_FILTER_CONDITIONS,
} from '@/entities/work-item/utils/workFilter.ts'
import type {
  LabelsMatch,
  ValueToken,
  WorkFilter,
  WorkFilterToken,
} from '@/entities/work-item/utils/workFilter.ts'
import { ancestorsOf, WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import { PRIORITIES, STATE_CATEGORIES, WORK_ITEM_KINDS } from '@/shared/api/planningModel.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { byUse } from '@/shared/lib/byUse.ts'
import { customDays, PERIODS } from '@/shared/lib/periodDays.ts'
import type { Period } from '@/shared/lib/periodDays.ts'
import { sessionFamilyOf } from '@/shared/lib/settings.ts'
import type { OptionRow } from '@/shared/ui/choiceControls.ts'
import type { FacetChoice, FacetSource } from '@/shared/ui/facetMenu.ts'

type Translate = (key: string, params?: Record<string, unknown>) => string
type StateCategory = NonNullable<WorkItemBrief['state']>['category']
/**
 * A facet the menu steps into from the facets' step; the conditions are values of their own
 * group instead, and «Closed in a period» is stepped into from among them (`CLOSED`).
 */
type ValueFacet = Exclude<
  WorkFilterToken['facet'],
  'asked' | 'closed' | 'elsewhere' | 'held' | 'ready' | 'summarized' | 'triage'
>

/** The id of «Closed in a period», a condition whose row steps into its periods. */
const CLOSED = 'closed'

/**
 * What a project or a goal is called where its id or reference alone would say less: a
 * project's name, a container's reference and title. Read from the work the bar counts.
 */
type FilterWords = (token: WorkFilterToken) => string | undefined

/**
 * The menu's facets, in the order a reader narrows by them: the closed vocabularies every space
 * has, then who holds the work, then the labels, the longest list and the one whose head offers a
 * choice. Where text finds values of several facets at once, that head waits at the menu's lower
 * edge until the list reaches it (`OptionGroups`), so how labels combine stays in sight.
 */
const GROUP_ORDER: readonly ValueFacet[] = [
  'category',
  'kind',
  'priority',
  'holder',
  'project',
  'goal',
  'labels',
]

/** The facets whose values are known before any work is read. */
const VOCABULARIES: ReadonlySet<ValueFacet> = new Set(['category', 'kind', 'priority'])

/** The word for a token's value, in the reader's language. */
function tokenValue(token: WorkFilterToken, t: Translate, words?: FilterWords): string {
  switch (token.facet) {
    case 'ready':
    case 'held':
    case 'asked':
    case 'triage':
    case 'summarized':
    case 'elsewhere': {
      return t(`workItem.facet.${token.facet}`)
    }
    case 'closed': {
      return t(`workItem.filter.closedIn.${token.closed.period}`)
    }
    case 'project': {
      return token.value === NO_PROJECT
        ? t('workItem.filter.noProject')
        : (words?.(token) ?? token.value)
    }
    case 'goal': {
      return words?.(token) ?? token.value
    }
    case 'category': {
      return t(`workItem.category.${token.value}`)
    }
    case 'kind': {
      return t(`workItem.kind.${token.value}`)
    }
    case 'priority': {
      return t(`priority.${token.value}`)
    }
    case 'holder': {
      const client = sessionFamilyOf(token.value)
      if (client !== 'other') return t(`workItem.facet.client.${client}`)
      return token.value === OWNER ? t('requests.you') : token.value
    }
    default: {
      return token.value
    }
  }
}

/** The words a project's and a goal's token is said in, from the work in sight. */
function filterWords(items: readonly WorkItemBrief[]): FilterWords {
  const projects = new Map<string, string>()
  for (const item of items)
    for (const project of item.projects)
      if (project.display_name) projects.set(project.project_id, project.display_name)
  const containers = new Map(
    items.filter((item) => WORK_ITEM_TREE.isContainer(item)).map((item) => [item.reference, item]),
  )
  return (token) => {
    if (token.facet === 'project') return projects.get(token.value)
    const item = token.facet === 'goal' ? containers.get(token.value) : undefined
    return item && `${item.reference} · ${item.title}`
  }
}

/**
 * A token's key, the same whether it is negated or not: a value is in the filter
 * one way at most, and the chip that turns it keeps its place and its focus.
 */
function tokenKey(token: WorkFilterToken): string {
  if (token.facet === 'closed') return `${CLOSED}:${token.closed.period}`
  return 'value' in token ? `${token.facet}:${token.value}` : token.facet
}

/** The name the owner's own claims are written under. */
const OWNER = 'user'

const LABELS_MATCHES: readonly LabelsMatch[] = ['all', 'any']

/**
 * How the labels picked combine, offered once two are: with one label both ways let the same work
 * through, and the choice asked about nothing.
 */
function labelsChoices(t: Translate, chosen: LabelsMatch): FacetChoice[] {
  return LABELS_MATCHES.map((match) => ({
    key: labelsMatchKey(match),
    name: t(`workItem.filter.labelsMatch.${match}.name`),
    text: t(`workItem.filter.labelsMatch.${match}.text`),
    title: t(`workItem.filter.labelsMatch.${match}.title`),
    selected: chosen === match,
  }))
}

/** The key of a way the labels combine, in the head of their group. */
const labelsMatchKey = (match: LabelsMatch) => `labelsMatch:${match}`

/** The way the labels combine a choice's key names; undefined for a key of none. */
export const labelsMatchOf = (key: string) =>
  LABELS_MATCHES.find((match) => labelsMatchKey(match) === key)

function facetValues(
  facet: ValueFacet,
  items: readonly WorkItemBrief[],
  categories: readonly StateCategory[],
  locale: string,
): string[] {
  switch (facet) {
    case 'category': {
      return STATE_CATEGORIES.filter((category) => categories.includes(category))
    }
    case 'kind': {
      return [...WORK_ITEM_KINDS]
    }
    case 'priority': {
      return [...PRIORITIES].reverse()
    }
    case 'labels': {
      return byUse(
        items.flatMap((item) => item.labels),
        locale,
      )
    }
    case 'project': {
      const named = byUse(
        items.flatMap((item) => item.projects.map((p) => p.project_id)),
        locale,
      )
      return items.some((item) => item.projects.length === 0) ? [...named, NO_PROJECT] : named
    }
    case 'goal': {
      return items.filter((item) => WORK_ITEM_TREE.isContainer(item)).map((item) => item.reference)
    }
    default: {
      return byUse(
        items
          .filter((item) => item.claim_ref !== '' && item.open)
          .map((item) => holderKey(item.claim_ref)),
        locale,
      )
    }
  }
}

/** The ancestors of a stage, from its goal down to its direct parent. */
function goalPath(items: readonly WorkItemBrief[]) {
  const byId = new Map(items.map((item) => [item.work_item_id, item]))
  const byReference = new Map(items.map((item) => [item.reference, item]))
  return (reference: string): string | undefined => {
    const item = byReference.get(reference)
    if (!item) return undefined
    const path = ancestorsOf(item, byId).reverse()
    return path.length
      ? path.map((each) => `${each.reference} · ${each.title}`).join(' › ')
      : undefined
  }
}

/**
 * A period's token: the period chosen keeps its days, and days of the reader's own first stand
 * at the past week.
 */
function closedToken(period: Period, filter: WorkFilter, now: Date): WorkFilterToken {
  const chosen = filter.closed?.period === period ? filter.closed : undefined
  const own = period === 'custom' ? customDays(now) : { from: '', to: '' }
  return {
    facet: 'closed',
    closed: chosen ?? {
      period,
      ...own,
      ...(filter.closed?.event ? { event: filter.closed.event } : {}),
    },
  }
}

/** A value of a closed vocabulary as the registry draws it; a label or a holder has no mark. */
function markOf(token: WorkFilterToken, text: string): FacetMark | undefined {
  if (token.facet === 'kind' || token.facet === 'priority') return choiceMark(token)
  if (token.facet === 'category')
    return choiceMark({
      facet: 'state',
      value: token.value,
      state: { name: text, category: token.value },
    })
  return undefined
}

/** A value row of the Work filter's menu: a kind's, a priority's or a state's mark beside its word. */
export type WorkFilterRow = OptionRow & {
  /**
   * How a kind, a priority or a state is drawn, glyph and word, as the card draws it; the other
   * facets' values are their words alone.
   */
  mark?: FacetMark
}

/**
 * The token a row stands for, by the key `tokenKey` gave it; undefined for a key of no token. A
 * period's token keeps the days the filter holds for it (`closedToken`).
 */
export function tokenOfKey(
  key: string,
  facet: string | null,
  filter: WorkFilter,
  now = new Date(),
): WorkFilterToken | undefined {
  if (facet === null) return WORK_FILTER_CONDITIONS.find((token) => tokenKey(token) === key)
  const value = key.slice(facet.length + 1)
  if (facet === CLOSED) {
    const period = PERIODS.find((one) => one === value)
    return period && closedToken(period, filter, now)
  }
  return (GROUP_ORDER as readonly string[]).includes(facet)
    ? ({ facet, value } as WorkFilterToken)
    : undefined
}

/**
 * A value's row as the menu draws it: its word, by the names the work gives (`words`), its mark,
 * where it stands (`detail`), and whether it is in, either way.
 */
function valueRow(
  token: WorkFilterToken,
  filter: WorkFilter,
  t: Translate,
  { detail, words }: { detail?: string; words?: FilterWords } = {},
): WorkFilterRow {
  const text = tokenValue(token, t, words)
  const mark = markOf(token, text)
  // A value the work must not carry is in the filter too, marked apart.
  const negated = 'value' in token && hasToken(filter, { ...token, not: true } as ValueToken)
  return {
    key: tokenKey(token),
    text,
    ...(mark ? { mark } : {}),
    ...(detail ? { detail } : {}),
    ...(negated ? { name: t('workItem.filter.excluded', { value: text }), icon: 'close' } : {}),
    selected: negated || hasToken(filter, token),
  }
}

/**
 * What the Work filter is over (`FacetSource`): the conditions first, with «Closed in a period»
 * among them stepping into its periods, then the facets that have a value to offer, each read
 * only when the menu shows it. While the work is read every facet has its place, so a panel
 * opened meanwhile gains no group above the one a reader is about to press. A project is offered by its name and a goal or a stage by its
 * reference and title, with its ancestors where it stands under another. A value
 * already in the filter stays offered, so picking it again is how it comes out, and so does one
 * the work no longer carries. A space's labels made the menu a list of some two thousand nodes
 * that the board built, out of sight, before its first tile could show; the field builds it when
 * it opens instead, and then only for the step on show.
 */
export function workFilterSource(input: {
  t: Translate
  categories: () => readonly StateCategory[]
  filter: () => WorkFilter
  items: () => readonly WorkItemBrief[]
  /** The interface's language, whose order the labels and holders of one count read in. */
  locale: () => string
  /** The day days of the reader's own first stand at, the week up to it; today by default. */
  now?: () => Date
  /** The work is still being read: a facet with no value yet may have one in a moment. */
  reading?: () => boolean
}): FacetSource<WorkFilterRow> {
  const { t } = input
  const now = () => input.now?.() ?? new Date()
  const reading = () => input.reading?.() ?? false
  // Until the workflow is read, the states every space starts with stand for its own.
  const categories = () => {
    const known = input.categories()
    return known.length || !reading() ? known : STATE_CATEGORIES
  }
  const valuesOf = (facet: ValueFacet) => {
    const values = facetValues(facet, input.items(), categories(), input.locale())
    for (const token of filterTokens(input.filter()))
      if ('value' in token && token.facet === facet && !values.includes(token.value))
        values.push(token.value)
    return values
  }
  return {
    conditions: () => ({
      name: t('workItem.filter.conditions'),
      rows: WORK_FILTER_CONDITIONS.map((token) => valueRow(token, input.filter(), t)),
      facets: [{ id: CLOSED, name: t('workItem.filter.closedIn.name') }],
    }),
    facets: () =>
      GROUP_ORDER.filter((facet) => reading() || valuesOf(facet).length).map((facet) => ({
        id: facet,
        name: t(`workItem.filter.facet.${facet}`),
      })),
    values: (facet) => {
      const filter = input.filter()
      if (facet === CLOSED)
        return {
          rows: PERIODS.map((period) => valueRow(closedToken(period, filter, now()), filter, t)),
        }
      const values = valuesOf(facet as ValueFacet)
      const items = input.items()
      const words = filterWords(items)
      const path = facet === 'goal' ? goalPath(items) : undefined
      return {
        rows: values.map((value) =>
          valueRow({ facet, value } as WorkFilterToken, filter, t, {
            words,
            detail: path?.(value),
          }),
        ),
        ...(reading() && !VOCABULARIES.has(facet as ValueFacet) ? { waits: true } : {}),
        ...(facet === 'labels' && (filter.labels?.length ?? 0) > 1
          ? { choices: labelsChoices(t, filter.labelsMatch ?? 'all') }
          : {}),
      }
    },
  }
}
