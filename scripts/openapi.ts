/**
 * Fetches the OpenAPI document of one environment into `openapi.json`.
 *
 * `dev` is the default, because that is the document the betas are generated
 * from. The document is public, so this carries no credential.
 */
import { crmContract } from "./crm-contract";
import { apiOrigin } from "../src/api-origin";

const origin = apiOrigin(process.argv[2] ?? "dev");

const response = await fetch(`${origin}/openapi.json`, {
  headers: { accept: "application/json", "X-Nicer-CRM-Contract": "resource" },
  redirect: "error",
  signal: AbortSignal.timeout(60_000),
});
if (!response.ok) {
  throw new Error(`${origin} answered ${response.status}`);
}
const text = await response.text();
// Parsed before it is written, so a truncated or HTML answer fails here
// instead of inside the generator.
if (crmContract(JSON.parse(text).paths) !== "resource") {
  throw new Error(`The resource CRM contract is not active at ${origin}. Keep the current release.`);
}
await Bun.write("openapi.json", text);
console.log(`openapi.json  ${text.length} bytes  from ${origin}`);

export {};
