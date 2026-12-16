import { defineStore } from 'pinia'
import { computed, ref, shallowReactive, shallowRef } from 'vue'

import { fetchAccountNames, saveAccountNames } from '@/shared/api/quotaApi.ts'
import { typedFailure } from '@/shared/api/typedFailure.ts'
import { aliasOf, cleanAlias } from '@/shared/lib/accountAliases.ts'
import type { AccountAliases } from '@/shared/lib/accountAliases.ts'
import { profileLabels } from '@/shared/lib/accountLabel.ts'
import { useSettingsStore } from '@/shared/stores/settingsStore.ts'

type NameAttempt =
  | { kind: 'saving'; name: string; text: string; write: Promise<void> }
  | { error: unknown; kind: 'failed'; text: string }

export type AccountNamesState = 'failed' | 'loading' | 'ready'

/**
 * The owner's names for accounts, as Valkama keeps them, shared by Settings, which writes them,
 * and the Analytics page, which says them.
 *
 * The first read on a device moves the names a build before this one kept in the device's
 * settings: they are written with `replace` false, so a name the store already has stays, and
 * they leave the device only once the store has taken them. A move that fails leaves them for the
 * next read, which reads what the store has meanwhile. Reads and writes go one after another, so
 * an older answer never lands after a newer one, and a read again after one succeeded keeps the
 * names it had while it waits and if it fails.
 */
export const useAccountNamesStore = defineStore('accountNames', () => {
  const settingsStore = useSettingsStore()
  const names = shallowRef<AccountAliases>({})
  const profiles = shallowRef<AccountAliases>({})
  const labels = computed(() => profileLabels(profiles.value, names.value))
  const state = ref<AccountNamesState>('loading')
  /** Whether a read has succeeded: until then no name is known, not even the lack of one. */
  const known = ref(false)
  let queue: Promise<unknown> = Promise.resolve()
  let reading: Promise<void> | null = null

  function inTurn<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task)
    queue = run.catch(() => null)
    return run
  }

  function retireLocalName(id: string) {
    const kept = settingsStore.settings.accountAliases
    if (!Object.hasOwn(kept, id)) return
    const rest = Object.entries(kept).filter(([key]) => key !== id)
    settingsStore.settings.accountAliases = Object.fromEntries(rest)
  }

  async function directory() {
    const answer = await fetchAccountNames()
    profiles.value = answer.profiles
    return answer.names
  }

  async function moveKept(): Promise<AccountAliases | null> {
    const kept = settingsStore.settings.accountAliases
    const keys = Object.keys(kept)
    // Resolve an uncertain manual clear before a legacy value can fill its slot again.
    if (!keys.length || keys.some((id) => unconfirmed.has(id))) return null
    let stored: AccountAliases
    try {
      await saveAccountNames(kept, false)
    } catch {
      stored = await directory()
      // With replace=false any existing name wins. A partial read is no receipt.
      if (keys.every((id) => Object.hasOwn(stored, id))) settingsStore.settings.accountAliases = {}
      return stored
    }
    settingsStore.settings.accountAliases = {}
    return null
  }

  async function readNow() {
    try {
      accept((await moveKept()) ?? (await directory()))
    } catch {
      state.value = 'failed'
    }
  }

  /** Read the names again; a read already under way answers for this one. */
  function read(): Promise<void> {
    reading ??= inTurn(readNow).finally(() => {
      reading = null
    })
    return reading
  }

  // The field's text outlives its tab until this account's own save succeeds.
  // An unrelated account's success must never consume the retry.
  const attempts = shallowReactive(new Map<string, NameAttempt>())
  const attempt = (id: string) => attempts.get(id)
  const edited = computed(() => [...attempts.keys()])
  function forgetFailure(id: string) {
    if (attempts.get(id)?.kind === 'failed') attempts.delete(id)
  }

  // A dropped PUT reply followed by an unavailable read leaves the previous
  // name unsafe to use for skipping an edit. Every full names answer settles it.
  const unconfirmed = new Set<string>()
  const canCompare = (id: string) => !unconfirmed.has(id) && attempts.get(id)?.kind !== 'saving'

  function accept(next: AccountAliases) {
    names.value = next
    known.value = true
    state.value = 'ready'
    for (const id of unconfirmed) {
      const current = attempts.get(id)
      if (current?.kind === 'failed' && (aliasOf(next, id) ?? '') === cleanAlias(current.text)) {
        retireLocalName(id)
        attempts.delete(id)
      }
    }
    unconfirmed.clear()
  }

  /** Reconcile an uncertain answer inside this turn, without enqueueing another PUT. */
  async function writeName(id: string, name: string) {
    try {
      accept(await saveAccountNames({ [id]: name }))
    } catch (error) {
      const { status } = typedFailure(error)
      if (status !== null && status >= 400 && status < 500) throw error
      // An explicit clear also retracts the old device-only alias. Do not let a
      // future tab import it over a deletion whose reply was lost.
      if (name === '') retireLocalName(id)
      unconfirmed.add(id)
      try {
        accept(await directory())
      } catch {
        throw error
      }
      if ((aliasOf(names.value, id) ?? '') !== name) throw error
    }
  }

  /** Equal consecutive requests share the answer. Preserve the text before cleaning it. */
  function save(id: string, name: string, text = name) {
    const current = attempts.get(id)
    if (current?.kind === 'saving' && current.name === name) {
      if (current.text !== text) attempts.set(id, { ...current, text })
      return current.write
    }
    const write: Promise<void> = inTurn(async () => {
      try {
        await writeName(id, name)
        retireLocalName(id)
        const latest = attempts.get(id)
        if (latest?.kind === 'saving' && latest.write === write) attempts.delete(id)
      } catch (error) {
        const latest = attempts.get(id)
        if (latest?.kind === 'saving' && latest.write === write)
          attempts.set(id, { kind: 'failed', error, text: latest.text })
        throw error
      }
    })
    attempts.set(id, { kind: 'saving', name, text, write })
    return write
  }

  return {
    names,
    profiles,
    labels,
    state,
    known,
    read,
    save,
    attempt,
    canCompare,
    edited,
    forgetFailure,
  }
})
