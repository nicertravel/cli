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

## Generate a development CLI

Use the [local generation commands](#how-it-is-generated) to build the CLI against DEV when needed.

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

After a push deploys the production API, the backend sends the verified OpenAPI digest to [Generate](https://github.com/nicertravel/cli/blob/main/.github/workflows/generate.yml). Generate checks the live contract and updates `main` if it changed. Publish reconciles the stable npm release and the native downloads. Replayed notices reuse the existing release.

Generate development builds locally with the commands above.

The design, the release chain and what is still open:
`docs/ecosystem/11-cli-and-mcp-releases.md` in `nicertravel/backend`.

The CLI identifies API calls as `nicer-cli/<version>` for route usage reports. The local DEV generation procedure above uses the DEV OpenAPI and supports reviewing a new command through its `--help` before making a request.
