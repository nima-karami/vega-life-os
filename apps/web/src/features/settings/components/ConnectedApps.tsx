import { Button, Spinner } from "@heroui/react";
import { useId } from "react";
import { useConnections } from "../useConnections";
import { RevocableList } from "./RevocableList";

export function ConnectedApps() {
  const { connections, status, reload, revoke } = useConnections();
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className="space-y-3 border-t border-border pt-4">
      <div>
        <h3 id={headingId} className="text-sm font-medium text-foreground">
          Connected apps
        </h3>
        <p className="mt-1 text-xs text-muted">
          Apps you signed in to VEGA from, such as Claude and ChatGPT. Add the MCP endpoint above as
          a connector there to connect one.
        </p>
      </div>
      {status === "loading" && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Spinner size="sm" />
          Loading connected apps…
        </p>
      )}
      {status === "error" && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-muted">Couldn&apos;t load connected apps</p>
          <Button size="sm" variant="outline" onPress={() => void reload({ showLoading: true })}>
            Retry
          </Button>
        </div>
      )}
      {status === "ready" && connections.length === 0 && (
        <p className="text-sm text-muted">No connected apps yet</p>
      )}
      {status === "ready" && connections.length > 0 && (
        <RevocableList
          items={connections.map((connection) => ({
            id: connection.id,
            name: connection.clientName,
            origin: connection.clientHost,
            scope: connection.scope,
            createdAt: connection.createdAt,
            lastUsedAt: connection.lastUsedAt,
          }))}
          createdLabel="Connected"
          confirmBody="The app loses access at once. You can connect it again later."
          onRevoke={revoke}
        />
      )}
    </section>
  );
}
