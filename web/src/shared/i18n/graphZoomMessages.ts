/* What the graph's zoom controls say, in both languages: the group, its buttons, the framing
   button's two names: the whole graph, or its start where the whole would not read. */

export const graphZoomMessages = {
  en: {
    zoom: 'Graph zoom',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    zoomReset: 'Fit whole graph',
    zoomStart: 'Go to graph start',
    readNode: 'Go to a node',
  },
  ru: {
    zoom: 'Масштаб графа',
    zoomIn: 'Приблизить',
    zoomOut: 'Отдалить',
    zoomReset: 'Весь граф',
    zoomStart: 'К началу графа',
    readNode: 'Перейти к узлу',
  },
} as const
