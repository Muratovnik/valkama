export const doctorSkillMessages = {
  en: {
    'skill-installed': {
      title: 'Skill for {title}',
      answer: 'Current',
      detail: 'The skill matches the release the launcher pins.',
    },
    'skill-missing': {
      title: 'The Valkama skill for {title} is not installed',
      detail: 'Agents in {title} have the planning tools without the way of working with them.',
      fix: 'Install the skill with the command below.',
    },
    'skill-outdated': {
      title: 'The Valkama skill for {title} is out of date',
      detail: 'Agents in {title} may work by the earlier rules.',
      fix: 'Update the skill with the command below.',
    },
    'skill-unsafe': {
      title: 'The Valkama skill for {title} cannot be updated',
      detail: 'In its place stands a copy Valkama cannot replace safely.',
      fix: 'Move the copy aside without following links, then run the command below.',
    },
    'skill-drifted': {
      title: 'The Valkama skill for {title} was edited',
      detail:
        'Agents in {title} work by the edited rules, and updates of Valkama leave these files alone.',
      fix: 'Restore the skill with the command below. Your edits are lost.',
    },
    'skill-unmanaged': {
      title: '{title} has a skill named valkama from elsewhere',
      detail: 'Agents in {title} read it instead of the Valkama skill.',
      fix: 'Replace it with the command below.',
    },
    'skill-no-client': {
      title: 'Valkama skill',
      answer: 'No client',
      detail: 'Neither Claude Code nor Codex is set up for this user.',
    },
  },
  ru: {
    'skill-installed': {
      title: 'Навык для {title}',
      answer: 'Актуален',
      detail: 'Навык совпадает с релизом, закреплённым лаунчером.',
    },
    'skill-missing': {
      title: 'Навык Valkama для {title} не установлен',
      detail: 'Агенты в {title} видят инструменты планирования, но не знают порядка работы с ними.',
      fix: 'Установите навык командой ниже.',
    },
    'skill-outdated': {
      title: 'Навык Valkama для {title} устарел',
      detail: 'Агенты в {title} могут работать по прежним правилам.',
      fix: 'Обновите навык командой ниже.',
    },
    'skill-unsafe': {
      title: 'Навык Valkama для {title} не обновляется',
      detail: 'На его месте лежит копия, которую Valkama не может безопасно заменить.',
      fix: 'Перенесите копию в другую папку, не переходя по ссылкам, и выполните команду ниже.',
    },
    'skill-drifted': {
      title: 'Навык Valkama для {title} изменён вручную',
      detail:
        'Агенты в {title} работают по изменённым правилам, а обновления Valkama эти файлы не трогают.',
      fix: 'Верните навык командой ниже. Ваши правки будут потеряны.',
    },
    'skill-unmanaged': {
      title: 'В {title} стоит чужой навык valkama',
      detail: 'Агенты в {title} читают его вместо навыка Valkama.',
      fix: 'Замените его командой ниже.',
    },
    'skill-no-client': {
      title: 'Навык Valkama',
      answer: 'Нет клиентов',
      detail: 'Ни Claude Code, ни Codex не настроены для этого пользователя.',
    },
  },
} as const
