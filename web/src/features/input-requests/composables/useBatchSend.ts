import { computed, ref, shallowRef } from 'vue'

/** How the last send ended: the rows that went, and those that did not. */
export interface BatchEnd<Row> {
  stayed: readonly Row[]
  went: readonly Row[]
}

/**
 * Sending the rows of a list, each by a write of its own, so that one refused holds no other back.
 *
 * `write` answers null for a row that went, else the way to read why it did not, asked once every
 * row has ended. `land` gets those reasons by the row's key before the rows count as in again, so
 * the list never stands between the two. The line over the list says how many went of how many
 * from `result`, which the next send clears.
 */
export function useBatchSend<Row extends { key: string }>() {
  /** The rows whose write is out. */
  const out = ref<ReadonlySet<string>>(new Set())
  const result = shallowRef<BatchEnd<Row> | null>(null)

  async function send<Why>(
    rows: readonly Row[],
    write: (row: Row) => Promise<(() => Why) | null>,
    land: (failed: ReadonlyMap<string, Why>) => void,
  ) {
    const keys = new Set(rows.map(({ key }) => key))
    result.value = null
    out.value = new Set([...out.value, ...keys])
    const ends = await Promise.all(rows.map(async (row) => ({ row, why: await write(row) })))
    land(new Map(ends.flatMap(({ row, why }) => (why ? [[row.key, why()] as const] : []))))
    out.value = new Set([...out.value].filter((key) => !keys.has(key)))
    result.value = {
      went: ends.filter(({ why }) => !why).map(({ row }) => row),
      stayed: ends.filter(({ why }) => why).map(({ row }) => row),
    }
  }

  /** A row that stayed turned out to have gone: its write landed and only the reply was lost. */
  function landed(key: string) {
    const end = result.value
    const row = end?.stayed.find((one) => one.key === key)
    if (!end || !row) return
    result.value = {
      went: [...end.went, row],
      stayed: end.stayed.filter((one) => one !== row),
    }
  }

  return { landed, out, result, send, sending: computed(() => out.value.size > 0) }
}
