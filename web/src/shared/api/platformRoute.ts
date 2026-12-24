/** Canonical clean-start Platform route (module + required Global/Space scope). */

import {
  contractGuards,
  MAX_CONTRACT_DEPTH,
  MAX_CONTRACT_NODES,
  POLLUTION_KEYS,
} from '@/shared/api/contractGuards.ts'
import {
  decodePathSegment,
  invalid,
  scopeOfPath,
  scopePath,
  validateOperatingScope,
} from '@/shared/api/operatingScope.ts'
import type { OperatingScope } from '@/shared/api/operatingScope.ts'
import { validateEntityRef } from '@/shared/api/platformEntityRef.ts'
import type { EntityRef } from '@/shared/api/platformEntityRef.ts'
import type { ModuleId, ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { UUID_LOWERCASE } from '@/shared/api/platformRefGuards.ts'

export { sameScope, validateOperatingScope } from '@/shared/api/operatingScope.ts'
export type { OperatingScope } from '@/shared/api/operatingScope.ts'

const MAX_ENTITY_BYTES = 4096
const MAX_STATE_BYTES = 4096
const BASE64URL = /^[A-Za-z0-9_-]+$/u
const MODULE_ID = /^[a-z][a-z0-9-]{0,63}$/u

export type PlatformRouteUnavailable = {
  input_module_id: string
  input_scope: OperatingScope
  reason:
    | 'unknown-module'
    | 'unsupported-view'
    | 'unsupported-scope'
    | 'incompatible-entity'
    | 'retired-scope'
  recovery:
    { available_modules: readonly ModuleId[]; kind: 'choose-module' } | { kind: 'choose-space' }
  status: 'unavailable'
}

export type PlatformRouteResolution = PlatformRoute | PlatformRouteUnavailable
type ModuleRouteState = Record<string, string | number | boolean>

export type PlatformRoute = {
  module_id: ModuleId
  scope: OperatingScope
  entity?: EntityRef
  state?: Record<string, string | number | boolean>
}

export type ManifestRouteAuthority =
  | { status: 'ready' }
  | { reason: 'unsupported-scope' | 'incompatible-entity'; status: 'unavailable' }

const { plainObject, exactKeys } = contractGuards(invalid)

function canonicalJson(
  value: unknown,
  path = 'json',
  depth = 0,
  seen = new WeakSet<object>(),
): string {
  if (depth > MAX_CONTRACT_DEPTH) invalid(path, `payload exceeds depth ${MAX_CONTRACT_DEPTH}`)
  if (value === null) return 'null'
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) invalid(path, 'non-finite number')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return canonicalArrayJson(value, path, depth, seen)
  if (typeof value === 'object') return canonicalObjectJson(value, path, depth, seen)
  return invalid(path, 'unsupported JSON value')
}

/** `[a,b,c]` with every entry canonical, refusing a cycle or an oversized list. */
function canonicalArrayJson(
  value: unknown[],
  path: string,
  depth: number,
  seen: WeakSet<object>,
): string {
  if (seen.has(value)) invalid(path, 'cyclic payload is not allowed')
  if (value.length > MAX_CONTRACT_NODES)
    invalid(path, `payload exceeds ${MAX_CONTRACT_NODES} values`)
  seen.add(value)
  const encoded = value.map((entry, index) =>
    canonicalJson(entry, `${path}[${index}]`, depth + 1, seen),
  )
  const result = `[${encoded.join(',')}]`
  seen.delete(value)
  return result
}

/** `{"a":1}` with keys sorted, which is what makes one payload one string. */
function canonicalObjectJson(
  value: object,
  path: string,
  depth: number,
  seen: WeakSet<object>,
): string {
  const object = plainObject(value, path)
  if (seen.has(object)) invalid(path, 'cyclic payload is not allowed')
  seen.add(object)
  const keys = Object.keys(object)
  if (keys.length > MAX_CONTRACT_NODES)
    invalid(path, `payload exceeds ${MAX_CONTRACT_NODES} values`)
  const entries = keys.sort().map((key) => {
    if (POLLUTION_KEYS.has(key)) invalid(`${path}.${key}`, 'prototype-pollution key is not allowed')
    const encoded = canonicalJson(object[key], `${path}.${key}`, depth + 1, seen)
    return `${JSON.stringify(key)}:${encoded}`
  })
  seen.delete(object)
  return `{${entries.join(',')}}`
}

