import * as Crypto from "expo-crypto";

export function randomHex(bytes: number): string {
  return Array.from(Crypto.getRandomBytes(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// 6 digits, with no bias toward small numbers.
export function randomCode(): string {
  while (true) {
    const b = Crypto.getRandomBytes(4);
    const n = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
    if (n < 4000000000) return String(n % 1000000).padStart(6, "0");
  }
}

export function sha256(text: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);
}
