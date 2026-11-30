/**
 * Fetches the OpenAPI document of one environment into `openapi.json`.
 *
 * `dev` is the default, because that is the document the betas are generated
 * from. The document is public, so this carries no credential.
 */
const ORIGIN = {
  dev: "https://api.dev.nicer.travel",
  prod: "https://api.nicer.travel",
} as const;

const environment = (process.argv[2] ?? "dev") as keyof typeof ORIGIN;
const origin = ORIGIN[environment];
if (!origin) {
  throw new Error(`Usage: bun scripts/openapi.ts [dev|prod]`);
}

const response = await fetch(`${origin}/openapi.json`, {
  headers: { accept: "application/json" },
  redirect: "error",
  signal: AbortSignal.timeout(60_000),
});
if (!response.ok) {
  throw new Error(`${origin} answered ${response.status}`);
}
const text = await response.text();
// Parsed before it is written, so a truncated or HTML answer fails here
// instead of inside the generator.
JSON.parse(text);
await Bun.write("openapi.json", text);
console.log(`openapi.json  ${text.length} bytes  from ${origin}`);

export {};
