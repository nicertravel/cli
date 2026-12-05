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
import { readFile } from "node:fs/promises";

import { apiOrigin, isCrmReleaseUrl } from "./api-origin";
import generation from "./generated/generation.json";
import { table } from "./generated/commands";
import type { Command } from "./generated/commands";

type Flag = Command["flags"][number];

// Older generated manifests predate the release environment and CRM selection.
const { environment, crmContract }: { release: string; environment?: string; crmContract?: string } = generation;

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

/** Everything on standard input, for `--input -`. */
const readStdin = async (): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
};

/** The address a command answers to: `commerce orders payments create`. */
const address = (command: Command): string =>
  [...command.segments, command.verb].join(" ");

const visible = commands.filter((c) => !c.hidden);

/** The groups one level below `prefix`, and the verbs directly under it. */
const under = (
  prefix: readonly string[]
): { groups: string[]; verbs: Command[] } => {
  const groups = new Set<string>();
  const verbs: Command[] = [];
  for (const command of visible) {
    if (
      command.segments.length < prefix.length ||
      prefix.some((word, at) => command.segments[at] !== word)
    ) {
      continue;
    }
    if (command.segments.length === prefix.length) {
      verbs.push(command);
    } else {
      groups.add(command.segments[prefix.length] as string);
    }
  }
  return { groups: [...groups].sort(), verbs };
};

const firstLine = (text: string | undefined): string =>
  (text ?? "").split(/(?<=\.)\s|\n/u)[0]?.trim() ?? "";

const plural = (count: number): string =>
  `${count} command${count === 1 ? "" : "s"}`;

/** How many commands live under `prefix`. */
const countUnder = (prefix: readonly string[]): number =>
  visible.filter(
    (c) =>
      c.segments.length >= prefix.length &&
      prefix.every((word, at) => c.segments[at] === word)
  ).length;

const usage = (): never => {
  const top = under([]);
  const lines = [
    `nicer ${VERSION} \u2014 the Nicer API from your terminal`,
    "",
    "Usage: nicer <group> [group ...] <verb> [id] [flags]",
    "",
    `${plural(visible.length)}. The groups are the operations' own names, so a`,
    "command can be two or more words deep: nicer commerce orders payments create.",
    "",
    "Groups:",
    ...top.groups.map(
      (group) => `  ${group.padEnd(22)} ${plural(countUnder([group]))}`
    ),
    ...(top.verbs.length
      ? ["", "Commands with no group:", ...top.verbs.map((c) => `  ${c.verb}`)]
      : []),
    "",
    "  nicer <group> --help              what is inside a group",
    "  nicer <group> <verb> --help       the flags of one command",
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

const groupHelp = (prefix: readonly string[]): never => {
  const { groups, verbs } = under(prefix);
  const lines = [
    `nicer ${prefix.join(" ")} \u2014 ${plural(countUnder(prefix))}`,
    ...(groups.length
      ? [
          "",
          "Groups:",
          ...groups.map(
            (group) =>
              `  ${group.padEnd(20)} ${plural(countUnder([...prefix, group]))}`
          ),
        ]
      : []),
    ...(verbs.length
      ? [
          "",
          "Commands:",
          ...verbs.map(
            (c) =>
              `  ${c.verb.padEnd(20)} ${firstLine(c.summary || c.description)}`
          ),
        ]
      : []),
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
    `nicer ${address(command)}`,
    "",
    `${command.httpMethod} ${command.path}`,
    ...(command.summary ? ["", command.summary] : []),
    ...(command.description ? ["", command.description] : []),
    ...(command.availability
      ? ["", `Availability: ${command.availability}`]
      : []),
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
  let baseUrl = process.env.NICER_BASE_URL ?? apiOrigin(environment ?? "dev");
  let input: unknown;
  // A bare first argument is the one path parameter, so `nicer travelers get
  // trv_1` works like `--traveler-id trv_1`.
  const positional = command.flags.find((f) => f.in === "path");
  for (let at = 0; at < argv.length; at += 1) {
    const argument = argv[at] as string;
    if (!argument.startsWith("-")) {
      if (!positional) {
        return die(`${address(command)} takes no bare argument`, 2);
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
        // Node's own APIs: this is bundled for Node, where `Bun` does not
        // exist. Reading a file with Bun.file here threw at the first
        // `--input`.
        const text =
          path === "-"
            ? await readStdin()
            : await readFile(path, "utf8");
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
        `${address(command)} has no flag ${argument}. Try --help`,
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
      return die(`${address(command)} needs ${flag.flag}`, 2);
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
  const headers: Record<string, string> = {
    accept: "application/json",
    "user-agent": `nicer-cli/${VERSION}`,
  };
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
  if (crmContract === "resource" && isCrmReleaseUrl(new URL(url))) {
    headers["x-nicer-crm-contract"] = "resource";
  }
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
  // A group is as deep as the operation's own name, so the words of the
  // command are counted off until one matches: `commerce orders payments
  // create` is four words, `balances list` is two. The longest match wins, so
  // a group whose name is the prefix of a deeper one cannot shadow it.
  const words: string[] = [];
  for (const argument of argv) {
    if (argument.startsWith("-")) {
      break;
    }
    words.push(argument);
  }
  let command: Command | undefined;
  let taken = 0;
  for (let depth = words.length; depth >= 1; depth -= 1) {
    const segments = words.slice(0, depth - 1);
    const verb = words[depth - 1];
    const found = commands.find(
      (c) =>
        c.verb === verb &&
        c.segments.length === segments.length &&
        segments.every((word, at) => c.segments[at] === word)
    );
    if (found) {
      command = found;
      taken = depth;
      break;
    }
  }
  if (!command) {
    // No command, so either the words name a group, or nothing.
    for (let depth = words.length; depth >= 1; depth -= 1) {
      const prefix = words.slice(0, depth);
      if (countUnder(prefix)) {
        groupHelp(prefix);
      }
    }
    die(`no command ${words.join(" ")}. Run nicer --help`, 2);
  }
  const rest = argv.slice(taken);
  if (rest[0] === "--help" || rest[0] === "-h") {
    commandHelp(command);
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
