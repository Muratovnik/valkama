/** Why something failed, where this build has no words for the service's own answer. */
interface AnsweredFailure {
  /** The service's sentence as it came, in English, which only a disclosure may show. */
  answer: string
  /** What the reader is told in their own language. */
  text: string
}

/** Why something failed: a sentence, with the service's answer where the sentence is a general one. */
export type FailureWords = string | AnsweredFailure

/** The sentence in the reader's language, for a line, a notice or a label. */
export const failureSentence = (failure: FailureWords) =>
  typeof failure === 'string' ? failure : failure.text

/** The same failure said inside another sentence, its answer kept. */
export const saidWithin = (
  failure: FailureWords,
  say: (sentence: string) => string,
): FailureWords =>
  typeof failure === 'string' ? say(failure) : { ...failure, text: say(failure.text) }
