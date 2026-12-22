import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function keyFromBase64(key: string): Buffer {
  const decoded = Buffer.from(key, "base64");
  if (decoded.length !== 32) throw new Error("ACTION_ENCRYPTION_KEY must be a base64-encoded 32-byte key");
  return decoded;
}

/** AES-256-GCM envelope for short-lived tenant keys stored with conversations. */
export class SecretBox {
  private readonly key: Buffer;

  constructor(base64Key: string) {
    this.key = keyFromBase64(base64Key);
  }

  seal(plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(".");
  }

  open(sealed: string): string {
    const [ivText, tagText, ciphertextText] = sealed.split(".");
    if (!ivText || !tagText || !ciphertextText) throw new Error("Invalid encrypted secret format");
    const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(ivText, "base64url"));
    decipher.setAuthTag(Buffer.from(tagText, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertextText, "base64url")), decipher.final()]).toString("utf8");
  }
}
