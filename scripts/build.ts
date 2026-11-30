/**
 * Bundles the command line into `dist/index.js`, a Node program whose
 * dependencies are bundled with it, so the package installs with no
 * dependency of its own.
 */
const version =
  (JSON.parse(await Bun.file("package.json").text()) as { version: string })
    .version;
const result = await Bun.build({
  entrypoints: ["src/index.ts"],
  outdir: "dist",
  target: "node",
  format: "esm",
  minify: false,
  define: { "process.env.NICER_CLI_VERSION": JSON.stringify(version) },
});
if (!result.success) {
  for (const log of result.logs) {
    console.error(log);
  }
  process.exit(1);
}
console.log(`dist/index.js  ${(await Bun.file("dist/index.js").size)} bytes`);

export {};
