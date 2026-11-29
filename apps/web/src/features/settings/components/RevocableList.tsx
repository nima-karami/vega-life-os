import { Button, Chip, Spinner } from "@heroui/react";
import type { AccessTokenScope } from "@vega/shared";
import { format, parseISO } from "date-fns";
import { useEffect, useRef, useState } from "react";
import { useStore } from "@/core/store";
import { ConfirmDialog, Icon } from "@/core/ui";

export type RevocableItem = {
  id: string;
  name: string;
  /** shown before the dates, e.g. the host a connected app comes from */
  origin?: string;
  scope: AccessTokenScope;
  createdAt: string;
  lastUsedAt: string | null;
};

const SCOPE_CHIP: Record<AccessTokenScope, string> = {
  read: "Read only",
  write: "Read & write",
};

function formatStamp(iso: string | null): string {
  if (iso === null) return "never";
  return format(parseISO(iso), "MMM d, yyyy");
}

function RevocableRow({
  item,
  createdLabel,
  isRevoking,
  isRevokeBlocked,
  onRevoke,
}: {
  item: RevocableItem;
  createdLabel: string;
  isRevoking: boolean;
  isRevokeBlocked: boolean;
  onRevoke: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-foreground">{item.name}</span>
          <Chip size="sm" variant="soft">
            <Chip.Label>{SCOPE_CHIP[item.scope]}</Chip.Label>
          </Chip>
        </div>
        <p className="text-xs text-muted">
          {item.origin !== undefined && `${item.origin} · `}
          {createdLabel} {formatStamp(item.createdAt)} · Last used {formatStamp(item.lastUsedAt)}
        </p>
      </div>
      <Button
        size="sm"
        variant="danger-soft"
        isDisabled={isRevoking || isRevokeBlocked}
        onPress={onRevoke}
        aria-busy={isRevoking || undefined}
      >
        {isRevoking ? (
          <span className="inline-flex items-center gap-2">
            <Spinner size="sm" color="current" />
            Revoking…
          </span>
        ) : (
          <>
            <Icon name="trash" size={14} />
            Revoke
          </>
        )}
      </Button>
    </div>
  );
}

/** Rows that each end in a confirmed Revoke; one revoke runs at a time. */
export function RevocableList({
  items,
  createdLabel,
  confirmBody,
  onRevoke,
}: {
  items: RevocableItem[];
  createdLabel: string;
  confirmBody: string;
  onRevoke: (id: string) => Promise<void>;
}) {
  const pushToast = useStore((s) => s.pushToast);
  const [revokeTarget, setRevokeTarget] = useState<RevocableItem | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const revokeInFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  useEffect(
    () => () => {
      isMountedRef.current = false;
    },
    [],
  );

  const handleRevokeConfirm = async () => {
    if (revokeTarget === null || revokeInFlightRef.current) return;
    revokeInFlightRef.current = true;
    const { id, name } = revokeTarget;
    setRevokeTarget(null);
    setRevokingId(id);
    try {
      await onRevoke(id);
      if (isMountedRef.current) pushToast(`Revoked ${name}`);
    } catch {
      if (isMountedRef.current) pushToast("Couldn't revoke");
    } finally {
      revokeInFlightRef.current = false;
      if (isMountedRef.current) setRevokingId(null);
    }
  };

  return (
    <>
      <div className="space-y-2">
        {items.map((item) => (
          <RevocableRow
            key={item.id}
            item={item}
            createdLabel={createdLabel}
            isRevoking={revokingId === item.id}
            isRevokeBlocked={revokingId !== null && revokingId !== item.id}
            onRevoke={() => {
              if (revokingId !== null) return;
              setRevokeTarget(item);
            }}
          />
        ))}
      </div>
      <ConfirmDialog
        open={revokeTarget !== null}
        title={revokeTarget ? `Revoke ${revokeTarget.name}?` : ""}
        body={confirmBody}
        confirmLabel="Revoke"
        danger
        onConfirm={() => void handleRevokeConfirm()}
        onClose={() => {
          if (revokingId === null) setRevokeTarget(null);
        }}
      />
    </>
  );
}
