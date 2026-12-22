/**
 * What the quota's two tiles on the rail say: for its five hours and for its week, the tightest
 * window across accounts (`tightest`) — the one nearest its limit by its forecast, not the one most
 * spent — by its account's name, with its share and, beside the section's name, when it runs out
 * where its forecast says it runs out before its reset (`runOut`), as the panel says it but a week
 * by its day alone (`runOutWords`), since the rail is as wide as its entries need and the part of
 * the day widened it by a fifth. The thin bar shows only measured use. The hint and full
 * panel explain the steady pace and forecast, where there is room to tell them apart.
 *
 * A tile says one account's one window and never a sum. Where it has no window to name it says
 * why in words of its own, so no source, a window that reset since it was read, an account in use
 * that reports no five-hour window (`withoutFiveHours`) and a fresh 0 % never read alike: an
 * organization nobody's source read is «No source», a fresh 0 % is the account with «0%» and
 * «up to date», and a silent window says «older reading», its share as solid as a fresh one's.
 * Its age, «reading 3 d ago», stays in the bar's label (`words.barLabel`): a tile's width must not
 * follow a reading's age, which grows while the window stays silent, since the rail is as wide as
 * its entries need. Before its first answer the tile waits as the others do (`RailTile`), and a
 * read that failed says so.
 *
 * The week's tile also says what no window of it covers: how many accounts no source read in the
 * seven days, and how much of all agents' time ran on them. One account's share alone read as the
 * whole picture while nearly all the work ran on another. The words last said are kept between
 * visits, so the tile holds their room until its answer and moves no entry under it.
 */
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useStorage } from '@vueuse/core'

import type { QuotaRead } from '@/pages/analytics/composables/useQuotaRead.ts'
import { useQuotaWords } from '@/pages/analytics/composables/useQuotaWords.ts'
import { reading, standing } from '@/pages/analytics/composables/useRailTiles.ts'
import type { RailTileModel } from '@/pages/analytics/composables/useRailTiles.ts'
import {
  answerMoment,
  runOut,
  sectionWindows,
  stands,
  stateAt,
  tightest,
  withoutFiveHours,
} from '@/pages/analytics/utils/quotaFigures.ts'

import { QUOTA_SECTIONS } from '@/shared/api/analyticsAddress.ts'
import type { QuotaSection } from '@/shared/api/analyticsAddress.ts'
import type { Quota } from '@/shared/api/analyticsApi.ts'

export function useQuotaTiles(options: {
  /** The moment the tiles stand at, in ms: a window whose reset has passed stands no more. */
  now: () => number
  read: () => QuotaRead
}) {
  const { t } = useI18n()
  const words = useQuotaWords()
  const accountLabel = (name: string) => t('analytics.quota.tile.account', { name })

  /**
   * Why a section has no window to name: no account, an account in use with no five-hour window,
   * no source, a reset since, no reading.
   */
  function nothing(quota: Quota, section: QuotaSection, now: number): RailTileModel {
    if (!quota.accounts.length) return standing('empty', t('analytics.quota.tile.noAccount'))
    const current = section === 'quota_five_hour' ? withoutFiveHours(quota, now) : null
    if (current) {
      // The account by its name, «no window» beside the section's, and the whole of it in the hint:
      // said in one line, it was cut by a third at 1440 pixels.
      const account = words.accountName(current)
      return {
        ...standing('empty', accountLabel(account)),
        quiet: false,
        count: t('analytics.quota.tile.noFiveHours'),
        leadDetail: t('analytics.quota.panel.noFiveHours', { account }),
      }
    }
    const windows = quota.accounts.flatMap((account) => sectionWindows(account, section))
    if (windows.some((window) => stands(window, now)))
      return standing('empty', t('analytics.quota.uncollected.lead'))
    let last = ''
    for (const { resets_at: at } of windows) {
      if (at && (!last || Date.parse(at) > Date.parse(last))) last = at
    }
    if (last)
      return {
        ...standing(
          'empty',
          t('analytics.quota.tile.reset', { at: words.moment(last, answerMoment(quota)) }),
        ),
        count: t('analytics.quota.tile.noWindow'),
      }
    if (quota.accounts.some((account) => account.no_source))
      return standing('empty', t('analytics.quota.tile.noSource'))
    return standing('empty', t('analytics.quota.tile.noWindow'))
  }

  /** What the tile leaves out: the accounts no source read, «1 more» beside one it names. */
  function unread(quota: Quota, named: boolean): RailTileModel['note'] {
    const accounts = quota.accounts.filter((account) => account.no_source)
    if (!accounts.length) return undefined
    const left = t(`analytics.quota.tile.${named ? 'moreUnread' : 'unread'}`, accounts.length)
    const shares = accounts
      .map((account) => account.unread_time_share)
      .filter((share) => share !== null)
    if (!shares.length) return { text: left, detail: t('analytics.quota.panel.noSource') }
    // Every share is of the same time, so they add up; rounding may carry the sum past the whole.
    const whole = Math.min(
      1,
      shares.reduce((sum, one) => sum + one, 0),
    )
    const share = words.share(whole * 100)
    return {
      text: t('analytics.quota.tile.unreadTime', { accounts: left, share }),
      detail: t('analytics.quota.tile.unreadDetail', { share }),
    }
  }

  /** The note of the week's tile as last said; empty where its last answer left nothing out. */
  const kept = useStorage('valkama-analytics-unread-note', '')

  /** The week's tile with its note, or with the room of the last one while no answer stands. */
  function week(): RailTileModel {
    const read = options.read()
    const shown = tile('quota_week')
    return read.status === 'ready'
      ? { ...shown, note: unread(read.quota, shown.state === 'ready') }
      : { ...shown, noteRoom: kept.value }
  }

  function tile(section: QuotaSection): RailTileModel {
    const read = options.read()
    if (read.status === 'loading') return reading()
    if (read.status === 'failed') return standing('failed', t('analytics.rail.failed'))
    const { quota } = read
    const now = options.now()
    const found = tightest(quota, section, now)
    if (!found) return { ...nothing(quota, section, now), busy: read.refreshing }
    const { account, window } = found
    const name = words.accountName(account)
    const today = answerMoment(quota)
    const answered = Date.parse(today)
    // A window spent already has run out: its share says so, and its state how old that is.
    const out = runOut(window, answered)
    const count =
      stateAt(window, now, quota.fresh_for_seconds) === 'fresh' &&
      out !== null &&
      out > now &&
      Number.isFinite(out)
        ? t('analytics.quota.tile.runsOut', { at: words.runOutWords(window, out, today, true) })
        : words.stateWords(window, now, quota.fresh_for_seconds)
    const label = accountLabel(name)
    return {
      ...standing('ready', window.kind === 'week_model' ? `${label}, ${window.model}` : label),
      quiet: false,
      leadDetail: t('analytics.quota.tile.detail', {
        window: words.windowName(window),
        account: name,
      }),
      aside: t('analytics.quota.tile.used', { share: words.share(window.latest.used_percent) }),
      count,
      busy: read.refreshing,
      meter: {
        label: words.barRead(window, now, today, quota.fresh_for_seconds),
        used: window.latest.used_percent,
      },
    }
  }

  const tiles = computed(() =>
    Object.fromEntries(
      QUOTA_SECTIONS.map((section) => [section, section === 'quota_week' ? week() : tile(section)]),
    ),
  )
  watch(
    () => (options.read().status === 'ready' ? (week().note?.text ?? '') : null),
    (said) => {
      if (said !== null) kept.value = said
    },
    { immediate: true },
  )

  return { tiles }
}
