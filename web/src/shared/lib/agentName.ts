/** How an agent goes by where nobody gave it a name. */
import type { ComposerTranslation } from 'vue-i18n'

/** The usual length before comparing the rows in a list. */
const AGENT_ID_START = 8

/** The start of an agent's id, as its row and its run print it; a session prints its own. */
export const agentIdStart = (id: string) => id.slice(0, AGENT_ID_START)

/** A subagent with no label kept: by its id, since two of them were one word in one list. */
export const unnamedAgent = (id: string, t: ComposerTranslation) =>
  [t('transcript.subagent'), agentIdStart(id)].join(' ')
