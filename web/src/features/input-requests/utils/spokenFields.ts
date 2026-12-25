/**
 * A question's fields in the reader's words, where the service wrote them.
 *
 * A question with a purpose is composed by the service, its fields and their options in English:
 * «Answer», «Take it on», «Put it off». Its buttons already name each answer by what it does, in
 * the reader's language (`answerWords`); the fold under an answered question names them the
 * same, so what was pressed reads as it was pressed. The fields a purpose's question has (the
 * answer, the day it is put off until, the list a cancel stops, the findings of a group and an
 * objection's reason) take their words by id. A session's consent is answered by an agent, and
 * reads in the same words. An option the catalogue has no word for, the findings an agent
 * listed, and every field of a question an agent composed stay as written.
 *
 * Where a question with a purpose is answered by its form, as on its card, its answer is named
 * the same as its buttons name it (`answeredFields`). The day it is put off until and the
 * list a cancel stops are typed there, so their names say what to type, as the service's do, in
 * the reader's language: in Russian the form asked «Until: a day YYYY-MM-DD…» in English. What
 * is typed stays the service's to read, so its words, «3 comments» and «or», stay as it reads
 * them. The findings of a group are named there as under the answer, «Находки группы», where
 * the form said «Items in this group»; the findings themselves keep the agent's labels. What a
 * form had chosen when its question closed some other way is said in the same words
 * (`unsentChoices`), so the line under the fold reads as the form it was chosen in.
 *
 * The question whether a watch may run a script has no purpose, and the service writes its two
 * answers in both languages at once, «Approve / Одобрить»; here they are said in the reader's, on
 * the form and under it.
 */
import type { AnswerWords } from '@/features/input-requests/utils/answerWords.ts'

import type { InputRequestEntry, InputRequestField } from '@/shared/api/inputRequestModel.ts'
import { isStartWait, START_WAIT_FIELD } from '@/shared/lib/startWait.ts'

type Request = InputRequestEntry['request']
type Translate = (key: string) => string

/** The fields the service gives a question with a purpose, which take their words by id. */
const FIELD_WORDS = new Set(['answer', 'until', 'cancels', 'items', 'reason', 'start'])
/** The fields whose options say when work starts, on a question and on the wait it leaves. */
const START_WORDS = new Set(['start', START_WAIT_FIELD])
/** The fields a purpose's form types into, which say what to type in the reader's words. */
const TYPED_WORDS = new Set(['until', 'cancels'])
/** The field whose options are the answers, and the purpose whose answers are a session's. */
const ANSWER_FIELD = 'answer'
const CONSENT = 'consent'

/** Whether the question asks to approve the script a watch waits on. */
const asksScript = (request: Request) => request.prompt_message?.key === 'script_asked'
const scriptFields = ({ fields }: Request, t: Translate) =>
  fields.map((field) => ({
    ...field,
    label: t(`requests.kinds.fields.${ANSWER_FIELD}`),
    options: field.options.map((option) => ({
      ...option,
      label: t(`requests.kinds.script.${option.id}`),
    })),
  }))

function spokenField(
  field: InputRequestField,
  t: Translate,
  words: AnswerWords,
): InputRequestField {
  if (!FIELD_WORDS.has(field.id) && field.id !== START_WAIT_FIELD) return field
  const label = t(`requests.kinds.fields.${field.id}`)
  if (START_WORDS.has(field.id)) {
    const said = (id: string) => t(`requests.kinds.starts.${id}`)
    return { ...field, label, options: field.options.map(({ id }) => ({ id, label: said(id) })) }
  }
  if (field.id !== ANSWER_FIELD) return { ...field, label }
  const options = field.options.map((option) => ({
    ...option,
    label: words.option(option.id) || option.label,
  }))
  return { ...field, label, options }
}

/** The question with the service's field and option words in the reader's language. */
export function spokenRequest(request: Request, t: Translate, words: AnswerWords): Request {
  if (asksScript(request)) return { ...request, fields: scriptFields(request, t) }
  return request.purpose || isStartWait(request)
    ? { ...request, fields: request.fields.map((field) => spokenField(field, t, words)) }
    : request
}

/**
 * A purpose's field on its form: a typed field says what to type, every other one is named as
 * under the answer, the answer in the words of its buttons.
 */
function answeredField(
  field: InputRequestField,
  t: Translate,
  words: AnswerWords,
): InputRequestField {
  return TYPED_WORDS.has(field.id)
    ? { ...field, label: t(`requests.kinds.typed.${field.id}`) }
    : spokenField(field, t, words)
}

/**
 * The fields a question's form answers it in: a purpose's answer in the words of its buttons,
 * the fields typed into saying what to type in the reader's words, a group's findings under
 * the reader's name for them, and every field of a question an agent composed as it wrote it.
 * A session's consent keeps the service's words: an agent answers it, by those options.
 */
export function answeredFields(
  request: Request,
  t: Translate,
  words: AnswerWords,
): InputRequestField[] {
  if (asksScript(request)) return scriptFields(request, t)
  return !request.purpose || request.purpose === CONSENT
    ? request.fields
    : request.fields.map((field) => answeredField(field, t, words))
}
