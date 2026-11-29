import type { AccessTokenCreated, AccessTokenCreateInput, AccessTokenRow } from "@vega/shared";
import { getTrpcClient } from "@/core/persistence/trpc-client";
import { type RevocableRowSource, useRevocableRows } from "./useRevocableRows";

const accessTokenSource: RevocableRowSource<AccessTokenRow> = {
  list: () => getTrpcClient().accessTokens.list.query(),
  revoke: (id) => getTrpcClient().accessTokens.revoke.mutate({ id }),
};

export function useAccessTokens() {
  const { rows, setRows, status, reload, revoke } = useRevocableRows(accessTokenSource);

  const create = async (input: AccessTokenCreateInput): Promise<AccessTokenCreated> => {
    const result = await getTrpcClient().accessTokens.create.mutate(input);
    setRows((current) => [result.row, ...current]);
    void reload();
    return result;
  };

  return { tokens: rows, status, reload, create, revoke };
}
