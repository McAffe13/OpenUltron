export type McpServerType = 'stdio' | 'http' | 'sse';

export interface McpServer {
  id: string;
  name: string;
  type: McpServerType;
  enabled: boolean;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}

export interface McpServerFormValues {
  name: string;
  type: McpServerType;
  command: string;
  argsText: string;
  envText: string;
  url: string;
  headersText: string;
  jsonText: string;
}
