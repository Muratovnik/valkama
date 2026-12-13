'use strict'

const { request: httpRequest } = require('node:http')

const MAX_BYTES = 1024 * 1024

// Both local GETs need an absolute deadline. A socket inactivity timeout
// alone lets a listener keep startup waiting by sending one byte at a time.
function readListener(options, timeout, send = httpRequest) {
  return new Promise((resolve) => {
    let request
    let response
    let settled = false
    function finish(status, body) {
      if (settled) return
      settled = true
      clearTimeout(deadline)
      resolve({ reachable: Boolean(response), status, body })
    }
    function failed() {
      if (settled) return
      finish(0, '')
      response?.destroy()
      request?.destroy()
    }
    const deadline = setTimeout(failed, timeout)
    try {
      request = send({ ...options, method: 'GET', timeout }, (incoming) => {
        incoming.on('error', failed)
        if (settled) {
          incoming.destroy()
          return
        }
        response = incoming
        const chunks = []
        let bytes = 0
        incoming.on('data', (chunk) => {
          if (settled) return
          bytes += chunk.length
          if (bytes > MAX_BYTES) {
            failed()
            return
          }
          chunks.push(chunk)
        })
        incoming.once('end', () => {
          if (!settled) finish(incoming.statusCode || 0, Buffer.concat(chunks).toString('utf8'))
        })
        incoming.once('close', failed)
      })
      request.on('error', failed)
      request.once('timeout', failed)
      request.end()
    } catch {
      failed()
    }
  })
}

module.exports = { readListener }
