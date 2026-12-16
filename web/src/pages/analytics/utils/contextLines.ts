/**
 * The section «Context composition» as figures: the classes ranked by their tokens, the tree of
 * classes and sources the section's table shows, «Not attributed» apart with its reasons, the
 * period's whole and how far reading the runs again has come. Drawn from one answer
 * (`fetchContextUsage`), with no word in it: the section names each line.
 *
 * A line's tokens are every kind its requests carried for it, the cache reads with them and the
 * reasoning not, which output already holds: what `valkama usage context` ranks by, so the
 * section and the command say the same figures (`tests/test_analytics_context_section.py`). A
 * class is the sum of its sources, and the whole is the sum of the classes and «Not attributed».
 * Costs are added in whole millionths of a dollar, as the server adds them.
 *
 * The skill listing (`skill/*`) is one source of the skills; under it, each skill's share of it
 * (`listing`), the first `LISTING_SHOWN` by tokens and the rest as one line, computed when read
 * and part of no other line. A skill's window — what the requests cost while it ran — stands on
 * the skill's own line and is added to nothing; a window of a skill with no line in the period
 * has no line to stand on, and is not shown.
 */
import type {
  ContextListing,
  ContextRow,
  ContextUsage,
  ContextWindow,
} from '@/shared/api/analyticsContextApi.ts'
import type { UsageTokens } from '@/shared/api/planningUsageApi.ts'

/** The class of what no record explains: one line, whatever its reasons. */
const UNATTRIBUTED = 'unattributed'
/** The subject of the skill listing, which names every skill at once. */
const LISTING_SUBJECT = '*'
/** How many skills' shares of the listing stand as lines of their own; the rest is one line. */
export const LISTING_SHOWN = 5

/** The figures of one line. */
export interface ContextFigures {
  /** Input read anew, not from the cache. */
  anew: number
  /** What the line added to the context, as its records grew it. */
  appended: number
  /** The records that brought it; null where none is counted, as for a share of the listing. */
  calls: number | null
  /** Of its tokens, how many were split by characters rather than measured. */
  estimated: number
  /** In whole millionths of a dollar; null with no priced token. */
  micro: number | null
  output: number
  /** Cache reads. */
  read: number
  /** Whether a turn still running wrote any of it. */
  running: boolean
  /** Every kind the requests carried for it but reasoning: what the line is ranked by. */
  tokens: number
  /** Cache writes, of both lifetimes. */
  write: number
}

export interface ContextLine {
  /** How many shares the rest stands for. */
  count: number
  figures: ContextFigures
  id: string
  /** The class it is of. */
  klass: string
  parentId: string | null
  /** A class, a source, the skill listing, a skill's share of it, or the rest of those shares. */
  role: 'class' | 'listing' | 'rest' | 'share' | 'source'
  /** A share's part of the listing's tokens; null where the listing kept none. */
  share: number | null
  /** The subject as the client wrote it: a source's, or the skill of a share; null for none. */
  subject: string | null
  /** What the requests made while this skill ran spent, apart from every sum. */
  window: ContextFigures | null
}

/** «Not attributed»: its figures and each reason with its tokens, most first. */
interface Unattributed {
  figures: ContextFigures
  reasons: readonly { reason: string; tokens: number }[]
}

export interface ContextComposition {
  /** The classes by their tokens, most first; «Not attributed» is none of them. */
  classes: readonly ContextLine[]
  /** The tree: each class followed by its sources, the listing by its shares. */
  lines: readonly ContextLine[]
  /**
   * The share of the runs read again so far, while some still wait; null when none waits, and
   * nothing then stands in «Not attributed» for that reason.
   */
  reread: number | null
  /** Whether any line holds a turn still running. */
  running: boolean
  /** The classes and «Not attributed» together. */
  total: ContextFigures
  unattributed: Unattributed
}

const NONE: ContextFigures = {
  tokens: 0,
  appended: 0,
  read: 0,
  write: 0,
  anew: 0,
  output: 0,
  micro: null,
  calls: null,
  estimated: 0,
  running: false,
}

