import type { Server } from 'node:net'
import { createServer } from 'node:net'

export const portVariable = 'VALKAMA_BROWSER_PORT'
const defaultPort = 4174
const availablePairs = 64
/** The one port of the range `fetch` and Chromium refuse to open (the Fetch standard's blocked
 * ports): a run given it as the app's port failed before its first test with «bad port». */
const refusedPort = 4190

/** The harness ports an automatic run may take, first to last; the app's is the next one up. */
export const harnessPorts = Array.from(
  { length: availablePairs },
  (_, pair) => defaultPort + pair * 3,
).filter((port) => port !== refusedPort && port + 1 !== refusedPort)

export function harnessPortFor(environment: NodeJS.ProcessEnv): number {
  return Number(environment[portVariable] ?? defaultPort)
}

/**
 * The harness port `environment` names, or a free pair picked now and named there, so that the
 * servers and workers this process starts, which load the same modules, take the same one.
 */
export async function settleHarnessPort(environment: NodeJS.ProcessEnv): Promise<number> {
  if (environment[portVariable] === undefined) {
    const reserved = await reserveBrowserPorts()
    if (!reserved)
      throw new Error(
        `no free pair of loopback ports for a browser run from ${defaultPort} up; ` +
          `name one with ${portVariable}`,
      )
    // The lease lasts until this process exits, and must not keep a finished run alive.
    reserved.lease.unref()
    environment[portVariable] = String(reserved.port)
  }
  return harnessPortFor(environment)
}

async function listen(port: number): Promise<Server | null> {
  const server = createServer((socket) => socket.destroy())
  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE' || error.code === 'EACCES') resolve(null)
      else reject(error)
    })
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => resolve(server))
  })
}

async function isFree(port: number): Promise<boolean> {
  const listener = await listen(port)
  if (!listener) return false
  await listener[Symbol.asyncDispose]()
  return true
}

/** Hold the third port while Playwright owns the first two. Concurrent automatic
 * runs cannot select the same pair, and an exited runner leaves no reservation. */
export async function reserveBrowserPorts(): Promise<{ lease: Server; port: number } | null> {
  for (const port of harnessPorts) {
    const lease = await listen(port + 2)
    if (!lease) continue
    let available = false
    try {
      available = (await isFree(port)) && (await isFree(port + 1))
      if (available) return { port, lease }
    } finally {
      if (!available) await lease[Symbol.asyncDispose]()
    }
  }
  return null
}
