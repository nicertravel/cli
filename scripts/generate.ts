/**
 * Generates `src/generated/` from `openapi.json`.
 *
 * Builds the plugin to a WebAssembly component, runs Forge with it, and
 * records what the output was generated from in `generation.json`: the
 * release, the document's content hash and the Forge version. The hash is what
 * a later run compares to decide whether there is anything to release.
 */
import { crmContract } from "./crm-contract";
import { apiOrigin } from "../src/api-origin";
import { contentHash } from "./openapi-hash";

const run = async (command: string[]): Promise<void> => {
  const result = Bun.spawnSync(command, { stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) {
    throw new Error(`${command.join(" ")} exited ${result.exitCode}`);
  }
};

const document = await Bun.file("openapi.json").text();
const environment = process.argv[2] ?? "dev";
const origin = apiOrigin(environment);
const { info, paths, servers } = JSON.parse(document) as {
  info: { version: string };
  servers: { url: string }[];
  paths: Record<string, Record<string, unknown>>;
};
if (!servers.some((server) => server.url === origin)) {
  throw new Error(`The OpenAPI document does not advertise ${origin}.`);
}

await run(["bunx", "forge-plugin", "build", "generation/plugins/cli.ts", "-o", "plugin.wasm"]);
await run([
  "bunx",
  "forge",
  "generate",
  "openapi.json",
  "--target",
  "wasm://plugin.wasm",
  "--out",
  "src/generated",
]);

const forgeVersion = (
  JSON.parse(
    await Bun.file("node_modules/@cloudflare/forge/package.json").text()
  ) as { version: string }
).version;

await Bun.write(
  "src/generated/generation.json",
  `${JSON.stringify(
    {
      release: info.version,
      environment,
      crmContract: crmContract(paths),
      openapiContentSha256: contentHash(document),
      forge: forgeVersion,
    },
    undefined,
    2
  )}\n`
);
console.log(`generated from release ${info.version} with forge ${forgeVersion}`);
