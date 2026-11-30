#!/usr/bin/env node
/**
 * The `nicer` command line.
 *
 * Written once, by hand. Everything it knows about the API comes from
 * `src/generated/commands.ts`, which Forge writes from the published OpenAPI
 * document, so a new operation becomes a command without a line changing here.
 *
 * A command is `nicer <resource> <verb> [flags]`, the operation's public name:
 *
 *   nicer travelers list --limit 25
 *   nicer travelers create --legal-name "Ada Lovelace"
 *   nicer travelers get trv_123 --expand profile,trips
 *
 * Signing in is not built yet: nothing outside Nicer can obtain a token the
 * API accepts (`docs/ecosystem/04-clients.md` in the backend lists the three
 * gaps). Until that exists, the token comes from the environment, which is
 * what a server, a script or a developer with a token already has.
 */
import { table } from "./generated/commands";
import type { Command } from "./generated/commands";

type Flag = Command["flags"][number];

const VERSION = process.env.NICER_CLI_VERSION ?? "0.0.0";

/** Flags the runtime owns, which no operation may be given. */
const RESERVED = new Set([
  "--help",
  "-h",
  "--version",
  "--dry-run",
  "--yes",
  "--input",
  "--company",
  "--base-url",
  "--json",
]);

const commands = table.commands as readonly Command[];

// Annotated on the declaration, not only on the arrow, so TypeScript narrows
// the control flow after a call: everything below a `die` is unreachable.
const die: (message: string, code?: number) => never = (message, code = 1) => {
  process.stderr.write(`nicer: ${message}\n`);
  process.exit(code);
};

const resources = (): string[] => [
  ...new Set(commands.filter((c) => !c.hidden).map((c) => c.resource)),
].sort();

const verbsOf = (resource: string): Command[] =>
  commands.filter((c) => c.resource === resource && !c.hidden);

const firstLine = (text: string | undefined): string =>
  (text ?? "").split(/(?<=\.)\s|\n/u)[0]?.trim() ?? "";

