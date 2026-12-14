import { CHAINS } from "./chains";

/** The chains GeniusWallet links to for a transaction; any other chain gets no link. */
export function explorerTxUrl(chainId: number | null, txHash: string): string | null {
  return chainId !== null && Object.hasOwn(CHAINS, chainId) ? CHAINS[chainId].txPrefix + txHash : null;
}
