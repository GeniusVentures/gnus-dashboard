// 0x + the first 4 and last 4 hex digits.
export const shorten = (address: string): string => `${address.slice(0, 6)}...${address.slice(-4)}`;