const usage = (): never => {
  const lines = [
    `nicer ${VERSION} — the Nicer API from your terminal`,
    "",
    "Usage: nicer <resource> <verb> [id] [flags]",
    "",
    `Resources (${resources().length}), ${commands.length} commands in all:`,
    ...resources().map((resource) => {
      const verbs = verbsOf(resource)
        .map((c) => c.verb)
        .join(", ");
      return `  ${resource.padEnd(22)} ${verbs}`;
    }),
    "",
    "  nicer <resource> --help          the verbs of one resource",
    "  nicer <resource> <verb> --help   its flags",
    "",
    "Flags of every command:",
    "  --input <file.json>  the whole request body as JSON ('-' for stdin)",
    "  --company <name>     the agency the call acts in (x-nicer-company)",
    "  --dry-run            print the request without sending it",
    "  --yes                skip the confirmation of a destructive command",
    "  --base-url <url>     another API origin (default the generated one)",
    "",
    "Authentication: NICER_TOKEN must hold a token the API accepts.",
    "`nicer auth login` is not built yet: see the README.",
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
  process.exit(0);
};

const resourceHelp = (resource: string): never => {
  const verbs = verbsOf(resource);
  const lines = [
    `nicer ${resource} — ${verbs.length} command${verbs.length === 1 ? "" : "s"}`,
    "",
    ...verbs.map(
      (c) => `  ${c.verb.padEnd(18)} ${firstLine(c.summary || c.description)}`
    ),
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
  process.exit(0);
};

const commandHelp = (command: Command): never => {
  const required = command.flags.filter((f) => f.required);
  const optional = command.flags.filter((f) => !f.required);
  const describe = (flag: Flag): string => {
    const parts: string[] = [flag.type];
    if (flag.values) {
      parts.push(`one of ${flag.values.join(", ")}`);
    }
    if (flag.many) {
      parts.push("repeatable");
    }
    if (flag.default !== undefined) {
      parts.push(`default ${JSON.stringify(flag.default)}`);
    }
    if (flag.in === "path") {
      parts.push("in the path");
    }
    return `  ${flag.flag.padEnd(26)} ${parts.join(", ")}`;
  };
  const lines = [
    `nicer ${command.resource} ${command.verb}`,
    "",
    `${command.httpMethod} ${command.path}`,
    ...(command.summary ? ["", command.summary] : []),
    ...(command.description ? ["", command.description] : []),
    ...(command.availability ? ["", `Availability: ${command.availability}`] : []),
    ...(command.deprecated ? ["", "Deprecated."] : []),
    ...(required.length ? ["", "Required:", ...required.map(describe)] : []),
    ...(optional.length ? ["", "Optional:", ...optional.map(describe)] : []),
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
  process.exit(0);
};

/** Turns one argument into the value its flag expects. */
const coerce = (flag: Flag, raw: string): unknown => {
  switch (flag.type) {
    case "boolean":
      if (raw === "true" || raw === "false") {
        return raw === "true";
      }
      return die(`${flag.flag} takes true or false, not ${raw}`, 2);
    case "number":
    case "integer": {
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        return die(`${flag.flag} takes a number, not ${raw}`, 2);
      }
      if (flag.type === "integer" && !Number.isInteger(value)) {
        return die(`${flag.flag} takes a whole number, not ${raw}`, 2);
      }
      return value;
    }
    case "json":
      try {
        return JSON.parse(raw);
      } catch {
        return die(`${flag.flag} takes JSON, and ${raw} is not`, 2);
      }
    default:
      return raw;
  }
};

type Parsed = {
  readonly values: Map<string, unknown>;
  readonly dryRun: boolean;
  readonly yes: boolean;
  readonly company: string | undefined;
  readonly baseUrl: string;
  readonly input: unknown;
};

const parse = async (command: Command, argv: string[]): Promise<Parsed> => {
  const byFlag = new Map(command.flags.map((f) => [f.flag, f]));
  const values = new Map<string, unknown>();
  let dryRun = false;
  let yes = false;
  let company = process.env.NICER_COMPANY;
  let baseUrl = process.env.NICER_BASE_URL ?? table.baseUrl;
  let input: unknown;
  // A bare first argument is the one path parameter, so `nicer travelers get
  // trv_1` works like `--traveler-id trv_1`.
  const positional = command.flags.find((f) => f.in === "path");
  for (let at = 0; at < argv.length; at += 1) {
    const argument = argv[at] as string;
    if (!argument.startsWith("-")) {
      if (!positional) {
        return die(`${command.resource} ${command.verb} takes no bare argument`, 2);
      }
      values.set(positional.wireName, argument);
      continue;
    }
    const next = (): string => {
      const value = argv[at + 1];
      if (value === undefined) {
        return die(`${argument} needs a value`, 2);
      }
      at += 1;
      return value;
    };
    switch (argument) {
      case "--help":
      case "-h":
        commandHelp(command);
        break;
      case "--dry-run":
        dryRun = true;
        continue;
      case "--yes":
        yes = true;
        continue;
      case "--company":
        company = next();
        continue;
      case "--base-url":
        baseUrl = next();
        continue;
      case "--input": {
        const path = next();
        const text =
          path === "-"
            ? await new Response(process.stdin as unknown as ReadableStream).text()
            : await Bun.file(path).text();
        try {
          input = JSON.parse(text);
        } catch {
          return die(`${path} is not JSON`, 2);
        }
        continue;
      }
      default:
        break;
    }
    const flag = byFlag.get(argument);
    if (!flag) {
      return die(
        `${command.resource} ${command.verb} has no flag ${argument}. Try --help`,
        2
      );
    }
    // A boolean flag may be given alone: `--active` means true.
    const raw =
      flag.type === "boolean" &&
      (argv[at + 1] === undefined || (argv[at + 1] as string).startsWith("-"))
        ? "true"
        : next();
    const value = coerce(flag, raw);
    if (flag.values && !flag.values.includes(value as string)) {
      return die(
        `${flag.flag} takes one of ${flag.values.join(", ")}, not ${raw}`,
        2
      );
    }
    if (flag.many) {
      const list = (values.get(flag.wireName) as unknown[]) ?? [];
      list.push(value);
      values.set(flag.wireName, list);
    } else {
      values.set(flag.wireName, value);
    }
  }
  for (const flag of command.flags) {
    if (flag.required && !values.has(flag.wireName) && input === undefined) {
      return die(`${command.resource} ${command.verb} needs ${flag.flag}`, 2);
    }
  }
  return { values, dryRun, yes, company, baseUrl, input };
};

/** The request a command and its arguments describe. */
const request = (
  command: Command,
  parsed: Parsed
): { url: string; init: RequestInit; body: unknown } => {
  let path = command.path;
  const query = new URLSearchParams();
  const body: Record<string, unknown> = {};
  for (const flag of command.flags) {
    const value = parsed.values.get(flag.wireName);
    if (value === undefined) {
      continue;
    }
    switch (flag.in) {
      case "path":
        // The template spells a parameter in snake case; the field keeps its
        // wire name, so both are replaced.
        path = path
          .replace(`{${flag.wireName}}`, encodeURIComponent(String(value)))
          .replace(
            `{${flag.wireName.replace(/[A-Z]/gu, (c) => `_${c.toLowerCase()}`)}}`,
            encodeURIComponent(String(value))
          );
        continue;
      case "query":
        for (const one of Array.isArray(value) ? value : [value]) {
          query.append(flag.wireName, String(one));
        }
        continue;
      case "header":
        continue;
      default:
        body[flag.wireName] = value;
    }
  }
  const sent =
    parsed.input !== undefined
      ? parsed.input
      : Object.keys(body).length
        ? body
        : undefined;
  const headers: Record<string, string> = { accept: "application/json" };
  const token = process.env.NICER_TOKEN;
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  if (parsed.company) {
    headers["x-nicer-company"] = parsed.company;
  }
  if (sent !== undefined) {
    headers["content-type"] = "application/json";
  }
  if (command.httpMethod !== "GET" && command.httpMethod !== "DELETE") {
    // Every write of this API takes one, and a retry with the same key is the
    // same call.
    headers["idempotency-key"] = crypto.randomUUID();
  }
  const url = `${parsed.baseUrl.replace(/\/$/u, "")}${path}${
    query.size ? `?${query}` : ""
  }`;
  return {
    url,
    init: {
      method: command.httpMethod,
      headers,
      ...(sent === undefined ? {} : { body: JSON.stringify(sent) }),
      redirect: "error",
    },
    body: sent,
  };
};

const confirm = async (sentence: string): Promise<boolean> => {
  if (!process.stdin.isTTY) {
    die("this command cannot be undone; pass --yes to run it from a script", 2);
  }
  process.stderr.write(`${sentence || "This cannot be undone."} Type yes: `);
  const answer = await new Promise<string>((resolve) => {
    process.stdin.once("data", (data: Buffer) => resolve(data.toString().trim()));
  });
  return answer === "yes";
};

const main = async (): Promise<void> => {
  const argv = process.argv.slice(2);
  if (!argv.length || argv[0] === "--help" || argv[0] === "-h") {
    usage();
  }
  if (argv[0] === "--version") {
    process.stdout.write(`nicer ${VERSION} (Nicer API ${table.release})\n`);
    return;
  }
  if (argv[0] === "auth") {
    die(
      "signing in is not built yet. Set NICER_TOKEN to a token the API accepts; see the README",
      3
    );
  }
  const [resource, verb, ...rest] = argv;
  if (!resources().includes(resource as string) && !commands.some((c) => c.resource === resource)) {
    die(`no resource ${resource}. Run nicer --help`, 2);
  }
  if (!verb || verb === "--help" || verb === "-h") {
    resourceHelp(resource as string);
  }
  const command = commands.find(
    (c) => c.resource === resource && c.verb === verb
  );
  if (!command) {
    die(
      `${resource} has no command ${verb}. Run nicer ${resource} --help`,
      2
    );
  }
  const parsed = await parse(command, rest);
  const { url, init, body } = request(command, parsed);
  if (parsed.dryRun) {
    process.stdout.write(
      `${JSON.stringify(
        {
          method: command.httpMethod,
          url,
          headers: Object.fromEntries(
            Object.entries(init.headers as Record<string, string>).map(
              ([key, value]) => [
                key,
                key === "authorization" ? "Bearer <NICER_TOKEN>" : value,
              ]
            )
          ),
          body,
        },
        undefined,
        2
      )}\n`
    );
    return;
  }
  // The document declares no `x-forge-require-confirmation` on any operation
  // yet, so nothing would be confirmed, DELETE included. Until the contracts
  // declare it, a DELETE asks anyway: a command line that erases a record
  // without a word, because an extension is missing, is the wrong default.
  const confirmation =
    command.confirmation ?? (command.httpMethod === "DELETE" ? "" : undefined);
  if (confirmation !== undefined && !parsed.yes) {
    if (!(await confirm(confirmation))) {
      die("not confirmed", 3);
    }
  }
  if (!process.env.NICER_TOKEN) {
    die(
      "NICER_TOKEN is not set, and the API accepts no unauthenticated call. Use --dry-run to see the request",
      3
    );
  }
  const response = await fetch(url, init);
  const text = await response.text();
  if (!response.ok) {
    process.stderr.write(`nicer: ${response.status} ${response.statusText}\n`);
    process.stderr.write(`${text}\n`);
    process.exit(4);
  }
  process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
};

await main();