function encodeBytesBase64Url(bytes: Uint8Array, path: string, maxBytes: number): string {
  if (bytes.byteLength > maxBytes) invalid(path, `payload exceeds ${maxBytes} bytes`)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  const encoded = btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '')
  if (encoded.length === 0) invalid(path, 'empty payload')
  return encoded
}

function encodeBase64Url(value: string, path: string, maxBytes: number): string {
  return encodeBytesBase64Url(new TextEncoder().encode(value), path, maxBytes)
}

/**
 * A payload in the one spelling the service writes, base64url without padding (RFC 4648 §5),
 * from any spelling of the same sextets a person or another encoder gives: with the `=`
 * padding most encoders add, and in standard base64 (§4), whose `+` and `/` name what `-` and
 * `_` do, so no value means two things whichever alphabet it is in. A query reads a bare `+` as
 * a space, which is in neither alphabet, so a space is the `+` it was. Padding is read only
 * where it completes the last quartet; any other `=` is left for the refusal below.
 */
function oneSpelling(value: string): string {
  const spelled = value.replaceAll(' ', '+').replaceAll('+', '-').replaceAll('/', '_')
  const bare = spelled.replace(/={1,2}$/u, '')
  return bare === spelled || spelled.length % 4 === 0 ? bare : spelled
}

function decodeBase64Url(written: string, path: string, maxBytes: number): string {
  const value = oneSpelling(written)
  if (
    value.length === 0 ||
    value.length > Math.ceil((maxBytes * 4) / 3) + 8 ||
    !BASE64URL.test(value) ||
    value.length % 4 === 1
  )
    invalid(path, 'invalid bounded base64url payload')
  const padding = value.length % 4 === 0 ? '' : '='.repeat(4 - (value.length % 4))
  let binary: string
  try {
    binary = atob(value.replaceAll('-', '+').replaceAll('_', '/') + padding)
  } catch {
    invalid(path, 'invalid base64url encoding')
  }
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
  if (bytes.byteLength > maxBytes) invalid(path, `payload exceeds ${maxBytes} bytes`)
  // RFC 4648 allows multiple textual aliases for the same bytes when the
  // final sextet carries non-zero unused bits. Re-encoding the decoded bytes
  // rejects those aliases, whichever spelling they came in.
  if (encodeBytesBase64Url(bytes, path, maxBytes) !== value)
    invalid(path, 'base64url payload is not canonical')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return invalid(path, 'payload is not valid UTF-8')
  }
}

function decodeCanonicalJson<T>(encoded: string, path: string, maxBytes: number): T {
  const text = decodeBase64Url(encoded, path, maxBytes)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    invalid(path, 'payload is not JSON')
  }
  const canonical = canonicalJson(parsed, path)
  if (new TextEncoder().encode(canonical).byteLength > maxBytes)
    invalid(path, `payload exceeds ${maxBytes} bytes`)
  if (canonical !== text) invalid(path, 'JSON must be canonical (sorted keys/no whitespace)')
  return parsed as T
}

export function validateManifestRouteState(
  manifest: ModuleManifest,
  value: unknown,
  path = 'state',
): ModuleRouteState {
  const object = plainObject(value, path)
  const allowed = new Set(manifest.state_schema.allowed_keys)
  for (const key of Object.keys(object)) {
    if (!allowed.has(key)) invalid(`${path}.${key}`, 'unknown module-local state key')
  }
  validateUnknownModuleState(manifest.module_id, object, path)
  if (new TextEncoder().encode(JSON.stringify(object)).byteLength > manifest.state_schema.max_bytes)
    invalid(path, 'state exceeds module schema bound')
  return { ...object } as ModuleRouteState
}

