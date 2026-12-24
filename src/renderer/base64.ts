// base64 とバイト列の変換。Chromium の組み込みの変換を使う（1バイトずつ関数で変えると、写真の多い文書を開くときに画面が止まるため）。
// TypeScript の型にはまだないので、ここで補う。

/** base64 の字をバイト列にする。 */
export function fromBase64(data: string): Uint8Array<ArrayBuffer> {
  return (Uint8Array as unknown as { fromBase64(s: string): Uint8Array<ArrayBuffer> }).fromBase64(data);
}

/** バイト列を base64 の字にする。 */
export function toBase64(bytes: Uint8Array): string {
  return (bytes as unknown as { toBase64(): string }).toBase64();
}