const count = (value: number | null) => (value === null ? 0 : value)
const micro = (usd: number | null) => (usd === null ? null : Math.round(usd * 1e6))

/** The kinds of a line's tokens, the reasoning left out as output holds it. */
function kinds(tokens: UsageTokens) {
  const read = count(tokens.cached_read)
  const write = count(tokens.cache_write_5m) + count(tokens.cache_write_1h)
  const anew = count(tokens.input)
  const output = count(tokens.output)
  return { read, write, anew, output, tokens: read + write + anew + output }
}

type Measured = Pick<
  ContextRow,
  'appended_tokens' | 'calls' | 'estimated_api_cost_usd' | 'estimated_tokens' | 'running' | 'tokens'
>

function figuresOf(row: Measured): ContextFigures {
  return {
    ...kinds(row.tokens),
    appended: row.appended_tokens,
    micro: micro(row.estimated_api_cost_usd),
    calls: row.calls,
    estimated: row.estimated_tokens,
    running: row.running,
  }
}

function windowFigures(window: ContextWindow): ContextFigures {
  return {
    ...NONE,
    ...kinds(window.tokens),
    micro: micro(window.estimated_api_cost_usd),
    calls: window.requests,
  }
}

/** Figures added up; a null stays null only where every part was. */
function together(parts: readonly ContextFigures[]): ContextFigures {
  const nullable = (pick: (one: ContextFigures) => number | null) => {
    const known = parts.map((one) => pick(one)).filter((value) => value !== null)
    return known.length ? known.reduce((sum, value) => sum + value, 0) : null
  }
  const sum = (pick: (one: ContextFigures) => number) =>
    parts.reduce((all, one) => all + pick(one), 0)
  return {
    tokens: sum((one) => one.tokens),
    appended: sum((one) => one.appended),
    read: sum((one) => one.read),
    write: sum((one) => one.write),
    anew: sum((one) => one.anew),
    output: sum((one) => one.output),
    micro: nullable((one) => one.micro),
    calls: nullable((one) => one.calls),
    estimated: sum((one) => one.estimated),
    running: parts.some((one) => one.running),
  }
}

const sourceOf = (row: ContextRow) => row.group.context_source

/** Recover rounded 0 and 1 from the same token kinds and complete listing as the server. */
function listingShares(listing: readonly ContextListing[]) {
  const entries = listing.map((row) => ({ row, figures: figuresOf(row) }))
  const whole = entries.reduce((sum, { figures }) => sum + figures.tokens, 0)
  return {
    whole,
    entries: entries.map(({ row, figures }) => ({
      row,
      figures,
      share: whole > 0 && (row.share === 0 || row.share === 1) ? figures.tokens / whole : row.share,
    })),
  }
}

interface SkillFigures {
  cost: number | null
  count: number | null
  running: boolean
  tokens: number
  unpriced: number
}

export interface ObservedSkill {
  listing?: SkillFigures & { share: number | null }
  load?: SkillFigures
  window?: SkillFigures
}

const skillFigures = (
  part: ContextListing | ContextRow | ContextWindow,
  count: number | null,
): SkillFigures => ({
  tokens: kinds(part.tokens).tokens,
  cost: part.estimated_api_cost_usd,
  unpriced: part.unpriced_tokens,
  count,
  running: 'running' in part && part.running,
})

/** Searchable names from the complete answer, joined by exact name across its three views. */
export function observedSkills(usage: ContextUsage) {
  const skills = new Map<string, ObservedSkill>()

  function named(name: string | null) {
    if (name === null || name === LISTING_SUBJECT) return null
    const skill = skills.get(name) ?? {}
    skills.set(name, skill)
    return skill
  }

  for (const { row, share } of listingShares(usage.listing).entries) {
    const skill = named(row.skill)
    if (skill) skill.listing = { ...skillFigures(row, null), share }
  }
  for (const row of usage.rows) {
    const { class: klass, subject, unknown } = sourceOf(row)
    if (klass !== 'skill' || unknown) continue
    const skill = named(subject)
    if (skill) skill.load = skillFigures(row, row.calls)
  }
  for (const window of usage.skill_windows) {
    const skill = named(window.skill)
    if (skill) skill.window = skillFigures(window, window.requests)
  }
  return skills
}

