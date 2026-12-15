import React from "react";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe, toHaveNoViolations } from "jest-axe";
import { createFakeRelay } from "../../../lib/gnus/mock/relay";
import WalletGate from "../../../sub-components/wallet/WalletGate";
import { relayLoader, renderWithSession } from "../../mocks/session";

expect.extend(toHaveNoViolations);

// axe waits on real timers; the pages here need fake ones only to get to the screen.
async function expectNoViolations(container) {
  jest.useRealTimers();
  try {
    expect(await axe(container)).toHaveNoViolations();
  } finally {
    jest.useFakeTimers();
  }
}

const tick = (ms) => act(() => jest.advanceTimersByTimeAsync(ms));

async function pairing(relayOptions = {}, options = {}) {
  const relay = createFakeRelay(relayOptions);
  const view = renderWithSession(<WalletGate>ready</WalletGate>, {
    provider: null,
    loadWalletConnect: relayLoader(relay),
    ...options,
  });
  await tick(3000);
  return { relay, ...view };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe("pairing screen", () => {
  test("shows an SVG code, copies the link, and still copies when the Clipboard API is missing", async () => {
    const { relay, container } = await pairing();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    expect(
      screen.getByText(/Copy the link, then in GeniusWallet open WalletConnect, choose “Enter URI Manually” and paste it\./),
    ).toBeInTheDocument();
    expect(container.querySelector("svg[aria-label='WalletConnect pairing code']")).not.toBeNull();
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await user.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith(relay.controls.proposals[0].uri);
    expect(await screen.findByText("Link copied")).toBeInTheDocument();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    document.execCommand = jest.fn(() => true);
    await user.click(screen.getByRole("button", { name: "Copy link" }));
    expect(document.execCommand).toHaveBeenCalledWith("copy");
  });

  test("an expired proposal gets a new, different code while the tab is visible", async () => {
    const { relay } = await pairing({ profile: "proposalExpires" });
    const first = relay.controls.proposals[0].uri;
    act(() => relay.controls.expirePending());
    await tick(0);
    expect(relay.controls.proposals).toHaveLength(2);
    expect(relay.controls.proposals[1].uri).not.toBe(first);
    expect(screen.getByRole("heading", { name: "Connect GeniusWallet" })).toBeInTheDocument();
  });

  test("while the tab is hidden no new code is made until it is visible again", async () => {
    let visible = false;
    const { relay, env } = await pairing({ profile: "proposalExpires" }, { isVisible: () => visible });
    act(() => relay.controls.expirePending());
    await tick(0);
    expect(relay.controls.proposals).toHaveLength(1);
    visible = true;
    act(() => env.win.dispatchEvent(new Event("visibilitychange")));
    await tick(0);
    expect(relay.controls.proposals).toHaveLength(2);
  });

  test("a declined pairing shows the wallet's words as text, cut at 200 characters, and Try again makes a new code", async () => {
    const { relay } = await pairing({ profile: "decline" });
    const hostile = `<img src=x onerror=alert(1)>${"a".repeat(300)}`;
    act(() => relay.controls.declinePending(hostile));
    await tick(0);
    expect(screen.getByRole("heading", { name: "GeniusWallet declined the connection." })).toBeInTheDocument();
    const shown = hostile.slice(0, 200);
    expect(screen.getByText(shown)).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    act(() => screen.getByRole("button", { name: "Try again" }).click());
    await tick(0);
    expect(relay.controls.proposals).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "Connect GeniusWallet" })).toBeInTheDocument();
  });
});

