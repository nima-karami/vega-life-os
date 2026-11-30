import type { OauthConnectionRow } from "@vega/shared";
import { getTrpcClient } from "@/core/persistence/trpc-client";
import { type RevocableRowSource, useRevocableRows } from "./useRevocableRows";

const connectionSource: RevocableRowSource<OauthConnectionRow> = {
  list: () => getTrpcClient().oauth.listConnections.query(),
  revoke: (id) => getTrpcClient().oauth.revokeConnection.mutate({ id }),
};

export function useConnections() {
  const { rows, status, reload, revoke } = useRevocableRows(connectionSource);
  return { connections: rows, status, reload, revoke };
}
