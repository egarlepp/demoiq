import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, hashPassword, normalizeEmail, verifyPassword } from "./crypto";

describe("secret encryption", () => {
  const key = randomBytes(32);

  it("round-trips and never stores the plaintext", () => {
    const sealed = encryptSecret("sk-live-abc123", key);
    expect(sealed.startsWith("v1:")).toBe(true);
    expect(sealed).not.toContain("sk-live-abc123");
    expect(decryptSecret(sealed, key)).toBe("sk-live-abc123");
  });

  it("uses a fresh IV each time", () => {
    expect(encryptSecret("same", key)).not.toBe(encryptSecret("same", key));
  });

  it("rejects a tampered ciphertext", () => {
    const [v, iv, tag, ct] = encryptSecret("value", key).split(":");
    const flipped = Buffer.from(ct!, "base64");
    flipped[0] = flipped[0]! ^ 0xff;
    expect(() => decryptSecret([v, iv, tag, flipped.toString("base64")].join(":"), key)).toThrow();
  });

  it("rejects the wrong key and unknown formats", () => {
    expect(() => decryptSecret(encryptSecret("value", key), randomBytes(32))).toThrow();
    expect(() => decryptSecret("v0:a:b:c", key)).toThrow("Unrecognised secret format");
    expect(() => encryptSecret("x", randomBytes(16))).toThrow("32 bytes");
  });
});

describe("password hashing", () => {
  it("verifies the right password only", async () => {
    const hash = await hashPassword("correct-horse-battery");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("correct-horse-battery", hash)).toBe(true);
    expect(await verifyPassword("wrong-password", hash)).toBe(false);
  });

  it("returns false for malformed stored hashes instead of throwing", async () => {
    expect(await verifyPassword("x", "not-a-hash")).toBe(false);
    expect(await verifyPassword("x", "scrypt$abc$8$1$c2FsdA==$aGFzaA==")).toBe(false);
  });
});

it("normalizes emails to the cross-app join key", () => {
  expect(normalizeEmail("  Eric@Example.COM ")).toBe("eric@example.com");
});
