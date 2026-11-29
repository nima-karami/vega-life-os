import type { AuthorizationServer } from "./authorization-server";

const SUPPORTED_SCOPES = ["read", "write"] as const;

export function getResourceMetadataUrl(server: AuthorizationServer): string {
  return `${server.issuer}/.well-known/oauth-protected-resource/mcp`;
}

export function buildProtectedResourceMetadata(server: AuthorizationServer) {
  return {
    resource: server.resource,
    authorization_servers: [server.issuer],
    scopes_supported: SUPPORTED_SCOPES,
    bearer_methods_supported: ["header"],
  };
}

export function buildAuthorizationServerMetadata(server: AuthorizationServer) {
  return {
    issuer: server.issuer,
    authorization_endpoint: `${server.issuer}/oauth/authorize`,
    token_endpoint: `${server.issuer}/oauth/token`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    scopes_supported: SUPPORTED_SCOPES,
  };
}
