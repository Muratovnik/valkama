/** What Valkama does with no window open, as Settings says it (`settings.background`). */
export const backgroundMessages = {
  en: {
    title: 'With no window open',
    on: 'On',
    off: 'Off',
    saveFailed: 'Not saved: {reason}',
    tray: {
      label: 'Show the Valkama icon by the clock',
      hint: 'Closing the window then leaves Valkama running by the clock. To quit it, use the icon’s menu.',
    },
    mini: {
      label: 'Keep the limits over other windows',
      hint: 'A small window with every account’s quota that never takes the keyboard. Drag it anywhere: Valkama remembers its place on each monitor.',
    },
    collect: {
      label: 'Collect usage and quota all day',
      hint: 'The Valkama server loads when you sign in to Windows, so readings and quota alerts do not wait for a window or an agent session. Switched off, it loads at the first request, as before.',
    },
  },
  ru: {
    title: 'Когда окно закрыто',
    on: 'Включено',
    off: 'Выключено',
    saveFailed: 'Не сохранено: {reason}',
    tray: {
      label: 'Показывать значок Valkama у часов',
      hint: 'После закрытия окна Valkama останется работать у часов. Выйти из неё можно через меню значка.',
    },
    mini: {
      label: 'Держать лимиты поверх окон',
      hint: 'Небольшое окно с квотой всех аккаунтов, которое не забирает клавиатуру. Перетащите его куда удобно: Valkama помнит место на каждом мониторе.',
    },
    collect: {
      label: 'Собирать расход и квоту постоянно',
      hint: 'Сервер Valkama загружается при входе в Windows, поэтому показания и оповещения о квоте не ждут окна или сессии агента. Если выключить, он снова будет загружаться по первому запросу.',
    },
  },
}
