import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

/**
 * SESSION_SECRET and ENCRYPTION_KEY without any setup: when the environment doesn't set them, DemoIQ generates them
 * once and keeps them in DATA_DIR/secrets.json (mode 600). An environment variable always wins over the file.
 *
 * The file must survive redeploys (a volume on DATA_DIR). If it's lost, sign-ins are reset and the stored API keys
 * can no longer be read; the startup key check (server/key-check.ts) catches that instead of failing quietly.
 */

export const SECRETS_FILE = "secrets.json";

const secretsFile = z.object({
  sessionSecret: z.string().min(32),
  encryptionKey: z.string().regex(/^[0-9a-f]{64}$/i),
  createdAt: z.string(),
});
type SecretsFile = z.infer<typeof secretsFile>;

/** Thrown when DATA_DIR can't hold the secrets file. The startup error page explains it. */
export class DataDirError extends Error {
  constructor(
    readonly dir: string,
    readonly reason: string,
  ) {
    super(`Can't use the data directory ${dir}: ${reason}`);
    this.name = "DataDirError";
  }
}

export function defaultDataDir(source: NodeJS.ProcessEnv): string {
  const configured = source.DATA_DIR?.trim();
  if (configured) return path.resolve(configured);
  return source.NODE_ENV === "production" ? "/data" : path.resolve("data");
}

const isSet = (v: string | undefined) => Boolean(v && v.trim());

async function readSecrets(file: string): Promise<SecretsFile | null> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new DataDirError(path.dirname(file), `can't read ${SECRETS_FILE} (${(err as Error).message})`);
  }
  const parsed = secretsFile.safeParse(JSON.parse(raw));
  if (!parsed.success)
    throw new DataDirError(path.dirname(file), `${SECRETS_FILE} is damaged; restore it from a backup`);
  return parsed.data;
}

async function writeSecrets(dir: string, secrets: SecretsFile): Promise<void> {
  const file = path.join(dir, SECRETS_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(tmp, `${JSON.stringify(secrets, null, 2)}\n`, {
      mode: 0o600,
      flag: "wx",
    });
    await rename(tmp, file);
  } catch (err) {
    throw new DataDirError(dir, `can't write ${SECRETS_FILE} (${(err as Error).message})`);
  }
}

/**
 * Returns a copy of the environment with SESSION_SECRET and ENCRYPTION_KEY filled in from DATA_DIR, generating and
 * saving them on the first start. Leaves the environment as it is when both are already set.
 */
export async function withGeneratedSecrets(
  source: NodeJS.ProcessEnv,
  log: (msg: string) => void = console.log,
): Promise<NodeJS.ProcessEnv> {
  if (isSet(source.SESSION_SECRET) && isSet(source.ENCRYPTION_KEY)) return source;
  const dir = defaultDataDir(source);
  const file = path.join(dir, SECRETS_FILE);
  let secrets = await readSecrets(file);
  if (!secrets) {
    secrets = {
      sessionSecret: randomBytes(32).toString("hex"),
      encryptionKey: randomBytes(32).toString("hex"),
      createdAt: new Date().toISOString(),
    };
    await writeSecrets(dir, secrets);
    log(`[startup] generated SESSION_SECRET and ENCRYPTION_KEY in ${file}; keep this volume (and back it up)`);
  }
  return {
    ...source,
    SESSION_SECRET: isSet(source.SESSION_SECRET) ? source.SESSION_SECRET : secrets.sessionSecret,
    ENCRYPTION_KEY: isSet(source.ENCRYPTION_KEY) ? source.ENCRYPTION_KEY : secrets.encryptionKey,
  };
}
