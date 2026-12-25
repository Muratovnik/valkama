import { useKeptOpen } from '@/shared/lib/useKeptOpen.ts'

/** The two sections stand open; the spaces after the first few stand behind «More». */
const AT_FIRST = { allSpaces: false, chats: true, spaces: true }

export type NavFold = keyof typeof AT_FIRST

/** What the reader folded and unfolded in the left panel. */
export const useNavOpen = () => useKeptOpen<NavFold>('valkama-nav-open', AT_FIRST)
