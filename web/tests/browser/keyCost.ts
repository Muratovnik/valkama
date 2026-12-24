/**
 * What keys cost the page's main thread: each task it ran from the first key until what the last
 * one asked for stood still, by the processor time the thread spent on it, and the frames each key
 * took to get where it was going.
 *
 * A task of 50 ms is the platform's long task, one a reader feels. The platform times it by the
 * wall, so it counts what the thread waited while other work had its processor: a task of End that
 * costs 30 ms was read as 50 to 82 on a busy machine. Chromium's trace says both times of a task.
 * The keys go through DevTools, and the page itself says when each has done its work, so neither a
 * call of the test's own nor a snapshot of a kept trace lands among the tasks.
 */
import type { Browser, Page } from '@playwright/test'

/** From here a task is long: the platform's own line. */
const LONG_MS = 50

/** The keys measured, as DevTools is told them. */
const CODES = { ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, End: 35, PageDown: 34 } as const

/** A key, and the attribute of the focused row it changes: to `to`, or to anything else. */
export interface KeyStep {
  attribute: string
  key: keyof typeof CODES
  to?: string
}

export interface KeyCost {
  /** How many frames each key took until its row said what it was to say. */
  frames: number[]
  /** The processor time of each long task, in whole milliseconds, in the order they ran. */
  long: number[]
  /** The processor time of the longest task, in milliseconds. */
  longest: number
}

interface TraceEvent {
  name: string
  pid: number
  tid: number
  ts: number
  args?: { data?: { message?: string } }
  /** Microseconds by the wall, and those the thread ran; a time of zero is left out. */
  dur?: number
  tdur?: number
}

/** The marks the page leaves in the trace round what is measured. */
const MARKS = { pressed: 'key-cost-pressed', still: 'key-cost-still' }

type Armed = KeyStep & { first: boolean; last: boolean }
interface Watch {
  done: Promise<number>
  arm: (step: Armed) => void
}

/** Gives the page `keyCostWatch`: armed for a step, it says when the next key has done its work. */
const watchKeys = (page: Page) =>
  page.evaluate((marks) => {
    let step: Armed | null = null
    let from: string | null = null
    let frames = 0
    let done: ((frames: number) => void) | null = null
    const said = () =>
      document.activeElement?.closest('tr')?.getAttribute(step?.attribute ?? '') ?? null
    const still = () => {
      console.timeStamp(marks.still)
      done?.(frames)
    }
    const look = () => {
      frames += 1
      const now = said()
      const there = now !== null && (step?.to === undefined ? now !== from : now === step.to)
      if (!there) requestAnimationFrame(look)
      else if (step?.last) setTimeout(still, 300)
      else done?.(frames)
    }
    const pressed = () => {
      if (step?.first) console.timeStamp(marks.pressed)
      requestAnimationFrame(look)
    }
    const watch: Watch = {
      done: Promise.resolve(0),
      arm(armed) {
        step = armed
        from = said()
        frames = 0
        watch.done = new Promise((resolve) => {
          done = resolve
        })
        // At the window, ahead of whatever on the page could hold the key back.
        window.addEventListener('keydown', pressed, { capture: true, once: true })
      },
    }
    Object.assign(window, { keyCostWatch: watch })
  }, MARKS)

/** The processor time of each task between the page's marks, in milliseconds. */
function tasksIn(trace: Buffer): number[] {
  const { traceEvents } = JSON.parse(trace.toString()) as { traceEvents: TraceEvent[] }
  const marked = (message: string) => {
    const mark = traceEvents.find(
      ({ args, name }) => name === 'TimeStamp' && args?.data?.message === message,
    )
    if (!mark) throw new Error(`The trace holds no ${message}`)
    return mark
  }
  const { pid, tid, ts: from } = marked(MARKS.pressed)
  const { ts: to } = marked(MARKS.still)
  const tasks = traceEvents.filter(
    ({ dur = 0, name, ts, ...at }) =>
      name === 'RunTask' && at.pid === pid && at.tid === tid && ts + dur > from && ts < to,
  )
  // Without the thread's clock every task would read as free.
  if (!tasks.some(({ tdur }) => tdur)) throw new Error('The trace holds no processor time')
  return tasks.map(({ tdur = 0 }) => tdur / 1000)
}

/** Presses the keys of `steps` one after another from the row focus is on: what they cost. */
export async function keyCost(
  { browser, page }: { browser: Browser; page: Page },
  steps: readonly KeyStep[],
): Promise<KeyCost> {
  await watchKeys(page)
  const devtools = await page.context().newCDPSession(page)
  const run = async (expression: string) => {
    const { exceptionDetails, result } = await devtools.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (exceptionDetails) throw new Error(exceptionDetails.text)
    return Number(result.value)
  }
  await browser.startTracing(page, {
    categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline'],
  })
  const frames: number[] = []
  let trace: Buffer
  try {
    for (const [at, step] of steps.entries()) {
      const armed: Armed = { ...step, first: at === 0, last: at === steps.length - 1 }
      await run(`keyCostWatch.arm(${JSON.stringify(armed)})`)
      const key = { key: step.key, code: step.key, windowsVirtualKeyCode: CODES[step.key] }
      await devtools.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
      await devtools.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
      frames.push(await run('keyCostWatch.done'))
    }
  } finally {
    trace = await browser.stopTracing()
    await devtools.detach()
  }
  const tasks = tasksIn(trace)
  return {
    frames,
    long: tasks.filter((ms) => ms >= LONG_MS).map((ms) => Math.round(ms)),
    longest: Math.max(...tasks),
  }
}

/** A frame at 60 a second: one task this much longer than another is seen as slower. */
const FRAME_MS = 1000 / 60

/** What the same keys cost in two views, read one right after the other. */
export interface CostPair {
  flat: KeyCost
  tree: KeyCost
}

/**
 * Whether the tree's keys cost a reader more than the flat list's: a long task, and one longer than
 * the flat list's longest by over a frame. The line of 50 ms alone would not do: both views' End
 * takes 27 to 46 ms, and a neighbour on the machine, which shares the processor's cache and clock,
 * carries either over it. It slows both alike, so the two are read together and compared.
 */
export const costsMore = ({ flat, tree }: CostPair) =>
  tree.long.length > 0 && tree.longest - flat.longest > FRAME_MS

/**
 * The pairs `read` gives until one in which the tree costs no more, up to `most`. Other work can
 * reach one view of a pair and not the other, so a cost every pair has is the tree's own, and one a
 * single pair has is not.
 */
export async function pairedCosts(read: () => Promise<CostPair>, most = 3): Promise<CostPair[]> {
  const pairs = [await read()]
  while (pairs.length < most && pairs.every((pair) => costsMore(pair))) pairs.push(await read())
  return pairs
}
