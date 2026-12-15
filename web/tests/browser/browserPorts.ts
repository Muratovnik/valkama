import type { Server } from 'node:net'
import { createServer } from 'node:net'

export const portVariable = 'VALKAMA_BROWSER_PORT'
const defaultPort = 4174
const availablePairs = 64

export function harnessPortFor(environment: NodeJS.ProcessEnv): number {
  return Number(environment[portVariable] ?? defaultPort)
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
  for (let pair = 0; pair < availablePairs; pair += 1) {
    const port = defaultPort + pair * 3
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
