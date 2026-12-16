'use strict'

const { createHash } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { isDeepStrictEqual } = require('node:util')

const inputs = new Map()

function digest(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

// This package lists literal source paths, including the original package.json.
// The installer checks the same list before touching an existing installation.
function sources() {
  const desktop = join(__dirname, '..')
  const { build } = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'))
  return Object.fromEntries(build.files.map((file) => [file, digest(join(desktop, file))]))
}

exports.beforePack = ({ appOutDir }) => {
  inputs.set(appOutDir, sources())
}

exports.afterPack = ({ appOutDir, packager }) => {
  const files = inputs.get(appOutDir)
  inputs.delete(appOutDir)
  if (!isDeepStrictEqual(files, sources())) throw new Error('Desktop sources changed during packaging')
  const resources = packager.getResourcesDir(appOutDir)
  const archive = digest(join(resources, 'app.asar'))
  writeFileSync(join(resources, 'desktop-sources.json'), JSON.stringify({ archive, files }))
}
