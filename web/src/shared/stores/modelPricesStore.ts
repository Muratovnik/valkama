import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'

import {
  fetchModelPrices,
  refreshModelPrices,
  saveAutomaticPrices,
  saveOwnPrice,
} from '@/shared/api/pricesApi.ts'
import type { ModelPrice, ModelPrices } from '@/shared/api/pricesApi.ts'
import { failureMessage, typedFailure } from '@/shared/api/typedFailure.ts'

type Failure = ReturnType<typeof failureMessage>

/** What an update changed among the models shown, by their names. */
interface PriceChanges {
  added: string[]
  changed: string[]
}

const same = (a: ModelPrice['prices'], b: ModelPrice['prices']) =>
  a?.input === b?.input && a?.cached_read === b?.cached_read && a?.output === b?.output

function changesOf(before: ModelPrices | null, after: ModelPrices): PriceChanges {
  const former = new Map(before?.models.map((one) => [one.model, one.prices]))
  const moved = after.models.filter(
    ({ model, prices }) => prices && !same(former.get(model) ?? null, prices),
  )
  const isNew = ({ model }: ModelPrice) => !former.get(model)
  return {
    added: moved.filter((one) => isNew(one)).map(({ model }) => model),
    changed: moved.filter((one) => !isNew(one)).map(({ model }) => model),
  }
}

/**
 * The model prices outlive the Settings tab that shows them: an update asks a list on the
 * network and may answer after its reader has left the tab and come back.
 */
export const useModelPricesStore = defineStore('modelPrices', () => {
  const shown = shallowRef<ModelPrices | null>(null)
  const loadFailed = ref(false)
  const refreshing = ref(false)
  const changes = shallowRef<PriceChanges | null>(null)
  const switchFailure = shallowRef<Failure | null>(null)
  const refreshFailure = shallowRef<Failure | null>(null)
  let started = 0
  let applied = 0
  let presses = 0
  let writes = Promise.resolve()
  let update = Promise.resolve()

  /** Every call answers with everything, so an answer overtaken by a later call's is dropped. */
  async function take(request: () => Promise<ModelPrices>) {
    const call = ++started
    const pressed = presses
    const answer = await request()
    if (call < applied) return
    applied = call
    // A switch pressed since stands as the person left it: its own write is on its way.
    shown.value =
      pressed === presses || !shown.value ? answer : { ...answer, auto: shown.value.auto }
  }

  async function load() {
    loadFailed.value = false
    try {
      await take(fetchModelPrices)
    } catch {
      loadFailed.value = shown.value === null
    }
  }

  async function readList() {
    refreshing.value = true
    refreshFailure.value = null
    changes.value = null
    const before = shown.value
    try {
      await take(refreshModelPrices)
      if (shown.value && !shown.value.failure) changes.value = changesOf(before, shown.value)
    } catch (error) {
      refreshFailure.value = failureMessage(typedFailure(error))
    } finally {
      refreshing.value = false
    }
  }

  function refresh() {
    if (!refreshing.value) update = readList()
    return update
  }

  /** Switched on, the prices are updated at once instead of at the server's next look. */
  function setAuto(auto: boolean) {
    if (!shown.value) return
    const press = ++presses
    shown.value = { ...shown.value, auto }
    switchFailure.value = null
    writes = writes.then(async () => {
      try {
        await take(() => saveAutomaticPrices(auto))
        if (auto && press === presses) void refresh()
      } catch (error) {
        if (press !== presses) return
        switchFailure.value = failureMessage(typedFailure(error))
        shown.value = shown.value && { ...shown.value, auto: !auto }
        // The write may have held though its answer was lost, so the server is asked.
        await load()
      }
    })
  }

  /** Rejects as the write did; a write whose answer was lost may have held, so all is read anew. */
  async function changeOwn(...change: Parameters<typeof saveOwnPrice>) {
    try {
      await take(() => saveOwnPrice(...change))
    } catch (error) {
      await load()
      throw error
    }
  }

  /** Once what was pressed has held or failed, the update a switch started included. */
  async function settled() {
    await writes
    await update
  }

  return {
    shown,
    loadFailed,
    refreshing,
    changes,
    switchFailure,
    refreshFailure,
    load,
    refresh,
    setAuto,
    changeOwn,
    settled,
  }
})
