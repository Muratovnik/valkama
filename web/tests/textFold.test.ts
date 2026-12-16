/**
 * Text as every search of the interface compares it: what a typed term finds in
 * a text, and where each folded character came from.
 */
import { describe, expect, it } from 'vitest'

import { fold, holdsTerm, RUN_BREAK, termOf } from '@/shared/lib/textFold.ts'

/** Whether what the reader types is found in a text. */
const found = (words: string, typed: string) => holdsTerm(words, termOf(typed))

describe('a term in a text', () => {
  it('is found whatever the case of either', () => {
    expect(found('Fix the Login PAGE', 'login page')).toBe(true)
    expect(found('Сломан ВХОД', 'вход')).toBe(true)
    expect(found('сломан вход', 'ВХОД')).toBe(true)
  })

  it('reads «ё» as «е», typed or written', () => {
    expect(found('Всё ещё', 'все еще')).toBe(true)
    expect(found('Все еще', 'всё ещё')).toBe(true)
    expect(found('Всё', 'всё')).toBe(true)
  })

  it('reads a Latin letter without its marks, composed or written apart', () => {
    expect(found('Café crème', 'cafe creme')).toBe(true)
    expect(found('Café', 'café')).toBe(true)
    expect(found('café', 'café')).toBe(true)
    expect(found('NAÏVE', 'naive')).toBe(true)
  })

  it('does not count a stress written over a Cyrillic vowel', () => {
    expect(found('Заме́тка', 'заметка')).toBe(true)
    expect(found('заметка', 'заме́тка')).toBe(true)
  })

  it('keeps a Cyrillic letter its mark makes apart from the letter without it', () => {
    expect(found('мой', 'мои')).toBe(false)
    expect(found('мои', 'мой')).toBe(false)
    expect(found('ї', 'і')).toBe(false)
    // The letter written apart from its mark is the letter written whole.
    expect(found('мой', 'мой')).toBe(true)
  })

  it('reads a run of white space as one space, and none at the edges of a run', () => {
    expect(found('two   words\n\there', 'two words here')).toBe(true)
    expect(found('two words', 'two   words')).toBe(true)
    expect(termOf('  padded  ')).toBe('padded')
  })

  it('never spans two runs of words', () => {
    const row = ['MAIN-1', 'Backlog'].join(RUN_BREAK)
    expect(found(row, 'main-1 backlog')).toBe(false)
    expect(found(row, 'main-1')).toBe(true)
    expect(found(row, 'backlog')).toBe(true)
    // What is typed is one run, whatever it holds.
    expect(termOf(`a${RUN_BREAK}b`)).toBe('a b')
  })

  it('is nothing when only space is typed, and every text holds it', () => {
    expect(termOf('   ')).toBe('')
    expect(holdsTerm('anything', termOf('   '))).toBe(true)
  })
})

describe('a folded text', () => {
  it('says where in the source each of its characters came from', () => {
    // «É», two spaces that are one, «x»: the space stands where the first space was.
    expect(fold('É  x')).toEqual({ ends: [1, 2, 4], starts: [0, 1, 3], text: 'e x' })
  })

  it('maps a letter written apart from its mark to both, so a mark covers the whole letter', () => {
    expect(fold('éb')).toEqual({ ends: [2, 3], starts: [0, 2], text: 'eb' })
  })

  it('keeps a letter outside the BMP whole', () => {
    expect(fold('a😀b')).toEqual({ ends: [1, 3, 3, 4], starts: [0, 1, 1, 3], text: 'a😀b' })
  })
})
