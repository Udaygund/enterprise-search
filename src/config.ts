// Loads settings from environment variables (.env) and checks them with zod,
// so a missing or malformed setting fails loudly at startup instead of
// causing a confusing error deep inside the code later.
import { z } from "zod";

const ConfigSchema = z.object({
  OPENAI_API_KEY: z.string().startsWith("sk-").optional(),
  QDRANT_URL: z.string().url().default("http://localhost:6333"),
  DATA_DIR: z.string().default("data"),
});

export type Config = z.infer<typeof ConfigSchema>;

export const config: Config = ConfigSchema.parse(process.env);

/** Use this when a script can't run without a setting, e.g. the OpenAI key. */
export function requireSetting<K extends keyof Config>(key: K): NonNullable<Config[K]> {
  const value = config[key];
  if (value === undefined) {
    throw new Error(`Missing ${key}. Add it to .env and run with --env-file=.env`);
  }
  return value as NonNullable<Config[K]>;
}
