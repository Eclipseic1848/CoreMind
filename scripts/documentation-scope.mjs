export const localDocsDirectory = "analysis";

export function isLocalDocumentation(relative) {
  return (
    relative === "handoff.md" ||
    relative === `docs/${localDocsDirectory}` ||
    relative.startsWith(`docs/${localDocsDirectory}/`)
  );
}
