/**
 * A page's width has one owner: `tokens.css` names the three columns, `--size-page-column`,
 * `--size-form-column` and `--size-reading-column`, and a rule that stops anything as wide as a
 * column reads one of them.
 *
 * Six files had spelled a limit of their own, from 45 to 60rem, each kept to the left of the
 * room it had left over, so the text of one card stopped at 605px and the editor under it ran
 * on to 1600.
 *
 * A narrower limit, a menu's or a field's, is that part's own.
 */
import { rulesOf, stylesOf } from './css-rules.mjs'

const LIMITS = /(?:^|\s)(?:(?:max-)?(?:width|inline-size)|grid-template-columns): ([^;]*)/g
const LENGTH = /(?<![\w.-])(\d+(?:\.\d+)?)(px|rem)\b/g
const COLUMN = { px: 640, rem: 40 }

/** Files whose wide lengths are not a page's. */
const APART = new Set([
  // A dialog floats over the page instead of standing in it.
  'shared/ui/overlayHost.css',
  // A length no plot reaches, which turns a term of its arithmetic off.
  'shared/ui/periodPlot.css',
])

/** Every length in a rule's own declarations that is as wide as a column. */
const wideLengths = (own) =>
  [...own.matchAll(LIMITS)]
    .flatMap(([, value]) => [...value.matchAll(LENGTH)])
    .filter(([, size, unit]) => Number(size) >= COLUMN[unit])
    .map(([length]) => length)

export function scanColumns(sources) {
  return sources
    .filter(({ file }) => !APART.has(file))
    .flatMap(({ file, source }) =>
      [...rulesOf(stylesOf(file, source))].flatMap(({ chain, own }) =>
        wideLengths(own).map(
          (length) =>
            `${file}: ${chain.at(-1)} spells a column's width, ${length}; read --size-page-column, --size-form-column or --size-reading-column`,
        ),
      ),
    )
}
