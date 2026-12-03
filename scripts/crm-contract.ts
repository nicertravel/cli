type Paths = Record<string, Record<string, unknown>>;

export function crmContract(paths: Paths): "resource" | "legacy" {
  const activity = Boolean(paths["/crm/activity"]?.get);
  const templates = Boolean(paths["/crm/task-templates/{templateId}/apply"]?.post);
  const oldActivity = Boolean(paths["/crm/travelers/{travelerId}/activity"]?.get);
  const documents = paths["/crm/travelers/{travelerId}/documents"];
  if (activity && templates && !oldActivity && !documents?.get && !documents?.put) {
    return "resource";
  }
  if (!activity && !templates && oldActivity && documents?.get && documents.put) {
    return "legacy";
  }
  throw new Error("The served CRM routes do not match a supported contract.");
}
