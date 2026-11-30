/**
 * The content hash of an OpenAPI document: its SHA-256 with `info.version`
 * removed.
 *
 * This is what decides whether anything is released. The document's
 * `info.version` changes on every build of the API, so hashing the document as
 * it is would always differ and would publish a new client for a deploy that
 * changed no operation. Leaving that one field out compares the API itself —
 * its routes, shapes and names.
 *
 * The keys are sorted so that two documents describing the same API hash the
 * same however their JSON was ordered.
 */
import { createHash } from "node:crypto";

const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, inner]) => [key, sortKeys(inner)])
    );
  }
  return value;
};

/** The hash of `json`, an OpenAPI document as text. */
export const contentHash = (json: string): string => {
  const document = JSON.parse(json) as { info?: Record<string, unknown> };
  if (document.info) {
    delete document.info.version;
  }
  return createHash("sha256")
    .update(JSON.stringify(sortKeys(document)))
    .digest("hex");
};

if (import.meta.main) {
  const path = process.argv[2] ?? "openapi.json";
  console.log(contentHash(await Bun.file(path).text()));
}
