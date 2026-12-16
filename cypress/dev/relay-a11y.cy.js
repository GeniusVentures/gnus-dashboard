// Manual check of the WalletConnect screens on the dev server, which is the only place the fake relay exists.
//   NEXT_PUBLIC_GNUS_MOCK=1 yarn dev
//   yarn cy:run --config baseUrl=http://127.0.0.1:3000,specPattern=cypress/dev/relay-a11y.cy.js
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
// The design pass made the dashboard dark-only: #07090a under any color-scheme
// preference (no prefers-color-scheme media queries exist). Both emulations
// must render that same page; axe still runs under both preferences so a media
// query that ever returns is checked too.
const SCHEMES = [
  { name: "light", background: "rgb(7, 9, 10)" },
  { name: "dark", background: "rgb(7, 9, 10)" },
];
const SLOW = { timeout: 30000 };

const emulate = (scheme) =>
  Cypress.automation("remote:debugger:protocol", {
    command: "Emulation.setEmulatedMedia",
    params: { features: [{ name: "prefers-color-scheme", value: scheme }] },
  });

function expectNoViolations() {
  cy.task("axeSource", null, { log: false }).then((source) => {
    cy.window({ log: false })
      .then((win) => {
        win.eval(source);
        return win.axe.run(win.document, { runOnly: { type: "tag", values: TAGS } });
      })
      .then(({ violations }) => {
        const report = violations.map((v) => `${v.id} (${v.impact}): ${v.help} -> ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
        expect(report, report.join("\n")).to.deep.equal([]);
      });
  });
}

const STATES = [
  ["pairing", "proposalExpires", () => cy.get("svg[aria-label='WalletConnect pairing code']", SLOW)],
  ["declined", "decline", () => cy.contains("h1", "GeniusWallet declined the connection.", SLOW)],
  ["not GeniusWallet", "notGenius", () => cy.contains("The wallet you connected does not support this dashboard.", SLOW)],
  ["old GeniusWallet", "oldGenius", () => cy.contains("h1", "Update GeniusWallet", SLOW)],
  ["Wallet offline", "offline", () => cy.contains("h1", "Wallet offline", SLOW)],
  ["connected with Disconnect", "approve", () => cy.contains("button", "Disconnect", SLOW)],
  ["Disconnected", "walletEnds", () => cy.contains("h1", "Disconnected", SLOW)],
];

SCHEMES.forEach(({ name, background }) => {
  describe(`WalletConnect screens, ${name} scheme`, () => {
    STATES.forEach(([state, profile, reach]) => {
      it(`${state} has no WCAG 2.1 A or AA violations`, () => {
        cy.then(() => emulate(name));
        cy.visit(`/?gnusWc=${profile}`);
        reach();
        cy.get("body").should("have.css", "background-color", background);
        expectNoViolations();
      });
    });
  });
});

// The pairing screen offers a geniuswallet:// deep link only where the browser can open the wallet app.
const PHONE_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const FAKE_URI = "wc:fakeproposal1@2?relay-protocol=irn&symKey=fakekey";

describe("the pairing deep link", () => {
  it("a phone user agent gets Open GeniusWallet with the encoded uri", () => {
    cy.visit("/?gnusWc=proposalExpires", {
      onBeforeLoad(win) {
        Object.defineProperty(win.navigator, "userAgent", { configurable: true, value: PHONE_UA });
      },
    });
    cy.contains("a", "Open GeniusWallet", SLOW)
      .should("have.attr", "href", `geniuswallet://wc?uri=${encodeURIComponent(FAKE_URI)}`)
      .and("have.class", "btn-primary");
    cy.contains("button", "Copy link").should("not.have.class", "btn-primary");
  });

  it("a desktop user agent gets no deep link", () => {
    cy.visit("/?gnusWc=proposalExpires");
    cy.get("svg[aria-label='WalletConnect pairing code']", SLOW);
    cy.contains("a", "Open GeniusWallet").should("not.exist");
    cy.contains("button", "Copy link").should("have.class", "btn-primary");
  });
});
