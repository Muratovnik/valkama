'use strict'

const { createHash } = require('node:crypto')
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { isDeepStrictEqual } = require('node:util')

const inputs = new Map()
const desktop = join(__dirname, '..')

function digest(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

// This package lists literal source paths, including the original package.json.
// The installer checks the same list before touching an existing installation.
function sources() {
  const { build } = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'))
  const hashes = (paths) => Object.fromEntries(paths.map((file) => [file, digest(join(desktop, file))]))
  return {
    files: hashes(build.files),
    packaging: hashes([
      'package-lock.json', build.beforePack, build.afterPack, build.afterAllArtifactBuild,
      build.nsis.include, build.win.icon,
    ]),
  }
}

exports.beforePack = ({ appOutDir }) => {
  inputs.set(appOutDir, sources())
}

exports.afterPack = ({ appOutDir, packager }) => {
  const snapshot = inputs.get(appOutDir)
  if (!isDeepStrictEqual(snapshot, sources())) throw new Error('Desktop sources changed during packaging')
  const resources = packager.getResourcesDir(appOutDir)
  const archive = digest(join(resources, 'app.asar'))
  writeFileSync(join(resources, 'desktop-sources.json'), JSON.stringify({ archive, files: snapshot.files }))
  inputs.set(appOutDir, { snapshot, archive })
}

// Keep the local build record outside the output tree. Copying release/ from
// another build must not also replace the hashes used to accept its installer.
exports.afterAllArtifactBuild = ({ artifactPaths, outDir }) => {
  if (outDir !== join(desktop, 'release')) return
  const { build, version } = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'))
  const installer = join(outDir, `${build.productName} Setup ${version}.exe`)
  if (!artifactPaths.includes(installer)) return
  const unpacked = join(outDir, 'win-unpacked')
  const { snapshot, archive } = inputs.get(unpacked)
  if (!isDeepStrictEqual(snapshot, sources())) throw new Error('Desktop sources changed during packaging')
  const cache = join(desktop, '..', '.cache')
  mkdirSync(cache, { recursive: true })
  writeFileSync(join(cache, 'desktop-build.json'), JSON.stringify({
    ...snapshot, archive,
    program: digest(join(unpacked, `${build.productName}.exe`)),
    installer: digest(installer),
  }))
}
