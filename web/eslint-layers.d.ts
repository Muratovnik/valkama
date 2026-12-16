import type { Linter } from 'eslint'

/** What a dynamic import or a type may name, as `no-restricted-syntax` entries. */
export declare const importSyntax: { message: string; selector: string }[]

/** The settings and rules of the layer checks for the files under `src`, given its absolute path. */
export declare function layerRules(
  src: string,
): Pick<Linter.Config, 'languageOptions' | 'rules' | 'settings'>

/** The block for the product's own `src`, beside this file. */
export declare const productLayers: Linter.Config
