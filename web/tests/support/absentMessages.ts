import { afterEach } from 'vitest'

// A key the catalogue does not hold is drawn as itself: the reader sees `period.today` where a word
// belongs. vue-i18n says so once, on the console, and nothing fails. Each such line is kept here
// and fails the test that drew the key, so words taken out of the catalogue while a screen still
// builds their key at run time are caught by any test that draws that screen.

const ABSENT = /^\[intlify\] Not found '([^']+)' key in '([^']+)' locale messages/u
const absent = new Set<string>()

const warn = console.warn.bind(console)
console.warn = (...words: unknown[]) => {
  const [, key, locale] = ABSENT.exec(String(words[0])) ?? []
  if (key && locale) absent.add(`${key} (${locale})`)
  else warn(...words)
}

afterEach(() => {
  const drawn = [...absent]
  absent.clear()
  if (drawn.length > 0) throw new Error(`messages the catalogue does not hold: ${drawn.join(', ')}`)
})
