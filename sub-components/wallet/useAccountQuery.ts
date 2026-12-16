import { UseInfiniteQueryResult, InfiniteData, UseQueryResult, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { GnusClient } from "../../lib/gnus/client";
import { GnusContractMismatchError } from "../../lib/gnus/errors";
import type { Accounts } from "../../lib/gnus/schema";
import { useSession } from "./SessionProvider";

export interface AccountQueryOptions {
  refetchOnWindowFocus?: boolean;
  /** Milliseconds between re-reads; false (the default) never polls. */
  refetchInterval?: number | false;
}

/** What every reply must declare so the hook can check it: the method it answers and the node account(s) it speaks about. */
export interface AccountReplyCheck<T> {
  /** Names the gnus method in the contract-mismatch error. */
  method: string;
  /** The node account or accounts the reply carries, or null when it names none. */
  accountsOf: (reply: T) => string | readonly string[] | null;
}

// The wallet answers only for the current node account; a reply about another one means the contract is broken.
function checkReply<T>(reply: T, check: AccountReplyCheck<T>, accounts: Accounts | null): T {
  if (!accounts) {
    return reply;
  }
  const carried = check.accountsOf(reply);
  const listed = typeof carried === "string" ? [carried] : carried === null ? [] : [...carried];
  if (listed.some((address) => address !== accounts.node.sdkAddress)) {
    throw new GnusContractMismatchError(check.method, accounts.version);
  }
  return reply;
}

/**
 * The only way a component reads account data. The key carries the network and the node account, so a reply
 * for a previous account can never fill the current one, and every reply is checked to name that account.
 */
export function useAccountQuery<T>(
  kind: string,
  check: AccountReplyCheck<T>,
  read: (client: GnusClient) => Promise<T>,
  options: AccountQueryOptions = {},
): UseQueryResult<T> {
  const { state, store } = useSession();
  const { accounts } = state;
  const live = state.phase === "ready" || state.phase === "switching";
  return useQuery<T>({
    queryKey: [kind, accounts?.network ?? null, accounts?.node.sdkAddress ?? null],
    queryFn: () => {
      const client = store?.getClient();
      if (!client || !store) {
        return Promise.reject(new Error("The wallet is not connected"));
      }
      return store.track(read(client).then((reply) => checkReply(reply, check, accounts)));
    },
    enabled: live && accounts !== null && store !== null,
    ...options,
  });
}

/** A paged read under the same key and rules as useAccountQuery; the next cursor comes from the last page. */
export function useAccountInfiniteQuery<T>(
  kind: string,
  check: AccountReplyCheck<T>,
  read: (client: GnusClient, cursor: string | undefined) => Promise<T>,
  getNext: (last: T) => string | null,
  options: AccountQueryOptions = {},
): UseInfiniteQueryResult<InfiniteData<T, string | undefined>> {
  const { state, store } = useSession();
  const { accounts } = state;
  const live = state.phase === "ready" || state.phase === "switching";
  return useInfiniteQuery<T, Error, InfiniteData<T, string | undefined>, readonly unknown[], string | undefined>({
    queryKey: [kind, accounts?.network ?? null, accounts?.node.sdkAddress ?? null],
    queryFn: ({ pageParam }) => {
      const client = store?.getClient();
      if (!client || !store) {
        return Promise.reject(new Error("The wallet is not connected"));
      }
      return store.track(read(client, pageParam).then((reply) => checkReply(reply, check, accounts)));
    },
    initialPageParam: undefined,
    getNextPageParam: (last) => getNext(last) ?? undefined,
    enabled: live && accounts !== null && store !== null,
    ...options,
  });
}
