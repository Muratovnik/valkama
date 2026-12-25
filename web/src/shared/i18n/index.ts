import { createI18n } from 'vue-i18n'

import { en } from '@/shared/i18n/locales/en.ts'
import { ru } from '@/shared/i18n/locales/ru.ts'

export type AppLocale = 'en' | 'ru'

export function resolveLocale(stored: string | null, languages: readonly string[]): AppLocale {
  if (stored === 'en' || stored === 'ru') return stored
  return languages.some((language) => language.toLowerCase().startsWith('ru')) ? 'ru' : 'en'
}

function initialLocale(): AppLocale {
  let stored: string | null = null
  try {
    stored = typeof localStorage === 'undefined' ? null : localStorage.getItem('valkama-locale')
  } catch {
    // Storage can be disabled; browser preference remains a complete fallback.
  }
  const languages = typeof navigator === 'undefined' ? [] : navigator.languages
  return resolveLocale(stored, languages)
}

export const messages = { en, ru } as const

const RUSSIAN = new Intl.PluralRules('ru')
/** Which of a Russian message's three forms a number takes: день, дня, дней. */
const RUSSIAN_FORMS: Record<Intl.LDMLPluralRule, number> = {
  zero: 2,
  one: 0,
  two: 1,
  few: 1,
  many: 2,
  // A fraction: «1,5 дня» takes the form of «2 дня».
  other: 1,
}

/**
 * How a `|`-separated message picks its form. English needs no rule — vue-i18n's
 * default is the English one — but applies that same two-form rule to Russian,
 * which has three, and would print «2 дней». The forms come from the platform's
 * plural rules rather than from arithmetic on the last digits.
 */
export const pluralRules = {
  ru: (choice: number, choicesLength: number) =>
    choicesLength === 3 ? RUSSIAN_FORMS[RUSSIAN.select(Math.abs(choice))] : Number(choice !== 1),
}

/**
 * The interface's named date formats, one shape for each way a time is written, so two places
 * that write the same kind of time write it alike. A format a place shapes from a period of its
 * own, or writes as a range, which `d()` cannot, stays with that place.
 *
 * The clock has 24 hours in both languages: Analytics wrote «10:03» and a card beside it
 * «02:16 AM», and two times of one evening could not be compared at a glance.
 */
const CLOCK = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const
const DATES = {
  clock: CLOCK,
  activity: { year: 'numeric', month: 'short', day: 'numeric', ...CLOCK },
  day: { month: 'short', day: 'numeric', ...CLOCK },
  /** A date alone, written out: «November 10, 2026». */
  longDate: { dateStyle: 'long' },
  /** A time of the day alone: «14:05». */
  time: CLOCK,
  /** A day of the month: «Nov 10», «10 нояб.». */
  monthDay: { month: 'short', day: 'numeric' },
  /** A moment in figures to the second, as `toLocaleString` writes it: «11/10/2026, 14:05:09». */
  numericMoment: {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    ...CLOCK,
    second: '2-digit',
  },
  /** A day of the month with its weekday: «Tue, Nov 10». */
  weekDay: { weekday: 'short', day: 'numeric', month: 'short' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>

/**
 * The interface's named number formats. When a figure is too small or too near the whole to
 * write exactly, «<1 %» or «<$0.01», the place that writes it says so: that bound is its own.
 */
const NUMBERS = {
  /** A large count shortened: «1.2K», «1,2 тыс.». */
  compact: { notation: 'compact', maximumFractionDigits: 1 },
  /** A rate beside another one: three figures, whatever its size. */
  rough: { notation: 'compact', maximumSignificantDigits: 3 },
  /** A count to a tenth at most: «2.5». */
  tenths: { maximumFractionDigits: 1 },
  /** A share in whole percents: «42%». */
  percent: { style: 'percent', maximumFractionDigits: 0 },
  /** A share to a tenth of a percent: «0.4%». */
  percentTenths: { style: 'percent', maximumFractionDigits: 1 },
  /** An amount in dollars, to the cent: «$1.25». */
  usd: { style: 'currency', currency: 'USD' },
  /** A price of a million tokens, its cents always there: «4.00», «0.0125». */
  rate: { minimumFractionDigits: 2, maximumFractionDigits: 4 },
} as const satisfies Record<string, Intl.NumberFormatOptions>

export function createAppI18n(locale: AppLocale) {
  return createI18n({
    legacy: false,
    locale,
    fallbackLocale: 'en',
    messages,
    pluralRules,
    datetimeFormats: { en: DATES, ru: DATES },
    numberFormats: { en: NUMBERS, ru: NUMBERS },
  })
}

export const i18n = createAppI18n(initialLocale())
