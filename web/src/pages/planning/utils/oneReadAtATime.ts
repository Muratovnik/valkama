/**
 * A read asked for again while it runs is made once more after it, however often it was asked.
 * Each card decided in a triage review asks for its whole space: read every time, the answers to
 * the first decisions held the server from the write of the next.
 */
export function oneReadAtATime(read: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | undefined
  let again = false
  async function run() {
    do {
      again = false
      await read()
    } while (again)
  }
  return () => {
    if (running) again = true
    else
      running = run().finally(() => {
        running = undefined
      })
    return running
  }
}
