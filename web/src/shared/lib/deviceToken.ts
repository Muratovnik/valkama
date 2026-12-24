/**
 * A name this device keeps a hint about, a row's place or an answer already read, without keeping
 * the name: no title, folder or session id is written. It tells rows apart and opens nothing.
 */
export function deviceToken(value: string): string {
  let hash = 0xcb_f2_9c_e4_84_22_23_25n
  for (const byte of new TextEncoder().encode(value))
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x1_00_00_00_01_b3n)
  return hash.toString(36)
}
