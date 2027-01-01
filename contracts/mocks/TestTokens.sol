// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {
    ERC7984ERC20Wrapper
} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";

/// Local tests only: stands in for USDCMock.
contract TestUSDC is ERC20("Test USDC", "tUSDC") {
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// Local tests only: stands in for cUSDCMock. The transfer code is OpenZeppelin's, unchanged.
/// `setBlocked` and `setPaused` copy two features of the live cUSDCMock.
contract TestConfidentialUSDC is ZamaBscConfig, ERC7984ERC20Wrapper {
    mapping(address => bool) public isBlocked;
    bool public isPaused;

    constructor(IERC20 usdc) ERC7984("Test Confidential USDC", "tcUSDC", "") ERC7984ERC20Wrapper(usdc) {}

    function setBlocked(address account, bool blocked) external {
        isBlocked[account] = blocked;
    }

    function setPaused(bool paused) external {
        isPaused = paused;
    }

    function _update(address from, address to, euint64 amount) internal override returns (euint64) {
        require(!isBlocked[from] && !isBlocked[to], "blocked");
        require(!isPaused, "paused");
        return super._update(from, to, amount);
    }
}