/** The shares of the listing under its line: the first by tokens, then the rest as one line. */
function shareLines(parent: ContextLine, listing: readonly ContextListing[]): ContextLine[] {
  const { entries, whole } = listingShares(listing)
  const shown = entries.slice(0, LISTING_SHOWN).map(({ row, figures, share }, at): ContextLine => ({
    // A listing version no share was kept for names no skill: its place names its line.
    id: row.skill === null ? `${parent.id}|unkept:${at}` : `${parent.id}|share:${row.skill}`,
    parentId: parent.id,
    klass: parent.klass,
    role: 'share',
    subject: row.skill,
    figures,
    window: null,
    share,
    count: 0,
  }))
  const left = entries.slice(LISTING_SHOWN)
  if (!left.length) return shown
  const figures = together(left.map((entry) => entry.figures))
  return [
    ...shown,
    {
      id: `${parent.id}|rest`,
      parentId: parent.id,
      klass: parent.klass,
      role: 'rest',
      subject: null,
      figures,
      window: null,
      share: whole > 0 ? figures.tokens / whole : null,
      count: left.length,
    },
  ]
}

/** The answer as the section draws it. */
export function contextComposition(usage: ContextUsage): ContextComposition {
  const windows = new Map(
    usage.skill_windows
      .filter((window) => window.skill !== null)
      .map((window) => [window.skill, windowFigures(window)]),
  )
  const attributed = usage.rows.filter((row) => sourceOf(row).class !== UNATTRIBUTED)
  const apart = usage.rows.filter((row) => sourceOf(row).class === UNATTRIBUTED)

  const byClass = new Map<string, ContextRow[]>()
  for (const row of attributed) {
    const klass = sourceOf(row).class
    const group = byClass.get(klass)
    if (group) group.push(row)
    else byClass.set(klass, [row])
  }
  const tree = [...byClass].map(([klass, rows]) => {
    const id = `class:${klass}`
    const sources = rows.map((row): ContextLine => {
      const { subject } = sourceOf(row)
      const listing = klass === 'skill' && subject === LISTING_SUBJECT
      return {
        id: `${id}|source:${subject ?? ''}`,
        parentId: id,
        klass,
        role: listing ? 'listing' : 'source',
        subject,
        figures: figuresOf(row),
        window: klass === 'skill' && !listing ? (windows.get(subject) ?? null) : null,
        share: null,
        count: 0,
      }
    })
    const head: ContextLine = {
      id,
      parentId: null,
      klass,
      role: 'class',
      subject: null,
      figures: together(sources.map((line) => line.figures)),
      window: null,
      share: null,
      count: 0,
    }
    const under = sources.flatMap((line) =>
      line.role === 'listing' ? [line, ...shareLines(line, usage.listing)] : [line],
    )
    return { head, under }
  })
  const classes = tree
    .map(({ head }) => head)
    .sort((left, right) => right.figures.tokens - left.figures.tokens)
  const reasons = apart
    .map((row) => ({ reason: sourceOf(row).subject ?? '', tokens: figuresOf(row).tokens }))
    .sort((left, right) => right.tokens - left.tokens)
  const unattributed = { figures: together(apart.map((row) => figuresOf(row))), reasons }
  const { runs_current: current, runs_waiting: waiting } = usage.reading
  return {
    classes,
    lines: tree.flatMap(({ head, under }) => [head, ...under]),
    unattributed,
    total: together([...classes.map((line) => line.figures), unattributed.figures]),
    reread: waiting > 0 ? current / (current + waiting) : null,
    running: usage.rows.some((row) => row.running),
  }
}

/** A cost in dollars from whole millionths; null stays null. */
export const dollars = (figures: Pick<ContextFigures, 'micro'>) =>
  figures.micro === null ? null : figures.micro / 1e6
