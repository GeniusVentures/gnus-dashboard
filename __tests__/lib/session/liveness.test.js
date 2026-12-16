import React from "react";
import { act, screen } from "@testing-library/react";
import { createFakeRelay } from "../../../lib/gnus/mock/relay";
import IdentityHeader from "../../../sub-components/wallet/IdentityHeader";
import WalletGate from "../../../sub-components/wallet/WalletGate";
import { relayLoader, renderWithSession } from "../../mocks/session";

const tick = (ms) => act(() => jest.advanceTimersByTimeAsync(ms));
const Page = () => (
  <>
    <IdentityHeader />
    <WalletGate>ready</WalletGate>
  </>
);

const views = [];

async function connectedView(relay, isVisible) {
  const view = renderWithSession(<Page />, { provider: null, loadWalletConnect: relayLoader(relay), isVisible });
  views.push(view);
  await tick(3000);
  act(() => relay.controls.approvePending());
  await tick(0);
  expect(screen.getByText("ready")).toBeInTheDocument();
  return view;
}

// The connect read is the first of these; every later one is a liveness probe.
const getAccountsRequests = (relay) => relay.controls.requests.filter((r) => r.method === "gnus_getAccounts");

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  while (views.length) {
    const view = views.pop();
    view.store.dispose();
    view.unmount();
  }
  jest.useRealTimers();
});

describe("liveness reads", () => {
  test("a getAccounts the wallet does not answer ends the session and clears the stored one for a fresh code", async () => {
    const relay = createFakeRelay();
    await connectedView(relay);
    const [session] = relay.getSessions();
    relay.controls.endFromWalletWhileAway({ code: 6000, message: "User disconnected." });
    await tick(30000);
    expect(getAccountsRequests(relay)).toHaveLength(2);
    await tick(15000);
    expect(relay.controls.disconnects.map((d) => d.topic)).toEqual([session.topic]);
    expect(relay.getSessions()).toHaveLength(0);
    expect(relay.controls.proposals).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "Connect GeniusWallet" })).toBeInTheDocument();
  });

  test("a getAccounts that answers keeps the session connected, without touching the page's state", async () => {
    const relay = createFakeRelay();
    const view = await connectedView(relay);
    const before = view.store.getState();
    await tick(95000);
    expect(getAccountsRequests(relay)).toHaveLength(4);
    expect(screen.getByText("ready")).toBeInTheDocument();
    expect(view.store.getState()).toBe(before);
    expect(relay.controls.proposals).toHaveLength(1);
    expect(relay.controls.disconnects).toHaveLength(0);
  });

  test("a hidden tab sends no probes and one when it becomes visible", async () => {
    const relay = createFakeRelay();
    let visible = true;
    const view = await connectedView(relay, () => visible);
    visible = false;
    act(() => view.env.win.dispatchEvent(new Event("visibilitychange")));
    await tick(95000);
    expect(getAccountsRequests(relay)).toHaveLength(1);
    visible = true;
    act(() => view.env.win.dispatchEvent(new Event("visibilitychange")));
    // The visible check's probe, plus the identity read onVisible already makes.
    expect(getAccountsRequests(relay)).toHaveLength(3);
    await tick(30000);
    expect(screen.getByText("ready")).toBeInTheDocument();
    expect(getAccountsRequests(relay)).toHaveLength(4);
  });

  test("Disconnect stops the probes", async () => {
    const relay = createFakeRelay();
    await connectedView(relay);
    await tick(30000);
    expect(getAccountsRequests(relay)).toHaveLength(2);
    act(() => screen.getByRole("button", { name: "Disconnect" }).click());
    await tick(0);
    expect(screen.getByRole("heading", { name: "Disconnected" })).toBeInTheDocument();
    await tick(120000);
    expect(getAccountsRequests(relay)).toHaveLength(2);
  });

  test("a wallet that drops the read while its session still exists ends it; a browser that is offline keeps it", async () => {
    const relay = createFakeRelay();
    await connectedView(relay);
    const [session] = relay.getSessions();
    // The Connected-sites revoke: the SDK session lives on, so a ping would answer, but reads never do.
    relay.controls.setWalletIgnoresRequests(true);
    relay.controls.setOnline(false);
    await tick(95000);
    expect(screen.getByText("ready")).toBeInTheDocument();
    expect(relay.controls.disconnects).toHaveLength(0);
    expect(relay.controls.proposals).toHaveLength(1);
    relay.controls.setOnline(true);
    await tick(30000);
    await tick(15000);
    expect(relay.controls.disconnects.map((d) => d.topic)).toEqual([session.topic]);
    expect(relay.controls.proposals).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "Connect GeniusWallet" })).toBeInTheDocument();
  });

  // The submit registers through track with the hint off, so this stands in for a payment the
  // wallet is busy processing: no read of the page's gets an answer the whole time.
  test("a submit in flight for 90 s while no read is answered keeps the session", async () => {
    const relay = createFakeRelay();
    const view = await connectedView(relay);
    relay.controls.setWalletIgnoresRequests(true);
    view.store.track(new Promise(() => {}), { hint: false });
    await tick(90000);
    // The connect read only: no probe was even started against the busy wallet.
    expect(getAccountsRequests(relay)).toHaveLength(1);
    expect(relay.controls.disconnects).toHaveLength(0);
    expect(relay.controls.proposals).toHaveLength(1);
    expect(screen.getByText("ready")).toBeInTheDocument();
  });

  test("after the submit ends the probe resumes 30 s later, and a silent read still ends the session", async () => {
    const relay = createFakeRelay();
    const view = await connectedView(relay);
    const [session] = relay.getSessions();
    relay.controls.setWalletIgnoresRequests(true);
    let paid;
    const submit = view.store.track(new Promise((resolve) => (paid = resolve)), { hint: false });
    await tick(90000);
    expect(screen.getByText("ready")).toBeInTheDocument();
    paid();
    await submit;
    await tick(0);
    await tick(30000);
    expect(getAccountsRequests(relay)).toHaveLength(2);
    await tick(15000);
    expect(relay.controls.disconnects.map((d) => d.topic)).toEqual([session.topic]);
    expect(relay.controls.proposals).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "Connect GeniusWallet" })).toBeInTheDocument();
  });
});
