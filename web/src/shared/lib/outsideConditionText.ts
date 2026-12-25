/**
 * The conditions of the world outside in the reader's language, from the key and values the
 * server composed them of (`outsideConditionModel.ts`): what is waited for, how the wait ended,
 * and how its checks go. The words are `outside.*` (`outsideConditionMessages.ts`).
 */
import type {
  Checked,
  CheckError,
  OutsideCondition,
  OutsideOutcome,
  Seen,
} from '@/shared/api/outsideConditionModel.ts'
import type { MomentWords, Say } from '@/shared/lib/composedText.ts'

const C = 'outside.condition'
const O = 'outside.outcome'

/** A commit as people name one. */
const short = (commit: string) => commit.slice(0, 7)
/** The page, or the field of its answer that is compared. */
const place = (say: Say, url: string, field: string | null) =>
  field === null ? url : say('outside.field', { field, url })

export function outsideConditionText(message: OutsideCondition, say: Say): string {
  switch (message.key) {
    case 'github_commit': {
      const { commit, repository } = message.values
      return say(`${C}.commit`, { commit: short(commit), repository })
    }
    case 'github_release': {
      return say(`${C}.release`, message.values)
    }
    case 'github_thread': {
      const { awaits, target, what } = message.values
      return say(`${C}.${what}.${awaits}`, { target })
    }
    case 'package': {
      const { newer, registry, ...named } = message.values
      const words = { ...named, registry: say(`outside.registry.${registry}`) }
      return say(`${C}.${newer ? 'newer' : 'package'}`, words)
    }
    case 'page': {
      const { field, test, url, value } = message.values
      return say(`${C}.page.${test}`, { page: place(say, url, field), value })
    }
    default: {
      message satisfies never
      throw new TypeError('a condition of the world outside with a key the web does not read')
    }
  }
}

function checkErrorText(error: CheckError, say: Say): string {
  return say(`outside.error.${error.key}`, error.values)
}

function seenText(seen: Seen, say: Say): string {
  if (seen.key === 'checks' && seen.values.total === 0) return say('outside.seen.noChecks')
  if (seen.key === 'script' && !seen.values.said) return say('outside.seen.notYet')
  return say(`outside.seen.${seen.key}`, seen.values)
}

/** How a wait ended, without what the watch's action then did. */
export function outsideOutcomeText(message: OutsideOutcome, say: Say, moment: MomentWords): string {
  switch (message.key) {
    case 'checks': {
      const { commit, failures, repository, result, total, url } = message.values
      const words = { commit: short(commit), failures, repository, total, url }
      return say(`${O}.checks.${result}`, words)
    }
    case 'github_ended': {
      const { how, ...words } = message.values
      return say(`${O}.ended.${how}`, words)
    }
    case 'github_missed': {
      const { awaits, how, ...words } = message.values
      return say(`${O}.missed.${awaits === 'answered' ? 'answer' : 'merge'}.${how}`, words)
    }
    case 'published': {
      const { registry, ...words } = message.values
      return say(`${O}.published`, { ...words, registry: say(`outside.registry.${registry}`) })
    }
    case 'page': {
      const { test, url } = message.values
      return say(`${O}.page.${test}`, { url })
    }
    case 'unreadable': {
      const { error, gone, since } = message.values
      const words = { error: checkErrorText(error, say), since: moment(since) }
      return say(`${O}.${gone ? 'gone' : 'unreadable'}`, words)
    }
    case 'github_answered':
    case 'released': {
      return say(`${O}.${message.key}`, message.values)
    }
    default: {
      message satisfies never
      throw new TypeError('an outcome of the world outside with a key the web does not read')
    }
  }
}

/**
 * How the checks of a waiting condition go, in the order they are read: what stood there and when
 * it was read, then since when it cannot be read and why; first of all, that the owner lets no
 * script run, or since when the script has not run though it should have. Plain words: what a site or a script wrote is in them.
 */
export function checkedWords(checked: Checked, say: Say, moment: MomentWords): string[] {
  const {
    at,
    error_message: error,
    error_since: since,
    off,
    seen_message: seen,
    unrun_since: unrun,
  } = checked
  return [
    off ? say('outside.off') : '',
    off || unrun === undefined ? '' : say('outside.unrun', { since: moment(unrun) }),
    seen === null ? '' : say('outside.now', { seen: seenText(seen, say) }),
    at === null ? '' : say('outside.checked', { at: moment(at) }),
    error === null || since === null
      ? ''
      : say('outside.failing', { error: checkErrorText(error, say), since: moment(since) }),
  ].filter(Boolean)
}