/**
 * Decide whether one already-validated route is owned by one authoritative
 * module manifest. Entity and secondary-context support belong to the module,
 * not to the generic URL grammar.
 */
export function resolveManifestRouteAuthority(
  manifest: ModuleManifest,
  route: PlatformRoute,
): ManifestRouteAuthority {
  const scopeKind = route.scope.kind
  if (!manifest.operating_levels.includes(scopeKind))
    return { status: 'unavailable', reason: 'unsupported-scope' }
  if (route.entity === undefined) return { status: 'ready' }
  if (!manifest.supported_entity_kinds.includes(route.entity.kind))
    return { status: 'unavailable', reason: 'incompatible-entity' }
  const context = manifest.secondary_context[scopeKind]
  return context.behavior === 'all' && context.kinds.includes(route.entity.kind)
    ? { status: 'ready' }
    : { status: 'unavailable', reason: 'incompatible-entity' }
}

function validateUnknownModuleState(
  moduleId: ModuleId,
  value: unknown,
  path: string,
): ModuleRouteState {
  const object = plainObject(value, path)
  for (const [key, entry] of Object.entries(object)) {
    if (POLLUTION_KEYS.has(key)) invalid(`${path}.${key}`, 'prototype-pollution key is not allowed')
    if (typeof entry === 'string') {
      // The timeline carries an entire list of card references in one JSON string.
      // Its bounds are the route payload and the module's byte budget for the whole view.
      const timeline = moduleId === 'analytics' && key === 'timeline'
      if (!timeline && entry.length > 240) invalid(`${path}.${key}`, 'string value is too long')
    } else if (typeof entry === 'number') {
      if (!Number.isSafeInteger(entry)) invalid(`${path}.${key}`, 'expected finite safe integer')
    } else if (typeof entry !== 'boolean') {
      invalid(`${path}.${key}`, 'unknown module state must contain primitive values')
    }
  }
  return { ...object } as ModuleRouteState
}

function validateModuleId(value: unknown, path: string): ModuleId {
  if (typeof value !== 'string' || !MODULE_ID.test(value)) invalid(path, 'invalid module id')
  return value as ModuleId
}

function inputUrl(input: string | URL): URL {
  try {
    // A base for parsing a relative URL, never fetched, and `.invalid` is the
    // TLD reserved to resolve nowhere.
    // eslint-disable-next-line sonarjs/no-clear-text-protocols -- see above
    return input instanceof URL ? new URL(input.href) : new URL(input, 'http://platform.invalid')
  } catch {
    return invalid('url', 'invalid URL')
  }
}

/** The module segment of a `/modules/<module_id>/…` path, and the segments after it. */
function moduleSegments(url: URL): { moduleSegment: string; rest: string[] } {
  const rawSegments = url.pathname.split('/')
  if (
    rawSegments[0] !== '' ||
    rawSegments.length < 4 ||
    rawSegments.some((segment) => segment === '..' || segment === '.')
  )
    invalid('url.pathname', 'expected /modules/<module_id>/<scope> route')
  if (rawSegments[1] !== 'modules') invalid('url.pathname', 'route must start with /modules')
  const moduleSegment = decodePathSegment(rawSegments[2], 'url.pathname.module_id')
  if (!MODULE_ID.test(moduleSegment) || encodeURIComponent(moduleSegment) !== rawSegments[2])
    invalid('url.pathname.module_id', 'invalid module id')
  return { moduleSegment, rest: rawSegments.slice(3) }
}

/** The module id and operating scope a path names: see `scopeOfPath`. */
function routePath(url: URL): { moduleSegment: string; scope: OperatingScope } {
  const { moduleSegment, rest } = moduleSegments(url)
  return { moduleSegment, scope: scopeOfPath(rest) }
}

