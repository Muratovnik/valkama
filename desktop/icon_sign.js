'use strict'

// While the app's icon stands by the clock, the app serves a named pipe that says so.
// Valkama's server processes look for it: a session then shows no second icon, and the
// listener that collects all day learns when this one has died. Windows drops a pipe
// with its process, so a crash needs no cleaning up.
//
// An end that was asked for is said in the pipe before it comes. `server/ops/app_icon.py`
// is the other side and spells the same address and word.

const { createHash } = require('node:crypto')
const net = require('node:net')

const FAREWELL = 'bye\n'
/** A reader that never takes the word must not hold up quitting. */
const FAREWELL_MS = 1000

function signPath(env) {
  const slot = env.VALKAMA_TRAY_MUTEX ?? 'Local\\ValkamaTrayIcon'
  const digest = createHash('sha256').update(`${slot}\n${env.USERNAME ?? ''}`).digest('hex')
  return `\\\\.\\pipe\\valkama-icon-${digest.slice(0, 32)}`
}

/** Say the icon is up, until `leave`, which says that it goes on purpose. */
function raiseSign({ path, log }) {
  const readers = new Set()
  let leaving = null
  const server = net.createServer((reader) => {
    readers.add(reader)
    reader.on('error', () => {})
    reader.once('close', () => readers.delete(reader))
    // One that connected as the icon was going still hears that it went on purpose.
    if (leaving) reader.end(FAREWELL)
  })
  // The icon works without its sign; a second icon beside it is the worst of it.
  server.on('error', (error) => log('icon-sign-failed', { error: error.message }))
  server.listen(path)
  return {
    leave() {
      leaving ??= new Promise((resolve) => {
        const timer = setTimeout(finish, FAREWELL_MS)
        function finish() {
          clearTimeout(timer)
          for (const reader of readers) reader.destroy()
          resolve()
        }
        for (const reader of readers) reader.end(FAREWELL)
        // Closing at once would drop a reader Windows has connected and this loop has
        // not yet been told of, and to that one a silent end reads as a crash.
        setImmediate(() => server.close(finish))
      })
      return leaving
    },
  }
}

module.exports = { FAREWELL, raiseSign, signPath }
