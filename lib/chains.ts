/** The chains this dashboard knows, one entry each: the name the header shows and the prefix its payment links use. */
export const CHAINS: Readonly<Record<number, { name: string; txPrefix: string }>> = {
  1: { name: "Ethereum", txPrefix: "https://etherscan.io/tx/" },
  11155111: { name: "Sepolia testnet", txPrefix: "https://sepolia.etherscan.io/tx/" },
  137: { name: "Polygon", txPrefix: "https://polygonscan.com/tx/" },
  80002: { name: "Amoy testnet", txPrefix: "https://amoy.polygonscan.com/tx/" },
  56: { name: "BNB Chain", txPrefix: "https://bscscan.com/tx/" },
  97: { name: "BNB testnet", txPrefix: "https://testnet.bscscan.com/tx/" },
};

/** The chain's display name, or its number when the dashboard knows nothing about it. */
export function chainName(chainId: number | null): string {
  return chainId === null ? "unknown" : CHAINS[chainId]?.name ?? `chain ${chainId}`;
}
