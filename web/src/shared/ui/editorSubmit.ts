import type { InjectionKey, Ref } from 'vue'

/** A form that requires a separately focused Send leaves the editor's submit key untouched. */
export const editorSubmitAllowed: InjectionKey<Readonly<Ref<boolean>>> =
  Symbol('editorSubmitAllowed')
