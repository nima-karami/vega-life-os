import { TRPCClientError } from "@trpc/client";
import type { AccessTokenScope, OauthConsentOutcome, OauthConsentRequest } from "@vega/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { getTrpcClient } from "@/core/persistence/trpc-client";
import { leaveForUrl } from "./leave-page";

/** `missing`: expired or unknown, nothing to act on. `unavailable`: the load failed, retry it. */
type ConsentPhase = "loading" | "missing" | "unavailable" | "ready" | "submitting";

function isNotFound(error: unknown): boolean {
  if (!(error instanceof TRPCClientError)) return false;
  return (error.data as { code?: string } | undefined)?.code === "NOT_FOUND";
}

function readDecisionError(error: unknown, fallback: string): string {
  if (error instanceof TRPCClientError && error.message.includes("connection limit")) {
    return "You have 10 connected apps. Revoke one in Settings, then try again.";
  }
  return fallback;
}

export function useConsentRequest(requestId: string | null) {
  const [phase, setPhase] = useState<ConsentPhase>(requestId === null ? "missing" : "loading");
  const [request, setRequest] = useState<OauthConsentRequest | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const loadGenerationRef = useRef(0);

  const load = useCallback(async () => {
    const generation = ++loadGenerationRef.current;
    if (requestId === null) {
      setPhase("missing");
      return;
    }
    setPhase("loading");
    try {
      const loaded = await getTrpcClient().oauth.getRequest.query({ id: requestId });
      if (generation !== loadGenerationRef.current) return;
      setRequest(loaded);
      setPhase("ready");
    } catch (error) {
      if (generation !== loadGenerationRef.current) return;
      setPhase(isNotFound(error) ? "missing" : "unavailable");
    }
  }, [requestId]);

  useEffect(() => {
    void load();
    return () => {
      loadGenerationRef.current += 1;
    };
  }, [load]);

  const decide = async (
    send: (id: string) => Promise<OauthConsentOutcome>,
    failureMessage: string,
  ) => {
    if (phase !== "ready" || requestId === null) return;
    setPhase("submitting");
    setErrorMessage(null);
    try {
      const { redirectUrl } = await send(requestId);
      leaveForUrl(redirectUrl);
    } catch (error) {
      if (isNotFound(error)) {
        setPhase("missing");
        return;
      }
      setErrorMessage(readDecisionError(error, failureMessage));
      setPhase("ready");
    }
  };

  const approve = (scope: AccessTokenScope) =>
    decide(
      (id) =>
        getTrpcClient().oauth.approve.mutate({
          id,
          scope,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      "Couldn't approve. Try again.",
    );

  const deny = () =>
    decide(
      (id) => getTrpcClient().oauth.deny.mutate({ id }),
      "Couldn't send your answer. Try again.",
    );

  return { phase, request, errorMessage, retryLoad: load, approve, deny };
}
