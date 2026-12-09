import type { UsageContext, UsageTokens } from '@/shared/api/planningUsageApi.ts'

/**
 * The rows of «What the context went to» on an item's Agents tab: the read's first sources by
 * tokens, the rest as one row and what no record explains as one, in that order. Each says its
 * share of the work's tokens, cache reads with them, in whole percent, and its cost in whole
 * cents; both are shared out by the largest remainders, so the shares add up to 100 and the costs
 * to the cost the tab's head says, to the cent. A row with no tokens and no cost says nothing and
 * is left out; a row whose work had no price has no cost.
 */
export interface ContextRow {
  /** The row's cost in whole cents, or null where none of its work had a price. */
  cents: number | null
  /** What the row is, which a reader selects it by: a source's class and subject, or its kind. */
  key: string
  kind: 'source' | 'rest' | 'unattributed'
  /** A source's class and subject as the read names them; none on the other rows. */
  klass: UsageContext['sources'][number]['class'] | null
  /** The row's share of the work's tokens, in whole percent. */
  percent: number
  /** Whether a turn still running holds any of its tokens. */
  provisional: boolean
  subject: string | null
  /** Whether the row has tokens though its whole percent is none. */
  under: boolean
  /** The row's own cost, for a cost under a cent that the cents say as none. */
  usd: number | null
}

interface Line {
  estimated_api_cost_usd: number | null
  provisional: boolean
  tokens: UsageTokens
}

/** The tokens a share counts: every kind but reasoning, which is part of the output. */
function counted(tokens: UsageTokens): number {
  const { input, cached_read, cache_write_5m, cache_write_1h, output } = tokens
  return [input, cached_read, cache_write_5m, cache_write_1h, output]
    .filter((count) => count !== null)
    .reduce((sum, count) => sum + count, 0)
}

/**
 * `whole` shared out by `weights` in whole units that add up to it: each takes the whole part of
 * its share, and the units left go one each to the largest remainders, the first of equals first.
 * With no weight at all, each takes none.
 */
export function shareOut(whole: number, weights: readonly number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  if (total <= 0) return weights.map(() => 0)
  const exact = weights.map((weight) => (whole * weight) / total)
  const shares = exact.map((value) => Math.floor(value))
  const left = whole - shares.reduce((sum, share) => sum + share, 0)
  const order = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((one, other) => other.remainder - one.remainder || one.index - other.index)
  for (const { index } of order.slice(0, left)) shares[index] += 1
  return shares
}

/** The read's lines of what no record explains, whatever the reason, as one. */
function unattributedLine(context: UsageContext): Line | null {
  const lines = context.unattributed
  if (!lines.length) return null
  const kinds = Object.keys(lines[0].tokens) as (keyof UsageTokens)[]
  const tokens = Object.fromEntries(
    kinds.map((kind) => {
      const known = lines.map((line) => line.tokens[kind]).filter((count) => count !== null)
      return [kind, known.length ? known.reduce((sum, count) => sum + count, 0) : null]
    }),
  ) as UsageTokens
  const costs = lines.map((line) => line.estimated_api_cost_usd).filter((usd) => usd !== null)
  return {
    tokens,
    estimated_api_cost_usd: costs.length ? costs.reduce((sum, usd) => sum + usd, 0) : null,
    provisional: lines.some((line) => line.provisional),
  }
}

/**
 * The rows of the block, from the read's `context` and the cost the tab's head says, which the
 * costs add up to; none where the work spent no tokens.
 */
export function contextRows(context: UsageContext, cost: number | null): ContextRow[] {
  const unattributed = unattributedLine(context)
  const lines: (Line & Pick<ContextRow, 'key' | 'kind' | 'klass' | 'subject'>)[] = [
    ...context.sources.map((source) => ({
      ...source,
      key: `${source.class}/${source.subject ?? ''}`,
      kind: 'source' as const,
      klass: source.class,
    })),
    ...(context.rest
      ? [{ ...context.rest, key: 'rest', kind: 'rest' as const, klass: null, subject: null }]
      : []),
    ...(unattributed
      ? [
          {
            ...unattributed,
            key: 'unattributed',
            kind: 'unattributed' as const,
            klass: null,
            subject: null,
          },
        ]
      : []),
  ].filter((line) => counted(line.tokens) > 0 || (line.estimated_api_cost_usd ?? 0) > 0)
  const weights = lines.map((line) => counted(line.tokens))
  if (!weights.some((weight) => weight > 0)) return []
  const percents = shareOut(100, weights)
  const cents =
    cost === null
      ? lines.map(() => null)
      : shareOut(
          Math.round(cost * 100),
          lines.map((line) => line.estimated_api_cost_usd ?? 0),
        )
  return lines.map((line, index) => ({
    key: line.key,
    kind: line.kind,
    klass: line.klass,
    subject: line.subject,
    percent: percents[index],
    under: percents[index] === 0 && weights[index] > 0,
    cents: line.estimated_api_cost_usd === null ? null : cents[index],
    usd: line.estimated_api_cost_usd,
    provisional: line.provisional,
  }))
}

/** Whether part of the work's runs is still to be read again, and stands as not attributed. */
export const rereading = (context: UsageContext) =>
  context.unattributed.some((line) => line.reason === 'not_reread' && counted(line.tokens) > 0)