/**
 * The module an address of the former form `/modules/<module_id>/project/<id>` names, or
 * null for any other address. Such an address chose work by a project, which is now chosen
 * by its space. Which space it meant is not guessed, so nothing else of it is read.
 */
function retiredScopeModule(url: URL): string | null {
  try {
    const { moduleSegment, rest } = moduleSegments(url)
    return rest.length === 2 && rest[0] === 'project' ? moduleSegment : null
  } catch {
    return null
  }
}

/**
 * The two query keys a canonical route may carry, still encoded.
 *
 * A repeated key is refused rather than resolved: last-one-wins would make two
 * different URLs mean the same route. Only the two current keys are accepted.
 */
function routeQuery(url: URL): {
  encodedEntity: string | undefined
  encodedState: string | undefined
} {
  const seen = new Set<string>()
  let encodedEntity: string | undefined
  let encodedState: string | undefined
  for (const [key, value] of url.searchParams.entries()) {
    if (seen.has(key)) invalid(`url.search.${key}`, 'duplicate query key')
    seen.add(key)
    if (key !== 'entity' && key !== 'state') invalid(`url.search.${key}`, 'unknown query key')
    if (key === 'entity') encodedEntity = value
    else encodedState = value
  }
  return { encodedEntity, encodedState }
}

export function parsePlatformRoute(input: string | URL): PlatformRoute {
  const url = inputUrl(input)
  if (url.hash) invalid('url.hash', 'fragments are not part of the canonical route')
  if (url.username || url.password) invalid('url', 'credentials are not allowed')
  const { moduleSegment, scope } = routePath(url)
  const resolvedModuleId = validateModuleId(moduleSegment, 'url.pathname.module_id')
  const { encodedEntity, encodedState } = routeQuery(url)
  const entity =
    encodedEntity === undefined
      ? undefined
      : validateEntityRef(
          decodeCanonicalJson(encodedEntity, 'url.search.entity', MAX_ENTITY_BYTES),
          'url.search.entity',
        )
  const decodedState =
    encodedState === undefined
      ? undefined
      : decodeCanonicalJson<unknown>(encodedState, 'url.search.state', MAX_STATE_BYTES)
  const state =
    decodedState === undefined
      ? undefined
      : validateUnknownModuleState(resolvedModuleId, decodedState, 'state')
  return {
    module_id: resolvedModuleId,
    scope,
    ...(entity === undefined ? {} : { entity }),
    ...(state === undefined ? {} : { state }),
  }
}

/**
 * Resolve a canonical route for a shell consumer. Unknown but syntactically
 * valid module IDs are recoverable product state; malformed paths, unknown
 * query keys and invalid payloads still throw PlatformRouteValidationError.
 */
export function resolvePlatformRoute(input: string | URL): PlatformRouteResolution {
  const retired = retiredScopeModule(inputUrl(input))
  if (retired !== null)
    return {
      status: 'unavailable',
      reason: 'retired-scope',
      input_module_id: retired,
      input_scope: { kind: 'global' },
      recovery: { kind: 'choose-space' },
    }
  return parsePlatformRoute(input)
}

export function isPlatformRouteUnavailable(value: unknown): value is PlatformRouteUnavailable {
  if (typeof value !== 'object' || value === null) return false
  const object = value as Record<string, unknown>
  return (
    object.status === 'unavailable' &&
    (object.reason === 'unknown-module' ||
      object.reason === 'unsupported-view' ||
      object.reason === 'unsupported-scope' ||
      object.reason === 'incompatible-entity' ||
      object.reason === 'retired-scope') &&
    typeof object.input_module_id === 'string' &&
    object.input_scope !== undefined
  )
}

/**
 * The text after `/open` when a path is a work item address, else null.
 *
 * The server redirects an address that names a card, so this reads the rest: what
 * follows may be anything at all, and is decoded only to be shown and looked up.
 */
export function workItemLinkText(path: string): string | null {
  const raw = /^\/open(?:\/(.*))?$/su.exec(path)
  if (raw === null) return null
  try {
    return decodeURIComponent(raw[1] ?? '')
  } catch {
    return raw[1] ?? ''
  }
}

