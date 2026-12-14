const { CHAINS } = require("../../lib/chains");
const { explorerTxUrl } = require("../../lib/explorer");

const HASH = "0x" + "ab".repeat(32);

describe("the one chain table", () => {
  it("names BNB testnet and links it", () => {
    expect(CHAINS[97]).toEqual({ name: "BNB testnet", txPrefix: "https://testnet.bscscan.com/tx/" });
    expect(explorerTxUrl(97, HASH)).toBe("https://testnet.bscscan.com/tx/" + HASH);
  });

  it("gives every chain a display name and a transaction prefix, keyed by number", () => {
    for (const [chainId, chain] of Object.entries(CHAINS)) {
      expect(Number(chainId)).toBeGreaterThan(0);
      expect(chain.name).toMatch(/^\S/);
      expect(chain.name).not.toMatch(/^chain /);
      expect(chain.txPrefix).toMatch(/^https:\/\/\S+\/tx\/$/);
    }
  });

  it("is the same set of chains the explorer links, and no other", () => {
    expect(Object.keys(CHAINS).map(Number).sort((a, b) => a - b)).toEqual([1, 56, 97, 137, 80002, 11155111]);
    for (const chainId of Object.keys(CHAINS)) {
      expect(explorerTxUrl(Number(chainId), HASH)).toBe(CHAINS[chainId].txPrefix + HASH);
    }
    expect(explorerTxUrl(5, HASH)).toBeNull();
  });
});
