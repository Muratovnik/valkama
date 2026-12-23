/**
 * The first step of a card's checklist not done yet, on its first screen. The place is the
 * step's place in the list, not a count of what is done: the third step may be next with only
 * the first of the others closed.
 */
export const workItemNextStepMessages = {
  en: {
    nextStep: {
      label: 'Next condition',
      place: '{at} of {total}',
    },
  },
  ru: {
    nextStep: {
      label: 'Следующее условие',
      place: '{at} из {total}',
    },
  },
} as const
