/**
 * Environment parsing for the web app (R85-03).
 *
 * A deployed build parses its environment once. Missing or invalid variables
 * stop the build with one message that names all of them.
 */
import { z } from "zod";

/** Empty strings (e.g. `FOO=` in a .env file) count as "not set". */
const optionalString = () =>
  z.preprocess((v) => (v === "" ? undefined : v), z.string().optional());
const requiredString = () =>
  z.preprocess((v) => (v === "" ? undefined : v), z.string({ error: "is required but not set" }).min(1));
const requiredUrl = (protocols: readonly string[]) =>
  requiredString().pipe(
    z.string().refine((v) => {
      try {
        return protocols.includes(new URL(v).protocol);
      } catch {
        return false;
      }
    }, `must be a URL using ${protocols.join(" or ")}`),
  );

/**
 * Variables a deployed web build cannot work without. Checked at build time on
 * Vercel (VERCEL_ENV set) or when REQUIRE_DEPLOY_ENV=1, so a missing setting
 * fails the deployment instead of shipping a broken site (R85-03).
 */
export const webDeployEnvSchema = z.object({
  NEXT_PUBLIC_GAME_SERVER_URL: requiredUrl(["wss:"]),
  NEXT_PUBLIC_POSTHOG_KEY: optionalString(),
  /** Which sign-in buttons to show. The game server must have these providers set up. */
  NEXT_PUBLIC_SIGN_IN_PROVIDERS: optionalString().refine(
    (v) => v === undefined || v.split(",").every((name) => ["google", "github"].includes(name.trim())),
    "may only have google and github, separated by a comma",
  ),
});
export type WebDeployEnv = z.infer<typeof webDeployEnvSchema>;

export class EnvValidationError extends Error {
  readonly problems: ReadonlyArray<{ variable: string; message: string }>;

  constructor(service: string, problems: ReadonlyArray<{ variable: string; message: string }>) {
    const lines = problems.map((p) => `  - ${p.variable}: ${p.message}`);
    super(
      `[${service}] Invalid environment configuration:\n${lines.join("\n")}\n` +
        `See .env.example for the full list of variables.`,
    );
    this.name = "EnvValidationError";
    this.problems = problems;
  }
}

type EnvSource = Record<string, string | undefined>;

/** Parse `source` against `schema`; throws EnvValidationError listing every problem. */
export function parseEnv<S extends z.ZodType>(
  schema: S,
  service: string,
  source: EnvSource = process.env,
): z.infer<S> {
  const result = schema.safeParse(source);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => ({
    variable: issue.path.map(String).join(".") || "(root)",
    message: issue.message,
  }));
  throw new EnvValidationError(service, problems);
}
