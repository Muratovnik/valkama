/**
 * The command each finding is put right by, by its presentation code.
 *
 * The finding's own words say when to run it and what it does, and leave the command to the
 * line under them, so a command is never picked out of a sentence. `ID` in one stands for what
 * the report does not know, and the words say what to put there.
 */
import type { DoctorCheck } from '@/shared/api/doctorApi.ts'

type Parameters = DoctorCheck['presentation']['parameters']

const LAUNCHER = 'valkama launcher install'
const HOOKS = 'valkama git-hook install'
const REBUILD = 'valkama usage rebuild --session ID'

/** Only the clients the skill command takes, so no other text of a report becomes a command. */
function skill({ client }: Parameters) {
  return client === 'claude' || client === 'codex' ? `valkama skill install --client ${client}` : ''
}
function forcedSkill(parameters: Parameters) {
  const command = skill(parameters)
  return command && `${command} --force`
}

/** One line that switches each hook the report names back on. */
function enableHooks({ names }: Parameters) {
  const hooks = typeof names === 'string' ? names.split(', ') : []
  return hooks.every((name) => /^[\w.-]+$/u.test(name))
    ? hooks.map((name) => `git config --global --unset hook.${name}.enabled`).join('; ')
    : ''
}

/** The migration the server names; anything else it might send is not offered as a command. */
const migration = ({ command }: Parameters) =>
  typeof command === 'string' && /^valkama migrate [\w.-]+$/u.test(command) ? command : ''

const COMMANDS: Readonly<Record<string, string | ((parameters: Parameters) => string)>> = {
  'autostart-foreign': 'valkama launcher autostart enable --force',
  'autostart-stale': 'valkama launcher autostart enable',
  'commit-hook-disabled': enableHooks,
  'commit-hook-missing': HOOKS,
  'commit-hook-stale': HOOKS,
  'desktop-app-differs': './windows/install-desktop.ps1 -Build',
  'desktop-app-no-release': LAUNCHER,
  'listener-stale': 'python valkama.py launcher install',
  'quota-mod-off': '/plugin install valkama-quota --marketplace Muratovnik/valkama',
  'quota-mod-silent': LAUNCHER,
  'quota-poll-no-login': '/login',
  'quota-poll-not-running': 'valkama serve',
  'quota-poll-refused': '/login',
  'quota-statusline-off': 'valkama statusline',
  'registry-unavailable': 'valkama projects check',
  'skill-drifted': forcedSkill,
  'skill-missing': skill,
  'skill-outdated': skill,
  'skill-unmanaged': forcedSkill,
  'skill-unsafe': skill,
  'store-schema-migration': migration,
  'usage-context-uneven': REBUILD,
  'usage-reading-failed': REBUILD,
  'watch-runner-stopped': 'valkama launcher watch-runner enable',
  'web-build-missing': 'npm ci; npm run build',
}

/** The finding's command, or nothing where no command puts it right. */
export function doctorCommand({ presentation: { code, parameters } }: DoctorCheck): string {
  const command = Object.hasOwn(COMMANDS, code) ? COMMANDS[code] : ''
  return typeof command === 'function' ? command(parameters) : command
}