function withoutOrder(url: URL, name: string, value: string): string | null {
  if (url.searchParams.getAll(name).join(',') !== value) return null
  const rest = new URL(url)
  rest.searchParams.delete(name)
  return `${rest.pathname}${rest.search}`
}

/**
 * What is left of an address that asks for the questions that wait, or null when
 * it does not ask. `?panel=questions` is an order rather than part of a route: the shell
 * puts their section's address in its place, so neither a reload nor Back repeats it, and the
 * canonical grammar above never sees it.
 */
export function withoutQuestionsAsk(url: URL): string | null {
  return withoutOrder(url, 'panel', 'questions')
}

/**
 * What is left of an address that asks for its card's waiting question, or null when it
 * does not ask. `&reveal=question` is an order of the same kind, and what a click on a
 * notification about a question adds to the card's route. A missing id is a legacy order.
 * An invalid or repeated one must never reveal somebody else's question by default.
 */
export function withoutQuestionReveal(url: URL): string | null {
  const ids = url.searchParams.getAll('request_id')
  if (ids.length > 1 || (ids.length === 1 && !UUID_LOWERCASE.test(ids[0]))) return null
  const rest = new URL(url)
  rest.searchParams.delete('request_id')
  return withoutOrder(rest, 'reveal', 'question')
}

/**
 * The short address of one work item on this origin, `<origin>/open/<number>`.
 *
 * The same address an agent hands a person, which the server spells in
 * `work_item_url`: it opens the card wherever it is followed, and a reader of it
 * sees the item's number. `workItemLinkText` reads it back.
 */
export function workItemLinkAddress(origin: string, reference: string): string {
  return `${origin}/open/${encodeURIComponent(reference)}`
}

function validateRoute(value: unknown): PlatformRoute {
  const object = plainObject(value, 'route')
  exactKeys(object, ['module_id', 'scope', 'entity', 'state'], 'route')
  const moduleId = object.module_id
  const resolvedModuleId = validateModuleId(moduleId, 'route.module_id')
  const scope = validateOperatingScope(object.scope)
  const entity =
    object.entity === undefined ? undefined : validateEntityRef(object.entity, 'route.entity')
  const state =
    object.state === undefined
      ? undefined
      : validateUnknownModuleState(resolvedModuleId, object.state, 'route.state')
  return {
    module_id: resolvedModuleId,
    scope,
    ...(entity === undefined ? {} : { entity }),
    ...(state === undefined ? {} : { state }),
  }
}

export function serializePlatformRoute(value: unknown): string {
  const route = validateRoute(value)
  const path = `/modules/${route.module_id}/${scopePath(route.scope)}`
  const query: string[] = []
  if (route.entity !== undefined)
    query.push(
      `entity=${encodeBase64Url(canonicalJson(route.entity, 'route.entity'), 'route.entity', MAX_ENTITY_BYTES)}`,
    )
  if (route.state !== undefined)
    query.push(
      `state=${encodeBase64Url(canonicalJson(route.state, 'route.state'), 'route.state', MAX_STATE_BYTES)}`,
    )
  return query.length === 0 ? path : `${path}?${query.join('&')}`
}

export function roundTripPlatformRoute(value: unknown): PlatformRoute {
  return parsePlatformRoute(serializePlatformRoute(value))
}

/**
 * Where a route really leads: a retired section's to its space's work, and a Settings one that
 * names a project to its space, whose values Settings holds and a project's it does not. Any
 * other route is returned as it is, the same object.
 */
export function settledRoute(route: PlatformRoute): PlatformRoute {
  const { module_id, scope } = route
  if (['improvements', 'memory', 'sessions', 'skills'].includes(module_id))
    return { module_id: 'planning', scope }
  if (module_id !== 'settings' || scope.kind !== 'space' || !scope.project_ref) return route
  return { ...route, scope: { kind: 'space', space_ref: scope.space_ref } }
}
