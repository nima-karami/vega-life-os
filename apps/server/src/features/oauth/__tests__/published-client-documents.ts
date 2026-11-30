import { readFileSync } from "node:fs";

export const CLAUDE_CLIENT = "https://claude.ai/oauth/mcp-oauth-client-metadata";
export const CLAUDE_REDIRECT = "https://claude.ai/api/mcp/auth_callback";
export const CLAUDE_CODE_CLIENT = "https://claude.ai/oauth/claude-code-client-metadata";
export const CHATGPT_CLIENT = "https://chatgpt.com/oauth/client.json";
export const CHATGPT_REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect";

function readPublished(fileName: string): unknown {
  return JSON.parse(
    readFileSync(new URL(`./published-clients/${fileName}`, import.meta.url), "utf8"),
  );
}

/** What each app served at its client id on 2026-11-29, saved as fetched. */
export const publishedClientDocuments: Record<string, unknown> = {
  [CLAUDE_CLIENT]: readPublished("claude.json.txt"),
  [CLAUDE_CODE_CLIENT]: readPublished("claude-code.json.txt"),
  [CHATGPT_CLIENT]: readPublished("chatgpt.json.txt"),
};
