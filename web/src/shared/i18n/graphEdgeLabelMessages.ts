/* What a label at the graph's edge says, in both languages: the way to a task linked to the
   one in hand whose line runs out of sight, and «+N» for several that stand together. */

export const graphEdgeLabelMessages = {
  en: {
    edgeLabel: {
      go: 'Go to {reference}',
      folded: 'folded in its frame',
      more: '+{count}',
      merged: '+{count} out of sight: {references}',
      entry: '{reference} · {title}',
      entryFolded: '{reference} · {title}, folded in its frame',
    },
  },
  ru: {
    edgeLabel: {
      go: 'Перейти к {reference}',
      folded: 'в свёрнутой рамке',
      more: '+{count}',
      merged: '+{count} за краем: {references}',
      entry: '{reference} · {title}',
      entryFolded: '{reference} · {title}, в свёрнутой рамке',
    },
  },
} as const
