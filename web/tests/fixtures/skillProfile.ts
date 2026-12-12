/** A cache entry, two separate copies under the same name and a project checkout. */
export function profileAnswer(project: string) {
  const skill = {
    name: 'release-notes',
    location: 'skills/release-notes/SKILL.md',
    source: 'user',
    state: 'on',
    rule: 'default',
    plugin: null,
  }
  const twin = {
    ...skill,
    location: '.agents/skills/outline/SKILL.md',
    source: 'project',
    state: 'off',
    rule: 'path',
  }
  return {
    interface_version: 'valkama-analytics-api',
    profile: {
      project,
      clients: [
        {
          client: 'claude',
          status: 'partial',
          entries: [
            {
              ...skill,
              name: 'handbook:write',
              plugin: 'handbook@examples',
              location: 'plugins/cache/examples/handbook/1/skills/write/SKILL.md',
              source: 'plugin',
              state: 'user-invocable-only',
              rule: 'metadata',
            },
          ],
        },
        {
          client: 'codex',
          status: 'ready',
          entries: [
            skill,
            twin,
            {
              ...skill,
              name: 'templates:layout',
              plugin: 'templates@examples',
              location: `plugins/cache/examples/templates/v1/skills/${'wide-'.repeat(20)}layout/SKILL.md`,
              source: 'plugin',
              rule: 'unknown',
              state: 'unknown',
            },
          ],
        },
      ],
    },
  }
}
