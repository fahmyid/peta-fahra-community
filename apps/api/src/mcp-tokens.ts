export const MCP_MAP_SCOPE = 'mcp:maps:crud';

export interface McpTokenMetadata {
  id: string;
  label: string;
  createdAt: string;
}

export interface StoredMcpToken extends McpTokenMetadata {
  workspaceId: string;
  tokenHash: string;
}

export function mcpPublicEndpoint(host: string | undefined): string | null {
  const value = host?.trim().toLowerCase();
  if (!value || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(value) || value.endsWith('.invalid')) return null;
  return `https://${value}/mcp`;
}
