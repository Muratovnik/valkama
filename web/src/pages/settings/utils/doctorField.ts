/** The settings the local doctor names as a remedy: where each stands and the press that opens it. */
export const DOCTOR_FIELDS = {
  'quota-poll': { section: 'accounts', press: 'openQuota' },
  'price-update': { section: 'prices', press: 'openPrices' },
} as const
export type DoctorField = keyof typeof DOCTOR_FIELDS

const REMEDIES = new Map<string, DoctorField>([
  ['quota-poll-no-login', 'quota-poll'],
  ['quota-poll-failing', 'quota-poll'],
  ['quota-poll-off', 'quota-poll'],
  ['usage-prices-missing', 'price-update'],
])

/** The setting a finding of this code is mended in, if there is one. */
export const doctorField = (code: string) => REMEDIES.get(code)

/** Whether an address names a field this build has. */
export const isDoctorField = (value: unknown): value is DoctorField =>
  typeof value === 'string' && Object.hasOwn(DOCTOR_FIELDS, value)
