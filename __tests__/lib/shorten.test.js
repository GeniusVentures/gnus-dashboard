const { shorten } = require("../../lib/shorten");

describe("shorten", () => {
  it("keeps 0x, the first four and the last four hex digits", () => {
    expect(shorten("0x" + "ab".repeat(32))).toBe("0xabab...abab");
    expect(shorten("0x" + "cd".repeat(20))).toBe("0xcdcd...cdcd");
  });
});
