/**
 * Whether the browser can open the GeniusWallet app through a geniuswallet:// link.
 * Android, iPhone, iPad and iPod name themselves in the user agent; iPadOS 13+
 * reports desktop Safari, and only its touch points tell it apart from a Mac.
 */
export function canOpenWalletApp(userAgent: string, maxTouchPoints: number): boolean {
  if (/Android|iPhone|iPad|iPod/.test(userAgent)) {
    return true;
  }
  return /Macintosh/.test(userAgent) && maxTouchPoints > 1;
}
