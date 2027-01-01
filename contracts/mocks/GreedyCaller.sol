// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {FHE, euint128} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

interface IPayOut {
    function payOut(uint256 client) external;
}

/// Local tests only: uses up part of the transaction's Zama computing limit before it asks for a payout.
contract GreedyCaller is ZamaBscConfig {
    function burnThenPayOut(IPayOut cutIn, uint256 client, uint256 times) external {
        for (uint256 i = 0; i < times; i++) FHE.mul(FHE.asEuint128(uint128(i + 2)), FHE.asEuint128(3));
        cutIn.payOut(client);
    }
}
