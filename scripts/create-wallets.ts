// Creates the test wallets that do not exist yet and saves each key straight into Hardhat's encrypted keystore.
// Only addresses are printed. Existing keys are never replaced.
import hre from 'hardhat';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { WALLETS } from '../hardhat.config.js';

for (const key of WALLETS) {
  const secret = generatePrivateKey();
  // Answers the keystore's "enter the secret" question from memory, so the key never reaches the screen or a file.
  const handlers = { requestSecretInput: () => Promise.resolve(secret) };
  hre.hooks.registerHandlers('userInterruptions', handlers);
  process.exitCode = 0;
  await hre.tasks.getTask(['keystore', 'set']).run({ dev: true, force: false, key });
  hre.hooks.unregisterHandlers('userInterruptions', handlers);
  if (process.exitCode === 0) console.log(`  created ${privateKeyToAccount(secret).address}`);
}
process.exitCode = 0;
