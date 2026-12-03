/** The API origin for a release channel or an explicit environment selection. */
export function apiOrigin(environment: string): string {
  switch (environment) {
    case "dev":
      return "https://api.dev.nicer.travel";
    case "prod":
      return "https://api.nicer.travel";
    default:
      throw new Error("Select dev or prod as the Nicer API environment.");
  }
}

/** Only the same-origin CRM and contract-discovery requests select a release. */
export function isCrmReleaseUrl(url: URL): boolean {
  return (url.origin === apiOrigin("prod") || url.origin === apiOrigin("dev"))
    && (url.pathname.startsWith("/crm/") || url.pathname === "/openapi.json" || url.pathname === "/openapi.yml");
}
