/** Execution labels shared by the analytics charts, filters, tables and session details. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { environmentLabel } from '@/pages/analytics/utils/environmentLabel.ts'
import { valueKind } from '@/pages/analytics/utils/usageValues.ts'

import type { UsageDimension, UsageGroupValue, UsageRow } from '@/shared/api/analyticsApi.ts'
import { conversationLabels } from '@/shared/lib/actor.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'

/** The start of the id that tells a session of another record, beside its client. */
const SESSION_PREFIX = 8

export type ExecutionRows = () => readonly Pick<UsageRow, 'group'>[]

export function useExecutionWords(rows?: ExecutionRows) {
  const i18n = useI18n()
  const { t } = i18n
  const { awaited, nameOf } = useSessionNames()

  /**
   * A recorded host identifies a product. A surface alone does not identify a client or
   * editor: usage_steps.environment stores the window kind and optional WSL distribution.
   * Keep the distribution and unknown ids intact. Never infer the editor from the family.
   */
  function environmentName(surface: string, value: UsageGroupValue) {
    const [place, distro] = surface.split('@wsl:')
    const host = value.opened_host
    const family = value.family
    const client =
      family === 'claude' || family === 'codex' ? t(`open.settings.family.${family}`) : family
    let label: string
    if (host === 'codex-app' || (!host && place === 'app' && family === 'codex'))
      label = t('analytics.values.codexDesktop')
    else if (host === 'claude-desktop' || (!host && place === 'app' && family === 'claude'))
      label = t('open.place.claude-desktop')
    else {
      const key = host || place
      if (!key || !i18n.te(`open.place.${key}`)) return surface
      const where = key === 'app' ? t('analytics.values.desktop') : t(`open.place.${key}`)
      const terminal = host && place === 'ide-terminal' ? t('open.place.terminal') : ''
      label = [client, where, terminal].filter(Boolean).join(' · ')
    }
    return distro ? `${label} · WSL · ${distro}` : label
  }

  /** Where a session ran, if its record says so, else its client. */
  const sessionPlace = (value: UsageGroupValue) =>
    value.opened_host || value.opened_in
      ? environmentName(value.opened_in ?? '', value)
      : value.family

  /**
   * A session by its conversation's name, as everywhere (`useSessionNames`). One this store has no
   * record of goes by its client and the start of its id; while its name is read, by the client.
   */
  const sessionName = (value: UsageGroupValue & { id: string }, id?: string) => {
    const name = value.title || nameOf(value.id)
    const told = id ?? (name || awaited(value.id) ? undefined : value.id.slice(0, SESSION_PREFIX))
    const words = name ? [told, name] : [sessionPlace(value), told]
    return words.filter(Boolean).join(' · ') || t('session.plain')
  }

  // Compare distinct sessions before folding the list. A split can repeat one session.
  const identities = computed(() => {
    const groups = new Map<string, Set<string>>()
    for (const { group } of rows?.() ?? []) {
      const session = group.executor
      if (!session?.id || (!session.title && awaited(session.id))) continue
      const key = sessionName({ ...session, id: session.id })
        .trim()
        .toLowerCase()
      const ids = groups.get(key) ?? new Set<string>()
      ids.add(session.id)
      groups.set(key, ids)
    }
    const labels = new Map<string, string>()
    for (const ids of groups.values()) {
      if (ids.size < 2) continue
      const label = conversationLabels(ids)
      for (const id of ids) labels.set(id, label(id))
    }
    return labels
  })

  /**
   * What a value's name leaves out, for its hint and its table: where a named session ran, or the
   * meaning of an unassigned total. An account's whole id is no hint: it is the owner's to copy
   * where the account's menu offers it, never a line to read.
   */
  function valueDetail(name: UsageDimension, value: UsageGroupValue | null): string | undefined {
    if (name === 'work_item' && value && valueKind(value) === 'none')
      return t('analytics.values.noTaskDetail')
    if (name === 'executor' && value?.id && (value.title || nameOf(value.id)))
      return sessionPlace(value) || undefined
  }

  function executionName(
    name: 'executor' | 'effort' | 'environment' | 'role' | 'launch_class',
    value: UsageGroupValue & { id: string },
  ) {
    if (name === 'launch_class' && value.id === 'build')
      return t('analytics.values.buildLaunch', { code: value.id })
    if (name === 'executor') return sessionName(value, identities.value.get(value.id))
    if (name === 'environment')
      return value.id.startsWith('client:') || (!value.family && !value.opened_host)
        ? environmentLabel(value.id, t)
        : environmentName(value.id, value)
    if (name === 'effort' && i18n.te(`analytics.values.effort.${value.id}`))
      return t(`analytics.values.effort.${value.id}`)
    if (name === 'role' && i18n.te(`analytics.roles.${value.id}`))
      return t(`analytics.roles.${value.id}`)
    return value.id
  }

  return { executionName, valueDetail }
}
