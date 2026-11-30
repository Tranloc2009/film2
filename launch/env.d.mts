export function parseEnvText(content: string): Record<string, string>;
export function loadLocalEnv(
  rootDir: string,
  targetEnv?: NodeJS.ProcessEnv | Record<string, string | undefined>,
): { loaded: boolean; keys: string[] };
