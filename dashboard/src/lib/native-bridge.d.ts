export function saveLocalUsageExport(options: {
  filename: string;
  content: string;
  format: "json";
  signal?: AbortSignal;
}): Promise<null | { saved: true; filename: string }>;
