import { Button, ButtonGroup, Spinner } from "@heroui/react";
import type { AccessTokenScope, OauthConsentRequest } from "@vega/shared";
import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { AuthForm } from "@/app/AuthForm";
import { firebaseEnabled } from "@/core/auth";
import { useStore } from "@/core/store";
import { useConsentRequest } from "./useConsentRequest";

const SCOPE_CHOICES: { scope: AccessTokenScope; label: string; summary: string }[] = [
  {
    scope: "read",
    label: "Read only",
    summary: "It can read your values, goals, habits, tasks and journal. It can't change anything.",
  },
  {
    scope: "write",
    label: "Read and write",
    summary: "It can read your data, and create, change and delete records.",
  },
];

function SignInPrompt() {
  return (
    <div className="mt-6 flex flex-col gap-5">
      <p className="max-w-md text-sm text-muted">
        Sign in to choose what this app may do. You&apos;ll stay on this page.
      </p>
      {firebaseEnabled ? (
        <AuthForm />
      ) : (
        <p className="text-sm text-muted">Sign-in isn&apos;t set up on this build.</p>
      )}
    </div>
  );
}

function RequestFacts({ request }: { request: OauthConsentRequest }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
      <dt className="text-muted">App</dt>
      <dd className="break-all font-medium text-foreground">{request.clientHost}</dd>
      <dt className="text-muted">Returns you to</dt>
      <dd className="break-all font-medium text-foreground">{request.redirectHost}</dd>
    </dl>
  );
}

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/** The request isn't tied to the browser that started it, so the user is the last check. */
function ApprovalWarning({ request }: { request: OauthConsentRequest }) {
  return (
    <div className="rounded-md border border-border px-3 py-2 text-sm text-foreground">
      <p className="font-medium">
        Only approve if you just started this from {request.clientName} yourself.
      </p>
      <p className="mt-1 text-muted">
        If a link or a message brought you here, choose Deny.
        {LOOPBACK_HOST.test(request.redirectHost) &&
          " This app returns to a program on this device, so check that you're the one who opened it."}
      </p>
    </div>
  );
}

function ConsentPanel({ requestId }: { requestId: string | null }) {
  const { phase, request, errorMessage, retryLoad, approve, deny } = useConsentRequest(requestId);
  const [scope, setScope] = useState<AccessTokenScope>("read");
  const accessLabelId = useId();
  const isSubmitting = phase === "submitting";
  const isDecidable = request !== null && (phase === "ready" || isSubmitting);
  const selectedChoice = SCOPE_CHOICES.find((choice) => choice.scope === scope);

  return (
    <div className="mt-6 flex flex-col gap-5">
      {phase === "loading" && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Spinner size="sm" />
          Loading the request…
        </p>
      )}

      {isDecidable && (
        <>
          <p className="text-sm text-foreground">
            <span className="font-semibold">{request.clientName}</span> wants to connect to your
            VEGA account.
          </p>
          <RequestFacts request={request} />
          <div>
            <span id={accessLabelId} className="mb-2 block text-sm font-medium text-foreground">
              Access
            </span>
            <ButtonGroup aria-labelledby={accessLabelId}>
              {SCOPE_CHOICES.map((choice) => (
                <Button
                  key={choice.scope}
                  size="sm"
                  aria-pressed={scope === choice.scope}
                  variant={scope === choice.scope ? "primary" : "outline"}
                  isDisabled={isSubmitting}
                  onPress={() => setScope(choice.scope)}
                >
                  {choice.label}
                </Button>
              ))}
            </ButtonGroup>
            <p className="mt-2 text-xs text-muted">{selectedChoice?.summary}</p>
          </div>
          <ApprovalWarning request={request} />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" isDisabled={isSubmitting} onPress={() => void approve(scope)}>
              {isSubmitting && <Spinner size="sm" color="current" />}
              Approve
            </Button>
            <Button variant="ghost" isDisabled={isSubmitting} onPress={() => void deny()}>
              Deny
            </Button>
          </div>
          <p className="text-xs text-muted">
            You can end this at any time in Settings, under Agent access.
          </p>
        </>
      )}

      <div role="alert" className="text-sm text-danger empty:hidden">
        {phase === "missing" &&
          "This request has expired or doesn't exist. Go back to the app and connect again."}
        {phase === "unavailable" && "Couldn't load the request."}
        {isDecidable && errorMessage}
      </div>

      {phase === "unavailable" && (
        <div>
          <Button size="sm" variant="outline" onPress={() => void retryLoad()}>
            Retry
          </Button>
        </div>
      )}
    </div>
  );
}

export function ConnectPage() {
  const [parameters] = useSearchParams();
  const authUid = useStore((s) => s.authUid);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const isFramed = window.top !== window.self;

  // The command bar focuses its trigger in its own mount effect, which runs after this one.
  useEffect(() => {
    const frame = requestAnimationFrame(() => headingRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="text-3xl font-semibold tracking-tight text-foreground outline-none"
      >
        Connect an app to VEGA
      </h1>
      {isFramed && (
        <p role="alert" className="mt-6 text-sm text-danger">
          Open this page in its own tab to continue.
        </p>
      )}
      {!isFramed && authUid === null && <SignInPrompt />}
      {!isFramed && authUid !== null && (
        <ConsentPanel key={authUid} requestId={parameters.get("request")} />
      )}
    </div>
  );
}
