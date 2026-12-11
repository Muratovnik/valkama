/** The General setting the local doctor actually names as a remedy for these warnings. */
export const QUOTA_POLL_FIELD = 'quota-poll'

const QUOTA_POLL_FINDINGS = new Set(['quota-poll-no-login', 'quota-poll-failing'])

export const hasDoctorField = (code: string) => QUOTA_POLL_FINDINGS.has(code)
