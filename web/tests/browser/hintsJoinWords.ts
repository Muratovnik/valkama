/**
 * What the harness page for a control's hints together says (`hintsJoinSurface.ts`), apart from
 * the page, so a spec reads it without loading the page's components.
 */
export const JOIN_WORDS = {
  en: {
    before: 'Before',
    spend: 'Spend',
    pace: 'Ran for an hour, half of it waiting for an answer',
    trend: 'Rising for three weeks',
    mark: 'High priority',
    state: 'Waiting for 2 h',
    goal: 'Keep the ground station replay whole across every restart of the night shift',
    title: 'Name every pass the replay skipped instead of dropping it, and keep the counts',
    cut: 'A title the press cuts short, with no detail of its own to add',
  },
  ru: {
    before: 'Раньше',
    spend: 'Расход',
    pace: 'Шла час, половину из него ждала ответа',
    trend: 'Растёт три недели',
    mark: 'Высокий приоритет',
    state: 'Ждёт 2 ч',
    goal: 'Держать повтор наземной станции целым при каждом перезапуске ночной смены',
    title: 'Назвать каждый пропущенный повтором проход вместо того, чтобы терять его',
    cut: 'Заголовок, который кнопка обрезает и к которому нечего добавить',
  },
} as const
