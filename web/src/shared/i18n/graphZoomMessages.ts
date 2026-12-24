/* What the graph's zoom controls say, in both languages: the group, its buttons, the framing
   button's two names: the whole graph, or its start where the whole would not read. The last
   brings the nearest card to a size its words read at. */

export const graphZoomMessages = {
  en: {
    zoom: 'Graph zoom',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    zoomReset: 'Fit whole graph',
    zoomStart: 'Go to graph start',
    readNode: 'Reading zoom',
  },
  ru: {
    zoom: 'Масштаб графа',
    zoomIn: 'Приблизить',
    zoomOut: 'Отдалить',
    zoomReset: 'Весь граф',
    zoomStart: 'К началу графа',
    readNode: 'Масштаб для чтения',
  },
} as const
