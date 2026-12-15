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

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  while (views.length) {
    const view = views.pop();
    view.store.dispose();
    view.unmount();
  }
  jest.useRealTimers();
});

describe("liveness pings", () => {
  test("a ping the wallet does not answer ends the session and clears the stored one for a fresh code", async () => {
    const relay = createFakeRelay();
    await connectedView(relay);
    const [session] = relay.getSessions();
    relay.controls.endFromWalletWhileAway({ code: 6000, message: "User disconnected." });
    await tick(30000);
    expect(relay.controls.pingCount()).toBe(1);
    await tick(10000);
    expect(relay.controls.disconnects.map((d) => d.topic)).toEqual([session.topic]);
    expect(relay.getSessions()).toHaveLength(0);
    expect(relay.controls.proposals).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "Connect GeniusWallet" })).toBeInTheDocument();
  });

  test("an answered ping keeps the session connected", async () => {
    const relay = createFakeRelay();
    await connectedView(relay);
    await tick(95000);
    expect(relay.controls.pingCount()).toBe(3);
    expect(screen.getByText("ready")).toBeInTheDocument();
    expect(relay.controls.proposals).toHaveLength(1);
    expect(relay.controls.disconnects).toHaveLength(0);
  });

  test("a hidden tab sends no pings and one when it becomes visible", async () => {
    const relay = createFakeRelay();
    let visible = true;
    const view = await connectedView(relay, () => visible);
    visible = false;
    act(() => view.env.win.dispatchEvent(new Event("visibilitychange")));
    await tick(95000);
    expect(relay.controls.pingCount()).toBe(0);
    visible = true;
    act(() => view.env.win.dispatchEvent(new Event("visibilitychange")));
    expect(relay.controls.pingCount()).toBe(1);
    await tick(30000);
    expect(screen.getByText("ready")).toBeInTheDocument();
    expect(relay.controls.pingCount()).toBe(2);
  });

  test("Disconnect stops the pings", async () => {
    const relay = createFakeRelay();
    await connectedView(relay);
    await tick(30000);
    expect(relay.controls.pingCount()).toBe(1);
    act(() => screen.getByRole("button", { name: "Disconnect" }).click());
    await tick(0);
    expect(screen.getByRole("heading", { name: "Disconnected" })).toBeInTheDocument();
    await tick(120000);
    expect(relay.controls.pingCount()).toBe(1);
  });
});
