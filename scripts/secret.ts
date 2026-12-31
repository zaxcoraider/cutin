import hre from 'hardhat';
import { configVariable } from 'hardhat/config';
import { type Hex, isHex, size } from 'viem';

/** Reads one 32-byte secret from Hardhat's encrypted keystore. Errors name it and never show it. */
export async function secret(name: string): Promise<Hex> {
  const value = await hre.hooks.runHandlerChain('configurationVariables', 'fetchValue', [configVariable(name)], () =>
    Promise.reject(new Error(`${name} is not in the keystore: run scripts/create-wallets.ts`)),
  );
  if (!isHex(value) || size(value) !== 32) throw new Error(`${name} is not valid`);
  return value;
}
