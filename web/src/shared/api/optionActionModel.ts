/**
 * The Valkama writes an option of a question carries, and what the owner's answer did with
 * them (`server/planning/option_actions.py`). An agent attaches them to the options of a
 * choice field; the server checks each as its write would be checked, keeps it as checked
 * and composes the line under the option from the action itself. The owner's answer carries
 * out the chosen option's actions, each checked again: one that no longer applies or that its
 * item refuses is not made, and the question's `option_results` says why.
 *
 * Strict like every planning contract: a key or a kind nobody declared is refused, so the
 * lists grow with the server's in the same release.
 */
import { watchConditionSchema } from '@/shared/api/composedTextModel.ts'
import { boundedText, strictObject, WORK_ITEM_REFERENCE, z } from '@/shared/api/contract.ts'
import { summarySchema } from '@/shared/api/planningCommentModel.ts'
import { LINK_KINDS } from '@/shared/api/planningRecordRules.ts'
import { serverText } from '@/shared/api/planningText.ts'

/** The writes an option may carry, and nothing else: no script, no command. */
const OPTION_ACTION_KINDS = ['transition', 'close', 'tick', 'defer', 'link', 'unlink'] as const
/** How an action of the chosen option ended. */
const OPTION_ACTION_OUTCOMES = ['carried_out', 'inapplicable', 'refused'] as const

const reference = boundedText(WORK_ITEM_REFERENCE, 20)
const title = z.string().min(1).max(200)
const written = (max: number) => z.string().min(1).max(max)
const state = written(64)
const kind = z.enum(LINK_KINDS)
const step = written(1000)
/** What is done once put-off work comes back; an option asked before that was chosen has none. */
const then = z.enum(['work', 'ask']).optional()

const line = <K extends string, V extends z.ZodRawShape>(key: K, values: V) =>
  z.object({ key: z.literal(key), values: strictObject(values) }).strict()

/** The line under the option, by its key and values, which the interface says in its language. */
export const optionActionLineSchema = z.discriminatedUnion('key', [
  line('transition', { reference, title, state, reason: written(512).nullable() }),
  line('close', { reference, title, state, summary: summarySchema }),
  line('tick', { reference, title, step }),
  line('defer', { reference, title, until: written(64), reason: written(400), then }),
  line('defer_when', {
    reference,
    title,
    until: written(64),
    reason: written(400),
    then,
    when: watchConditionSchema,
  }),
  line('link', { reference, title, kind, other: reference }),
  line('unlink', { reference, title, kind, other: reference }),
])

/** One action as the server stored it: the write, what its item showed when asked, and its line. */
export const optionActionSchema = strictObject({
  do: z.enum(OPTION_ACTION_KINDS),
  item: reference,
  state: state.optional(),
  reason: written(512).optional(),
  summary: summarySchema.optional(),
  step: written(64).optional(),
  until: written(64).optional(),
  then,
  /** The condition put-off work also waits for, as the server keeps it for the answer. */
  when: strictObject({
    on: written(64),
    params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  }).optional(),
  other: reference.optional(),
  kind: kind.optional(),
  /** Where the item stood when asked, and a tick's step by its text, which the answer must find. */
  seen: strictObject({ state, step_text: step.optional() }),
  line: optionActionLineSchema,
  /** The line in English, as an agent reads it. */
  text: serverText(),
})

const resultShape = {
  outcome: z.enum(OPTION_ACTION_OUTCOMES),
  why: serverText().nullable(),
}
type Ended = { outcome: (typeof OPTION_ACTION_OUTCOMES)[number]; why: string | null }
/** Only an action that was not made says why. */
const saysWhy = ({ outcome, why }: Ended) => (outcome === 'carried_out') === (why === null)

/** One action of the chosen option as the answer left it: `why` is null for one carried out. */
const optionActionResultSchema = strictObject(resultShape).refine(saysWhy, 'Invalid why')

/** The same on the event the action records on the item, with the action's line beside it. */
export const optionActionEventSchema = strictObject({
  line: optionActionLineSchema,
  ...resultShape,
}).refine(saysWhy, 'Invalid why')

/** The results by field, in the order of the chosen option's actions. */
export const optionResultsSchema = z.record(
  boundedText(/^[a-z][a-z0-9_-]{0,63}$/u, 64),
  z.array(optionActionResultSchema).min(1).max(20),
)

export type OptionAction = z.infer<typeof optionActionSchema>
export type OptionActionLine = z.infer<typeof optionActionLineSchema>
export type OptionActionResult = z.infer<typeof optionActionResultSchema>
export type OptionActionEvent = z.infer<typeof optionActionEventSchema>
