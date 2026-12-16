// The proposal still offers every gnus method; a session is judged only on what the page needs today.
const { classifyNamespaces } = require("../../../lib/gnus/transport/walletconnect");

const CHAIN = "eip155:80002";
// The lists a wallet must have, pinned one by one: they grow only when someone edits them on purpose.
const NEEDED_METHODS = [
  "gnus_getAccounts",
  "gnus_estimate",
  "gnus_submitJob",
  "gnus_listJobs",
  "gnus_getJob",
  "gnus_getEarnings",
];
const NEEDED_EVENTS = ["gnus_accountsChanged", "gnus_networkChanged", "gnus_jobUpdated"];

const sessionOf = (namespace) => ({ topic: "t1", expiry: 1, namespaces: { eip155: namespace } });

const approving = (overrides = {}) =>
  sessionOf({ chains: [CHAIN], methods: [...NEEDED_METHODS], events: [...NEEDED_EVENTS], accounts: [], ...overrides });

describe("classifyNamespaces", () => {
  test("a wallet that approved exactly the needed methods and events on the Amoy chain is ok", () => {
    expect(classifyNamespaces(approving())).toBe("ok");
  });

  test("the Amoy account alone, without a chains list, is still on the chain", () => {
    expect(classifyNamespaces(approving({ chains: undefined, accounts: [`${CHAIN}:0x${"b2".repeat(20)}`] }))).toBe("ok");
  });

  test("a method or event the page did not ask for changes nothing", () => {
    expect(classifyNamespaces(approving({ methods: [...NEEDED_METHODS, "gnus_getPaymentProof"] }))).toBe("ok");
  });

  test.each(NEEDED_METHODS)("a wallet without %s is too old", (missing) => {
    expect(classifyNamespaces(approving({ methods: NEEDED_METHODS.filter((m) => m !== missing) }))).toBe("oldGenius");
  });

  test.each(NEEDED_EVENTS)("a wallet without the %s event is too old", (missing) => {
    expect(classifyNamespaces(approving({ events: NEEDED_EVENTS.filter((e) => e !== missing) }))).toBe("oldGenius");
  });

  test("a wallet that approved no gnus method is not GeniusWallet", () => {
    expect(classifyNamespaces(approving({ methods: ["eth_sendTransaction", "personal_sign"] }))).toBe("notGenius");
    expect(classifyNamespaces(sessionOf(undefined))).toBe("notGenius");
    expect(classifyNamespaces({ topic: "t1", expiry: 1, namespaces: {} })).toBe("notGenius");
  });

  test("a wallet off the Amoy chain is too old", () => {
    expect(classifyNamespaces(approving({ chains: ["eip155:1"], accounts: ["eip155:1:0x" + "b2".repeat(20)] }))).toBe(
      "oldGenius",
    );
  });

  // The finding itself: a method added to the schema is offered next time, but every wallet already paired still works.
  describe("after a new gnus method is added to the schema", () => {
    let classifyWithNewMethod;
    beforeAll(() => {
      jest.resetModules();
      const schema = require("../../../lib/gnus/schema");
      schema.METHODS.getPaymentProof = "gnus_getPaymentProof";
      ({ classifyNamespaces: classifyWithNewMethod } = require("../../../lib/gnus/transport/walletconnect"));
    });

    test("a wallet that lacks the new method is still ok", () => {
      expect(classifyWithNewMethod(approving())).toBe("ok");
    });

    test("a wallet that has only the new method cannot serve the page", () => {
      expect(classifyWithNewMethod(approving({ methods: ["gnus_getPaymentProof"] }))).toBe("oldGenius");
    });
  });
});
