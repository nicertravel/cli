# nicer

The Nicer API from a terminal. Every published operation is a command, named by the operation's
own public name, and the commands are generated from the API's OpenAPI document — so a new
operation becomes a command without anyone writing one.

```sh
nicer crm travelers list --limit 25
nicer crm travelers get trv_123 --expand profile
nicer commerce orders payments create ord_42 --method '{"type":"card"}'
```

A command is the operation's own name, one word per segment, so it is as deep as the
operation is: `commerce.orders.payments.create` is
`nicer commerce orders payments create`. `nicer --help` lists the groups, and
`nicer commerce orders --help` what is inside one.

`nicer --help` lists every resource and its commands, and the count grows on its own: the table
is regenerated whenever the API publishes an operation.

## Install the stable CLI

After the stable release is published, install its exact version with `npm install --global @nicertravel/cli@<version>`. The stable CLI targets the production API by default.

## Install the development CLI

With Node.js 22 or newer, install the current DEV beta from npm. Run the same install command to update to a newer beta.

```sh
npm install --global @nicertravel/cli@beta
nicer --version
```

On macOS or Linux, you can also download the current DEV installer. It selects the native binary and verifies its SHA-256 before installing it in `~/.local/bin`. The immutable release includes `SHA256SUMS` and the Windows x64 executable. [Native releases](https://github.com/nicertravel/cli/releases).

```sh
curl -fsS https://cli.dev.nicer.travel/install.sh -o install-nicer.sh
sh install-nicer.sh
~/.local/bin/nicer --version
```

The [DEV channel](https://cli.dev.nicer.travel/beta.json) records the exact version, Git commit and download prefix.

## Authentication

**Signing in is not built.** Nothing outside Nicer can yet obtain a token the API accepts: the
authorization server issues tokens for the hosted MCP servers, and only Nicer's own server can
trade one for something the API takes. Until that gap is closed, the token comes from the
environment:

```sh
export NICER_TOKEN=…        # a token the API accepts
export NICER_COMPANY=acme   # the agency a call acts in, or pass --company
nicer crm travelers list
```

`nicer auth login` exits with a message saying so. Everything that does not need a token works
now: `--help` for any resource or command, every flag with its type and its allowed values, input
validation, and `--dry-run`, which prints the exact request without sending it.

## Flags

Every field of an operation is a flag, spelled in kebab case: `travelerId` is `--traveler-id`. A
command with one path parameter also takes it bare, so `nicer crm travelers get trv_123` works.

| Flag | |
| --- | --- |
| `--input <file.json>` | the whole request body as JSON; `-` reads standard input |
| `--company <name>` | the agency the call acts in (`x-nicer-company`) |
| `--dry-run` | print the request and send nothing |
| `--yes` | run a command that cannot be undone, without being asked |
| `--base-url <url>` | override the API origin selected when the CLI was generated. Stable uses production and beta uses DEV |

A field that is a real object or a list of objects is given as JSON (`--name '{"legal":"…"}'`).
A field that is nullable, or a named scalar, is spelled as its underlying type, so most fields are
plain strings, numbers, dates and enumerations.

Every write sends a fresh `Idempotency-Key`, so a retried call is the same call.

**Deletions ask before they run.** The document declares no confirmation on any operation yet, so
the command line asks on any `DELETE` of its own accord, rather than erasing a record because an
extension is missing. A script passes `--yes`.

## How it is generated

```text
api.<env>/openapi.json
   → scripts/openapi.ts          fetches the document
   → scripts/generate.ts         builds the plugin, runs forge, records generation.json
   → src/generated/commands.ts   the table: one entry per operation, its flags and their values
   → src/index.ts                the runtime, written once, reads the table
```

`generation/plugins/cli.ts` is a [Cloudflare Forge](https://github.com/cloudflare/forge) plugin:
one function from Forge's model of the document to the files it writes. It writes data, not a
program, which is what keeps it small. Forge is pinned exactly, because before 1.0 a minor version
may change what it generates.

```sh
bun install
bun run openapi dev  # fetch the resource contract from DEV
bun run generate dev # rebuild src/generated/
bun run verify       # typecheck and build
```

`src/generated/generation.json` records the release, the Forge version, and the document's content
hash: its SHA-256 with `info.version` removed. That hash is what decides whether there is anything
to release — the API's version changes on every build, so comparing the whole document would
publish a new client for a deploy that changed no operation.

Resource clients pin CRM requests and API discovery to `X-Nicer-CRM-Contract: resource` at the Nicer API origin. The stable publisher checks the live production resource document before it releases. A closed resource route can be retried with the same selection.

## Releases

Every push to `dev` runs Generate against the DEV API and starts Publish. Publish builds the
release once, uploads the native downloads and publishes the same verified tarball to npm with
the `beta` tag. A backend contract change can also trigger regeneration and a new beta. A backend
deployment with the same contract and the same CLI commit reuses the existing release.
A completed production API deployment reconciles the stable CLI on `main`. A new contract publishes the next patch to npm and the native downloads. Replayed notifications reuse the existing release.

The design, the release chain and what is still open:
`docs/ecosystem/11-cli-and-mcp-releases.md` in `nicertravel/backend`.
