import { useCallback, useEffect, useRef, useState } from "react";

/** Must be a stable reference: a new object on each render would reload on each render. */
export type RevocableRowSource<Row> = {
  list: () => Promise<Row[]>;
  revoke: (id: string) => Promise<unknown>;
};

export function useRevocableRows<Row extends { id: string }>(source: RevocableRowSource<Row>) {
  const [rows, setRows] = useState<Row[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const loadGenerationRef = useRef(0);

  const reload = useCallback(
    async (options?: { showLoading?: boolean }) => {
      const generation = ++loadGenerationRef.current;
      setStatus((current) => (options?.showLoading || current === "loading" ? "loading" : current));
      try {
        const loadedRows = await source.list();
        if (generation !== loadGenerationRef.current) return;
        setRows(loadedRows);
        setStatus("ready");
      } catch {
        if (generation !== loadGenerationRef.current) return;
        setStatus((current) => (current === "ready" && !options?.showLoading ? current : "error"));
      }
    },
    [source],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  const revoke = async (id: string): Promise<void> => {
    await source.revoke(id);
    setRows((current) => current.filter((row) => row.id !== id));
    void reload();
  };

  return { rows, setRows, status, reload, revoke };
}
