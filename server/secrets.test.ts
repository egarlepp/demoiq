import { mkdtemp, readFile, stat, writeFile, chmod, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DataDirError, SECRETS_FILE, withGeneratedSecrets } from "./secrets";

const dirs: string[] = [];
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "demoiq-secrets-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
const quiet = () => undefined;

describe("withGeneratedSecrets", () => {
  it("generates both secrets on the first start and reuses them afterwards", async () => {
    const dir = path.join(await tempDir(), "data");
    const first = await withGeneratedSecrets({ DATA_DIR: dir }, quiet);
    expect(first.SESSION_SECRET).toMatch(/^[0-9a-f]{64}$/);
    expect(first.ENCRYPTION_KEY).toMatch(/^[0-9a-f]{64}$/);
    expect(first.SESSION_SECRET).not.toBe(first.ENCRYPTION_KEY);
    expect((await stat(path.join(dir, SECRETS_FILE))).mode & 0o777).toBe(0o600);

    const second = await withGeneratedSecrets({ DATA_DIR: dir }, quiet);
    expect(second.SESSION_SECRET).toBe(first.SESSION_SECRET);
    expect(second.ENCRYPTION_KEY).toBe(first.ENCRYPTION_KEY);
  });

  it("lets an environment variable win over the file", async () => {
    const dir = await tempDir();
    const saved = await withGeneratedSecrets({ DATA_DIR: dir }, quiet);
    const env = await withGeneratedSecrets({ DATA_DIR: dir, ENCRYPTION_KEY: "ab".repeat(32) }, quiet);
    expect(env.ENCRYPTION_KEY).toBe("ab".repeat(32));
    expect(env.SESSION_SECRET).toBe(saved.SESSION_SECRET);
  });

  it("touches nothing when both are set", async () => {
    const source = {
      DATA_DIR: "/nonexistent/never-created",
      SESSION_SECRET: "s".repeat(40),
      ENCRYPTION_KEY: "cd".repeat(32),
    };
    expect(await withGeneratedSecrets(source, quiet)).toBe(source);
  });

  it("explains a damaged file or a folder it can't write", async () => {
    const dir = await tempDir();
    await writeFile(path.join(dir, SECRETS_FILE), JSON.stringify({ sessionSecret: "short" }));
    await expect(withGeneratedSecrets({ DATA_DIR: dir }, quiet)).rejects.toThrow(/damaged/);

    if (process.getuid?.() !== 0) {
      const locked = await tempDir();
      await chmod(locked, 0o500);
      await expect(withGeneratedSecrets({ DATA_DIR: locked }, quiet)).rejects.toBeInstanceOf(DataDirError);
    }
    expect(JSON.parse(await readFile(path.join(dir, SECRETS_FILE), "utf8"))).toEqual({ sessionSecret: "short" });
  });
});
