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
import { boundedText, strictObject, z } from '@/shared/api/contract.ts'
import { LINK_KINDS, summarySchema, WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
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

const line = <K extends string, V extends z.ZodRawShape>(key: K, values: V) =>
  z.object({ key: z.literal(key), values: strictObject(values) }).strict()

/** The line under the option, by its key and values, which the interface says in its language. */
export const optionActionLineSchema = z.discriminatedUnion('key', [
  line('transition', { reference, title, state, reason: written(512).nullable() }),
  line('close', { reference, title, state, summary: summarySchema }),
  line('tick', { reference, title, step }),
  line('defer', { reference, title, until: written(64), reason: written(400) }),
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
  other: reference.optional(),
  kind: kind.optional(),
  /** Where the item stood when asked, and a tick's step by its text, which the answer must find. */
  seen: strictObject({ state, step_text: step.optional() }),
  line: optionActionLineSchema,
  /** The line in English, as an agent reads it. */
  text: serverText(),
})

/** One action of the chosen option as the answer left it: `why` is null for one carried out. */
const optionActionResultSchema = strictObject({
  outcome: z.enum(OPTION_ACTION_OUTCOMES),
  why: serverText().nullable(),
}).refine((result) => (result.outcome === 'carried_out') === (result.why === null), 'Invalid why')

/** The results by field, in the order of the chosen option's actions. */
export const optionResultsSchema = z.record(
  boundedText(/^[a-z][a-z0-9_-]{0,63}$/u, 64),
  z.array(optionActionResultSchema).min(1).max(20),
)

export type OptionAction = z.infer<typeof optionActionSchema>
export type OptionActionLine = z.infer<typeof optionActionLineSchema>
export type OptionActionResult = z.infer<typeof optionActionResultSchema>
