import { Button, Spinner } from "@heroui/react";
import { ACCESS_TOKEN_LIMIT } from "@vega/shared";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import { getApiUrl } from "@/core/persistence/trpc-client";
import { useStore } from "@/core/store";
import { Icon } from "@/core/ui";
import { SettingsCard } from "../SettingsCard";
import { useAccessTokens } from "../useAccessTokens";
import { ConnectedApps } from "./ConnectedApps";
import { CreateTokenDialog } from "./CreateTokenDialog";
import { RevocableList } from "./RevocableList";

async function copyText(text: string, pushToast: (message: string) => void) {
  try {
    await navigator.clipboard.writeText(text);
    pushToast("Copied");
  } catch {
    pushToast("Couldn't copy, select the text instead");
  }
}

function EndpointRow({ endpointUrl, onCopy }: { endpointUrl: string; onCopy: () => void }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted">MCP endpoint</span>
        <Button size="sm" variant="outline" onPress={onCopy}>
          <Icon name="copy" size={14} />
          Copy
        </Button>
      </div>
      <p className="break-all font-mono text-xs text-foreground">{endpointUrl}</p>
    </div>
  );
}

function AgentAccessSettingsSignedIn() {
  const pushToast = useStore((s) => s.pushToast);
  const { tokens, status, reload, create, revoke } = useAccessTokens();
  const [dialogOpen, setDialogOpen] = useState(false);

  const endpointUrl = `${getApiUrl()}/mcp`;
  const isAtTokenLimit = tokens.length >= ACCESS_TOKEN_LIMIT;

  const newTokenAction = (
    <Button
      size="sm"
      variant="primary"
      isDisabled={isAtTokenLimit || status === "loading"}
      onPress={() => setDialogOpen(true)}
    >
      <KeyRound size={15} aria-hidden />
      New token
    </Button>
  );

  return (
    <SettingsCard
      title="Agent access (MCP)"
      description="Personal access tokens let Claude Code, Codex, Cursor and other agents read and update your VEGA data over HTTP. Claude and ChatGPT connect by signing in instead."
      action={status === "ready" ? newTokenAction : undefined}
    >
      <div className="flex flex-col gap-4">
        {status === "loading" && (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Spinner size="sm" />
            Loading tokens…
          </p>
        )}
        {status === "error" && (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm text-muted">Couldn&apos;t load tokens</p>
            <Button size="sm" variant="outline" onPress={() => void reload({ showLoading: true })}>
              Retry
            </Button>
          </div>
        )}
        {status === "ready" && (
          <>
            <EndpointRow
              endpointUrl={endpointUrl}
              onCopy={() => void copyText(endpointUrl, pushToast)}
            />
            {tokens.length === 0 ? (
              <p className="text-sm text-muted">No tokens yet</p>
            ) : (
              <RevocableList
                items={tokens}
                createdLabel="Created"
                confirmBody="Agents using it stop working."
                onRevoke={revoke}
              />
            )}
            {isAtTokenLimit && (
              <p className="text-sm text-muted">Revoke a token to create another</p>
            )}
          </>
        )}
        <ConnectedApps />
      </div>
      <CreateTokenDialog
        open={dialogOpen}
        endpointUrl={endpointUrl}
        onCreate={create}
        onClose={() => setDialogOpen(false)}
      />
    </SettingsCard>
  );
}

export function AgentAccessSettings() {
  const authUid = useStore((s) => s.authUid);

  if (authUid == null) {
    return (
      <SettingsCard title="Agent access (MCP)">
        <p className="text-sm text-muted">Sign in to connect agents to your VEGA account.</p>
      </SettingsCard>
    );
  }

  return <AgentAccessSettingsSignedIn key={authUid} />;
}