describe("the wrong wallet", () => {
  test("a wallet with no gnus method is refused as not GeniusWallet and its session is ended", async () => {
    const { relay } = await pairing({ profile: "notGenius" });
    act(() => relay.controls.approvePending());
    await tick(0);
    expect(screen.getByRole("heading", { name: "GeniusWallet required" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "The wallet you connected does not support this dashboard. Connect GeniusWallet, or update it if that is the wallet you used."
      )
    ).toBeInTheDocument();
    expect(relay.controls.disconnects).toHaveLength(1);
    expect(relay.controls.requests).toHaveLength(0);
  });

  test("a wallet with some gnus methods is asked to update, and its session is ended", async () => {
    const { relay } = await pairing({ profile: "oldGenius" });
    act(() => relay.controls.approvePending());
    await tick(0);
    expect(screen.getByRole("heading", { name: "Update GeniusWallet" })).toBeInTheDocument();
    expect(relay.controls.disconnects).toHaveLength(1);
  });

  test("every gnus method without the Amoy chain counts as old", async () => {
    const full = ["gnus_getAccounts", "gnus_estimate", "gnus_submitJob", "gnus_listJobs", "gnus_getJob", "gnus_getEarnings"];
    const namespaces = {
      eip155: {
        chains: ["eip155:1"],
        methods: full,
        events: ["gnus_accountsChanged", "gnus_networkChanged", "gnus_jobUpdated"],
        accounts: ["eip155:1:0xabc"],
      },
    };
    const { relay } = await pairing({ namespaces });
    act(() => relay.controls.approvePending());
    await tick(0);
    expect(screen.getByRole("heading", { name: "Update GeniusWallet" })).toBeInTheDocument();
  });
});

describe("opening the wallet app from the pairing screen", () => {
  const ANDROID_UA =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
  const IPHONE_UA =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
  const IPAD_REPORTING_MAC_UA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";

  // jsdom's own navigator is restored by giving the properties back their jsdom values.
  const setDevice = (userAgent, maxTouchPoints) => {
    Object.defineProperty(navigator, "userAgent", { configurable: true, value: userAgent });
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: maxTouchPoints });
  };

  afterEach(() => {
    setDevice("Mozilla/5.0 (linux) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/26.1.0", undefined);
  });

  test("an Android phone gets Open GeniusWallet above a secondary Copy link", async () => {
    setDevice(ANDROID_UA, 5);
    const { relay } = await pairing();
    const uri = relay.controls.proposals[0].uri;
    const open = screen.getByRole("link", { name: "Open GeniusWallet" });
    expect(open).toHaveAttribute("href", `geniuswallet://wc?uri=${encodeURIComponent(uri)}`);
    expect(open).toHaveClass("btn", "btn-primary");
    const copy = screen.getByRole("button", { name: "Copy link" });
    expect(copy).toHaveClass("btn", "border");
    expect(open.closest("p").nextElementSibling).toContainElement(copy);
    expect(
      screen.getByText(
        "Tap Open GeniusWallet, or copy the link and paste it in GeniusWallet under WalletConnect, “Enter URI Manually”.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Copy the link, then in GeniusWallet/)).toBeNull();
  });

  test("an iPhone gets the deep link too", async () => {
    setDevice(IPHONE_UA, 5);
    const { relay } = await pairing();
    expect(screen.getByRole("link", { name: "Open GeniusWallet" })).toHaveAttribute(
      "href",
      `geniuswallet://wc?uri=${encodeURIComponent(relay.controls.proposals[0].uri)}`,
    );
  });

  test("an iPad reporting desktop Safari is recognised by its touch points", async () => {
    setDevice(IPAD_REPORTING_MAC_UA, 5);
    await pairing();
    expect(screen.getByRole("link", { name: "Open GeniusWallet" })).toBeInTheDocument();
  });

  test("a desktop browser gets no deep link and Copy link stays primary", async () => {
    setDevice(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      0,
    );
    await pairing();
    expect(screen.queryByRole("link", { name: "Open GeniusWallet" })).toBeNull();
    expect(screen.getByRole("button", { name: "Copy link" })).toHaveClass("btn", "btn-primary");
    expect(screen.getByText(/Copy the link, then in GeniusWallet/)).toBeInTheDocument();
  });
});

describe("accessibility", () => {
  test("pairing, declined and both refusals have no axe violations", async () => {
    const pair = await pairing({ profile: "decline" });
    await expectNoViolations(pair.container);
    act(() => pair.relay.controls.declinePending("No thanks"));
    await tick(0);
    await expectNoViolations(pair.container);
    pair.unmount();
    const refused = await pairing({ profile: "notGenius" });
    act(() => refused.relay.controls.approvePending());
    await tick(0);
    await expectNoViolations(refused.container);
    refused.unmount();
    const old = await pairing({ profile: "oldGenius" });
    act(() => old.relay.controls.approvePending());
    await tick(0);
    await expectNoViolations(old.container);
  });
});
