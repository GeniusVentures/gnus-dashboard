import { canOpenWalletApp } from "../../lib/canOpenWalletApp";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const IPOD = "Mozilla/5.0 (iPod touch; CPU iPhone OS 16_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1";
const IPAD_OLD = "Mozilla/5.0 (iPad; CPU OS 12_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1.2 Mobile/15E148 Safari/604.1";
const IPAD_OS = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

describe("canOpenWalletApp", () => {
  test.each([
    ["an Android phone", ANDROID, 5],
    ["an iPhone", IPHONE, 5],
    ["an iPod touch", IPOD, 5],
    ["an iPad naming itself", IPAD_OLD, 5],
    ["an iPad reporting desktop Safari", IPAD_OS, 5],
  ])("%s can open the app", (_name, userAgent, maxTouchPoints) => {
    expect(canOpenWalletApp(userAgent, maxTouchPoints)).toBe(true);
  });

  test.each([
    ["a Windows desktop", WINDOWS, 0],
    ["a Mac with no touch points", MAC, 0],
    ["a Mac whose trackpad reports one touch point", MAC, 1],
    ["an empty user agent", "", 5],
  ])("%s cannot", (_name, userAgent, maxTouchPoints) => {
    expect(canOpenWalletApp(userAgent, maxTouchPoints)).toBe(false);
  });
});
