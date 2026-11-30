/**
 * The Forge plugin of the `nicer` command line.
 *
 * It writes one table of commands, as data, and no program: the runtime in
 * `src/index.ts` reads the table and does the work. Keeping the generated
 * output declarative is what keeps this file small, and it is why a change to
 * how the command line behaves is a change to the runtime and never to the
 * generator.
 *
 * One command per published operation, named by its public name:
 * `nicer travelers list` is the operation whose group is `travelers` and whose
 * method is `list`.
 */
import { definePlugin } from "@cloudflare/forge/plugin";
import type {
  Field,
  Forge,
  Method,
  ObjectType,
  Type,
} from "@cloudflare/forge/plugin";

/** How a field's value is spelled on the command line. */
type FlagType =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "date-time"
  | "date"
  | "uuid"
  | "json";

type Flag = {
  /** `--traveler-id`. */
  readonly flag: string;
  /** The name the API receives, such as `travelerId`. */
  readonly wireName: string;
  /** Where it is sent. `body` is a property of the request body. */
  readonly in: "path" | "query" | "header" | "body";
  readonly required: boolean;
  readonly type: FlagType;
  /** Every value the API accepts, for a field that is a list of them. */
  readonly values?: readonly (string | number | boolean)[];
  /** Whether the value repeats: `--tag a --tag b`. */
  readonly many?: true;
  readonly default?: unknown;
  /** A password or a token: never echoed and never logged. */
  readonly sensitive?: true;
  readonly description?: string;
};

type Command = {
  /**
   * The group's segments, from the operation's declared name: `commerce.orders.payments`
   * is `["commerce", "orders", "payments"]`, and the command is
   * `nicer commerce orders payments create`. A group can be two to four deep.
   */
  readonly segments: readonly string[];
  /** The last segment of the operation's name: `list`. */
  readonly verb: string;
  readonly httpMethod: string;
  /** The path template, such as `/crm/travelers/{traveler_id}`. */
  readonly path: string;
  readonly summary?: string;
  readonly description?: string;
  readonly availability?: string;
  readonly deprecated?: true;
  /** Left out of `nicer --help`, still callable. */
  readonly hidden?: true;
  /**
   * A sentence to show before running it, because it changes or deletes
   * something that cannot be undone. An empty string means confirm with no
   * sentence of its own. A script passes `--yes`.
   */
  readonly confirmation?: string;
  readonly flags: readonly Flag[];
  /** Header parameters, sent with `--header` or filled by the runtime. */
  readonly headers: readonly string[];
  /** Whether the operation sends a request body at all. */
  readonly hasBody: boolean;
};

/** The scalar kinds that map to something a shell can spell. */
const scalarFlagType = (scalar: string): FlagType => {
  switch (scalar) {
    case "boolean":
      return "boolean";
    case "number":
      return "number";
    case "date-time":
      return "date-time";
    case "date":
      return "date";
    case "uuid":
      return "uuid";
    case "string":
    case "bytes":
    case "binary":
      return "string";
    default:
      // `unknown` and `null`: the value is given as JSON.
      return "json";
  }
};

/**
 * The object a method's request is, following models and intersections.
 *
 * An intersection is how Forge presents parameters plus a body, so its parts
 * are merged: a later part's field wins, which is the order the document
 * declares them in.
 */
const requestObject = (type: Type | undefined): ObjectType | undefined => {
  if (!type) {
    return undefined;
  }
  switch (type.kind) {
    case "object":
      return type;
    case "model":
      return requestObject(type.model.type);
    case "intersection": {
      const fields: Field[] = [];
      for (const member of type.members) {
        const object = requestObject(member);
        if (!object) {
          continue;
        }
        for (const field of object.fields) {
          const at = fields.findIndex((f) => f.wireName === field.wireName);
          if (at === -1) {
            fields.push(field);
          } else {
            fields[at] = field;
          }
        }
      }
      return fields.length
        ? { kind: "object", fields, extra: undefined }
        : undefined;
    }
    default:
      return undefined;
  }
};

/** What a type is on the command line: `json` for anything not spellable. */
type Spelling = {
  type: FlagType;
  values?: readonly (string | number | boolean)[];
  many?: true;
};

/**
 * How a value is spelled as an argument.
 *
 * It follows models and optional unions, because a field that may be null
 * arrives as a union of null and the real type, and a field of a named scalar
 * arrives as a model. Without following both, most of the API's fields would
 * be spelled as JSON, which is correct and unusable.
 *
 * `depth` stops a model that refers to itself.
 */
const spell = (type: Type, depth = 0): Spelling => {
  if (depth > 4) {
    return { type: "json" };
  }
  switch (type.kind) {
    case "scalar":
      return { type: scalarFlagType(type.scalar) };
    case "enum":
      return {
        type: typeof type.values[0] === "number" ? "number" : "string",
        values: type.values,
      };
    case "model":
      return spell(type.model.type, depth + 1);
    case "union": {
      // `null` is how the document says the field is optional; it changes
      // nothing about how the value is written.
      const members = type.members.filter(
        (member) => !(member.kind === "scalar" && member.scalar === "null")
      );
      return members.length === 1 && members[0]
        ? spell(members[0], depth + 1)
        : { type: "json" };
    }
    case "array": {
      const element = spell(type.elem, depth + 1);
      // A list of objects is given as JSON, not as a repeated flag.
      return element.type === "json" || element.many
        ? { type: "json" }
        : { ...element, many: true };
    }
    default:
      return { type: "json" };
  }
};

