import type { LookupAddress } from "node:dns";
import { lookup as resolveHost } from "node:dns/promises";
import { request as requestHttps } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { isPublicAddress } from "./public-address";

const FETCH_TIMEOUT_MS = 5000;
const MAX_DOCUMENT_BYTES = 64 * 1024;

export type HostResolver = (hostname: string) => Promise<LookupAddress[]>;

export type DocumentTransport = {
  request: typeof requestHttps;
  lookup: LookupFunction;
  timeoutMs: number;
};

const resolveAllAddresses: HostResolver = (hostname) => resolveHost(hostname, { all: true });

/**
 * The socket connects to exactly the addresses checked here, so a hostname that re-resolves
 * to a private address between a check and the request cannot slip through.
 */
export function createPublicOnlyLookup(resolveAddresses: HostResolver): LookupFunction {
  return (hostname, options, callback) => {
    resolveAddresses(hostname)
      .then((addresses) => {
        if (addresses.length === 0 || !addresses.every(({ address }) => isPublicAddress(address))) {
          throw new Error("host does not resolve to public addresses only");
        }
        if (options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      })
      .catch((error: NodeJS.ErrnoException) => callback(error, "", 0));
  };
}

/** One GET, no redirect following: any status but 200 fails, and so does an oversized body. */
export function readJsonDocument(url: URL, transport: DocumentTransport): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const abandon = (reason: string) => {
      reject(new Error(reason));
      outgoing.destroy();
    };
    const outgoing = transport.request(
      url,
      {
        method: "GET",
        agent: false,
        lookup: transport.lookup,
        signal: AbortSignal.timeout(transport.timeoutMs),
        headers: { Accept: "application/json", "User-Agent": "oauth-client-metadata-fetch" },
      },
      (response) => {
        if (response.statusCode !== 200) {
          abandon("client metadata document did not answer 200");
          return;
        }
        const chunks: Buffer[] = [];
        let receivedBytes = 0;
        response.on("data", (chunk: Buffer) => {
          receivedBytes += chunk.length;
          if (receivedBytes > MAX_DOCUMENT_BYTES) {
            abandon("client metadata document is too large");
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch (error) {
            reject(error);
          }
        });
        response.on("error", reject);
      },
    );
    outgoing.on("error", reject);
    outgoing.end();
  });
}

export function fetchClientDocument(url: URL): Promise<unknown> {
  if (url.protocol !== "https:" || isIP(url.hostname.replace(/^\[|\]$/g, "")) !== 0) {
    return Promise.reject(new Error("client metadata must be fetched from an https hostname"));
  }
  return readJsonDocument(url, {
    request: requestHttps,
    lookup: createPublicOnlyLookup(resolveAllAddresses),
    timeoutMs: FETCH_TIMEOUT_MS,
  });
}
