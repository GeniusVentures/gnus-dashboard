import React from "react";
import { act, screen } from "@testing-library/react";
import { useQueryClient } from "@tanstack/react-query";
import { GnusContractMismatchError, GnusError } from "../../../lib/gnus/errors";
import { useAccountInfiniteQuery, useAccountQuery } from "../../../sub-components/wallet/useAccountQuery";
import { useSession } from "../../../sub-components/wallet/SessionProvider";
import { renderWithSession } from "../../mocks/session";

// react-query notifies observers on a zero-delay timer.
const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
const SDK_A = "0x" + "a1".repeat(64);

// Each read waits until the test settles it, so a reply can arrive after the account changed.
function setup(options) {
  const reads = [];
  let cache = null;
  const Probe = () => {
    cache = useQueryClient().getQueryCache();
    const { state } = useSession();
    const query = useAccountQuery(
      "probe",
      { method: "gnus_getEarnings", accountsOf: () => null },
      () => new Promise((resolve, reject) => reads.push({ resolve, reject })),
    );
    return (
      <div>
        <p>phase:{state.phase}</p>
        <p>data:{query.data ?? "none"}</p>
        <p>error:{query.error instanceof GnusError ? query.error.kind : "none"}</p>
      </div>
    );
  };
  const view = renderWithSession(<Probe />, options);
  return { ...view, reads, cacheKeys: () => cache.getAll().map((query) => JSON.stringify(query.queryKey)) };
}

describe("useAccountQuery", () => {
  test("a reply for account A that arrives after the switch never renders", async () => {
    const { provider, reads, cacheKeys } = setup();
    await screen.findByText("phase:ready");
    await act(async () => {});
    expect(reads).toHaveLength(1);
    act(() => provider.controls.switchAccount());
    await act(async () => {});
    expect(reads).toHaveLength(2);
    await act(async () => reads[0].resolve("from-A"));
    await flush();
    expect(screen.queryByText("data:from-A")).not.toBeInTheDocument();
    expect(screen.getByText("data:none")).toBeInTheDocument();
    await act(async () => reads[1].resolve("from-B"));
    expect(await screen.findByText("data:from-B")).toBeInTheDocument();
    expect(cacheKeys().join("")).not.toContain(SDK_A);
  });

  test("the cache holds no key with the old address after a switch", async () => {
    const { provider, reads, cacheKeys } = setup();
    await screen.findByText("phase:ready");
    await act(async () => {});
    await act(async () => reads[0].resolve("from-A"));
    expect(cacheKeys().join("")).toContain(SDK_A);
    act(() => provider.controls.switchAccount());
    await act(async () => {});
    expect(cacheKeys().join("")).not.toContain(SDK_A);
  });

  test("another chain re-runs the probe under a new key", async () => {
    const { provider, reads, cacheKeys } = setup();
    await screen.findByText("phase:ready");
    await act(async () => {});
    act(() => provider.controls.setNetwork({ sdk: "staging", evmChainId: 97 }));
    await act(async () => {});
    expect(reads).toHaveLength(2);
    expect(cacheKeys().join("")).toContain("97");
    expect(cacheKeys().join("")).not.toContain("80002");
  });

  test("while connecting the probe sends no request", async () => {
    const { reads, provider } = setup({ profile: "connectPrompt" });
    await screen.findByText("phase:connecting");
    await act(async () => {});
    expect(reads).toHaveLength(0);
    expect(provider.controls.calls.map((call) => call.method)).toEqual(["gnus_getAccounts"]);
  });

  test("a 4100 moves the session to denied; a -32603 leaves it ready with the error on the probe", async () => {
    const denied = setup();
    await screen.findByText("phase:ready");
    await act(async () => {});
    await act(async () => denied.reads[0].reject(new GnusError(4100)));
    expect(await screen.findByText("phase:denied")).toBeInTheDocument();
    denied.unmount();

    const failing = setup();
    await screen.findByText("phase:ready");
    await act(async () => {});
    await act(async () => failing.reads[0].reject(new GnusError(-32603)));
    expect(screen.getByText("phase:ready")).toBeInTheDocument();
    expect(await screen.findByText("error:internal")).toBeInTheDocument();
  });
});

describe("the reply's account check inside the hook", () => {
  const OTHER = "0x" + "c3".repeat(64);
  const mismatch = (error) => ({
    kind: error instanceof GnusError ? error.kind : "none",
    method: error instanceof GnusContractMismatchError ? error.method : "none",
  });

  function checked() {
    const reads = [];
    const Probe = () => {
      const query = useAccountQuery(
        "earnings",
        { method: "gnus_getEarnings", accountsOf: (reply) => reply?.sdkAddress ?? null },
        () => new Promise((resolve, reject) => reads.push({ resolve, reject })),
      );
      return (
        <div>
          <p>error:{mismatch(query.error).kind}</p>
          <p>method:{mismatch(query.error).method}</p>
        </div>
      );
    };
    return { ...renderWithSession(<Probe />), reads };
  }

  test("a reply naming another node account fails the query as a contract mismatch on its method", async () => {
    const { reads } = checked();
    await act(async () => {});
    await act(async () => reads[0].resolve({ sdkAddress: OTHER }));
    expect(await screen.findByText("error:contractMismatch")).toBeInTheDocument();
    expect(screen.getByText("method:gnus_getEarnings")).toBeInTheDocument();
  });

  test("a reply naming the current node account, or no account, passes", async () => {
    const first = checked();
    await act(async () => {});
    await act(async () => first.reads[0].resolve({ sdkAddress: SDK_A }));
    await flush();
    expect(screen.getByText("error:none")).toBeInTheDocument();
    first.unmount();

    const second = checked();
    await act(async () => {});
    await act(async () => second.reads[0].resolve({ sdkAddress: null }));
    await flush();
    expect(screen.getByText("error:none")).toBeInTheDocument();
  });

  test("an infinite query checks every page the same way", async () => {
    const reads = [];
    const Probe = () => {
      const query = useAccountInfiniteQuery(
        "jobs",
        { method: "gnus_listJobs", accountsOf: (page) => page.jobs.map((job) => job.sdkAddress) },
        () => new Promise((resolve, reject) => reads.push({ resolve, reject })),
        (last) => last.nextCursor,
      );
      return <p>error:{mismatch(query.error).kind}</p>;
    };
    renderWithSession(<Probe />);
    await act(async () => {});
    await act(async () => reads[0].resolve({ jobs: [{ sdkAddress: OTHER }], nextCursor: null }));
    expect(await screen.findByText("error:contractMismatch")).toBeInTheDocument();
  });
});