/** How one field of the request is spelled as a flag. */
const toFlag = (method: Method, field: Field): Flag => {
  const location = method.location(field);
  const where = location?.in ?? "body";
  const { type, values, many } = spell(field.type);
  return {
    flag: `--${field.name.kebab()}`,
    wireName: field.wireName,
    // Header parameters are not in `request`, so a field is in the path, the
    // query, or the body.
    in: where === "path" || where === "query" ? where : "body",
    required: field.required,
    type,
    ...(values ? { values } : {}),
    ...(many ? { many } : {}),
    ...(field.default === undefined ? {} : { default: field.default }),
    ...(field.sensitive ? { sensitive: true as const } : {}),
    ...(field.description ? { description: field.description } : {}),
  };
};

const toCommand = (method: Method): Command => {
  const object = requestObject(method.request);
  const flags = (object?.fields ?? [])
    .filter((field) => !field.readOnly)
    .map((field) => toFlag(method, field));
  return {
    segments: method.group.path.map((name) => name.kebab()),
    verb: method.name.kebab(),
    httpMethod: method.httpMethod,
    path: method.path,
    ...(method.summary ? { summary: method.summary } : {}),
    ...(method.description ? { description: method.description } : {}),
    ...(method.availability ? { availability: method.availability } : {}),
    ...(method.deprecated ? { deprecated: true as const } : {}),
    ...(method.hidden ? { hidden: true as const } : {}),
    ...(method.confirmation === undefined
      ? {}
      : { confirmation: method.confirmation }),
    flags,
    headers: method.headers
      ? method.headers.fields.map((field) => field.wireName)
      : [],
    hasBody: Boolean(method.body),
  };
};

export const { generate } = definePlugin({
  generate(forge: Forge) {
    const commands: Command[] = [];
    for (const group of forge.groups) {
      // The root group holds operations with no public name. Every published
      // operation has one, so the root is empty; an operation that loses its
      // name would land here and get no command, which the count below makes
      // visible rather than silent.
      if (!group.path.length) {
        continue;
      }
      for (const method of group.methods) {
        commands.push(toCommand(method));
      }
    }
    const address = (command: Command): string =>
      [...command.segments, command.verb].join(" ");
    commands.sort((a, b) => address(a).localeCompare(address(b)));
    const ungrouped = forge.groups[0]?.methods.length ?? 0;
    const table = {
      baseUrl: forge.baseUrl,
      release: forge.version,
      commandCount: commands.length,
      ungroupedOperations: ungrouped,
      commands,
    };
    // The table declares its own types instead of being `as const`: a literal
    // type for 118 commands makes every optional property absent from the
    // commands that lack it, which the runtime cannot read, and it is a type
    // the size of the file.
    return [
      {
        path: "commands.ts",
        content: [
          "// Code generated by forge. DO NOT EDIT.",
          "/* eslint-disable */",
          "",
          "/** How one field of a request is spelled on the command line. */",
          "export type FlagType =",
          '  | "string"',
          '  | "number"',
          '  | "integer"',
          '  | "boolean"',
          '  | "date-time"',
          '  | "date"',
          '  | "uuid"',
          '  | "json";',
          "",
          "export type Flag = {",
          "  readonly flag: string;",
          "  readonly wireName: string;",
          '  readonly in: "path" | "query" | "header" | "body";',
          "  readonly required: boolean;",
          "  readonly type: FlagType;",
          "  readonly values?: readonly (string | number | boolean)[];",
          "  readonly many?: true;",
          "  readonly default?: unknown;",
          "  readonly sensitive?: true;",
          "  readonly description?: string;",
          "};",
          "",
          "export type Command = {",
          "  /** The group's segments: `nicer commerce orders payments create`. */",
          "  readonly segments: readonly string[];",
          "  readonly verb: string;",
          "  readonly httpMethod: string;",
          "  readonly path: string;",
          "  readonly summary?: string;",
          "  readonly description?: string;",
          "  readonly availability?: string;",
          "  readonly deprecated?: true;",
          "  readonly hidden?: true;",
          "  readonly confirmation?: string;",
          "  readonly flags: readonly Flag[];",
          "  readonly headers: readonly string[];",
          "  readonly hasBody: boolean;",
          "};",
          "",
          "export type CommandTable = {",
          "  readonly baseUrl: string;",
          "  readonly release: string;",
          "  readonly commandCount: number;",
          "  /** Published operations with no public name, which get no command. */",
          "  readonly ungroupedOperations: number;",
          "  readonly commands: readonly Command[];",
          "};",
          "",
          "/** Every published operation as a command. Read by the runtime in `src/index.ts`. */",
          `export const table: CommandTable = ${JSON.stringify(table, undefined, 2)};`,
          "",
        ].join("\n"),
      },
    ];
  },
});
