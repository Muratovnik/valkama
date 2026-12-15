/* What the graph's zoom controls say, in both languages: the group, its buttons, the framing
   button's two names (the whole graph, or its start where the whole would not read) and the
   status beside it. */

export const graphZoomMessages = {
  en: {
    zoom: 'Graph zoom',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    zoomReset: 'Fit whole graph',
    zoomStart: 'Go to graph start',
    zoomFloor: 'The whole graph is too large to show with readable cards. Drag to see the rest.',
    zoomOverview: 'Fitting the whole graph shrinks card text. Zoom in to read titles.',
    readNode: 'Go to a node',
  },
  ru: {
    zoom: 'Масштаб графа',
    zoomIn: 'Приблизить',
    zoomOut: 'Отдалить',
    zoomReset: 'Весь граф',
    zoomStart: 'К началу графа',
    zoomFloor:
      'Целиком граф не помещается на экране при читаемых карточках. Перетащите граф, чтобы увидеть остальное.',
    zoomOverview: 'В общем виде текст карточек мельче. Приблизьте, чтобы прочитать названия.',
    readNode: 'Перейти к узлу',
  },
} as const
