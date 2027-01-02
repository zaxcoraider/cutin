import fhevmPlugin from '@fhevm/hardhat-plugin-v3';
import hardhatToolboxViemPlugin from '@nomicfoundation/hardhat-toolbox-viem';
import { configVariable, defineConfig } from 'hardhat/config';

/** Keystore names of the test wallets, in account order. */
export const WALLETS = [
  'CUTIN_DEPLOYER_KEY',
  'CUTIN_IDENTITY_SIGNER_KEY',
  'CUTIN_FIRM_KEY',
  'CUTIN_INTRODUCER_RIGHT_KEY',
  'CUTIN_INTRODUCER_WRONG_KEY',
  'CUTIN_CLIENT_KEY',
  'CUTIN_CLIENT_SECOND_WALLET_KEY',
  // Demo copy of the contract: see scripts/demo-run.ts.
  'CUTIN_DEMO_IDENTITY_SIGNER_KEY',
  'CUTIN_DEMO_FIRM_KEY',
  'CUTIN_DEMO_ANA_KEY',
  'CUTIN_DEMO_BEN_KEY',
  'CUTIN_DEMO_CLIENT_KEY',
  'CUTIN_DEMO_CLIENT_LOAD_KEY',
  'CUTIN_DEMO_CLIENT_LATE_KEY',
];
/** Keystore name of the website's permanent secret for company tags. */
export const TAG_SECRET = 'CUTIN_TAG_SECRET';
/** Keystore name of the seed that every pretend person's wallet in the live demo comes from. Test money only. */
export const DEMO_SEED = 'CUTIN_DEMO_SEED_2';
/** The seed of the first demo contract's wallets, only to get their test BNB back. */
export const OLD_DEMO_SEED = 'CUTIN_DEMO_SEED';
/** Keystore name of the wallet that gives new visitors test money. It holds only what we are ready to lose. */
export const HELPER = 'CUTIN_HELPER_KEY';
/** Keystore name of the wallet that compares names and pays everyone. It holds only what we are ready to lose. */
export const PAYOUT = 'CUTIN_PAYOUT_KEY';

const solc = {
  version: '0.8.27',
  settings: { evmVersion: 'cancun', optimizer: { enabled: true, runs: 200 } },
};

export default defineConfig({
  plugins: [hardhatToolboxViemPlugin, fhevmPlugin],
  // Tests and deployment use exactly the same compiler settings.
  solidity: { profiles: { default: solc, production: solc } },
  networks: {
    hardhatMainnet: {
      type: 'edr-simulated',
      chainType: 'l1',
    },
    localhost: {
      type: 'http',
      chainType: 'l1',
      chainId: 31337,
      url: 'http://127.0.0.1:8545',
    },
    bscTestnet: {
      type: 'http',
      chainType: 'l1',
      chainId: 97,
      url: 'https://bsc-testnet-dataseed.bnbchain.org',
      // Test wallets only. The keys live in Hardhat's encrypted keystore, never in this repository.
      // `npx hardhat run scripts/create-wallets.ts` creates them. The order matters: see scripts/testnet-run.ts.
      accounts: WALLETS.map((name) => configVariable(name)),
    },
  },
  // Sourcify needs no API key. BscScan does: `npx hardhat keystore set --dev ETHERSCAN_API_KEY`.
  verify: {
    etherscan: { apiKey: configVariable('ETHERSCAN_API_KEY') },
    blockscout: { enabled: false },
    sourcify: { enabled: true },
  },
});
