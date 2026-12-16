/**
 * The interface's language as the reader chooses it: Russian or English, kept on the device
 * and named on the document, so what reads the page's language reads the one it is in.
 */
import { useI18n } from 'vue-i18n'

export function useLocaleChoice() {
  const { locale } = useI18n()
  return (requested: string) => {
    const value = requested === 'ru' ? 'ru' : 'en'
    locale.value = value
    document.documentElement.lang = value
    try {
      localStorage.setItem('valkama-locale', value)
    } catch {
      // Storage that refuses the choice keeps it for as long as the page.
    }
  }
}
