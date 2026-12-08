import type { FinanceTransaction } from "../entities/finance-transaction";
import { FULL_SHARE_BPS, HOUSEHOLD_DEFAULT_BPS } from "./finance-money";

type SharingInput<Share extends number | null> = {
  payer: FinanceTransaction["payer"];
  isHousehold: boolean;
  myShareBps: Share;
};

export function resolveTransactionSharing<Share extends number | null>(
  input: SharingInput<Share>,
  offersDefault: boolean,
) {
  const isHousehold = input.payer === "partner" || input.isHousehold;
  const myShareBps =
    isHousehold && offersDefault && input.myShareBps === FULL_SHARE_BPS
      ? HOUSEHOLD_DEFAULT_BPS
      : input.myShareBps;
  return { isHousehold, myShareBps };
}

export function resolveStoredShare<Share extends number | null>(
  isHousehold: boolean,
  myShareBps: Share,
) {
  return isHousehold ? myShareBps : FULL_SHARE_BPS;
}
