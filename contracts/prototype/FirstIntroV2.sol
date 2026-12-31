// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;
import {FHE, ebool, euint64, euint128, externalEuint64, externalEuint128} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
/// FEASIBILITY SPIKE for BNB Smart Chain testnet (97). Not production code: records amounts, moves no tokens.
/// Matches the client's IDENTITY once at sign-up, so any linked wallet counts and each payment has a fixed cost.
/// Identity checking (that the sealed id really belongs to the client) is NOT done here.
contract FirstIntroV2 is ZamaMultiChainConfig {
    struct Intro { address by; euint128 id; }
    struct Client { euint128 id; uint256 upTo; uint256 checked; ebool open; euint64 fees; euint64 cashback; euint64 firmNet; }
    uint64 public immutable feeBps; uint64 public immutable backBps; address public immutable firm;
    Intro[] private intros; Client[] private clients; mapping(address => uint256) public clientOf; // index + 1
    mapping(uint256 => mapping(uint256 => ebool)) private hit; mapping(uint256 => mapping(uint256 => euint64)) private claimed;
    constructor(uint64 f, uint64 b) { feeBps = f; backBps = b; firm = msg.sender; }
    function register(externalEuint128 x, bytes calldata p) external { euint128 id = FHE.fromExternal(x, p); FHE.allowThis(id); intros.push(Intro(msg.sender, id)); }
    /// Only introductions sealed before sign-up count.
    function join(externalEuint128 x, bytes calldata p) external {
        require(clientOf[msg.sender] == 0); Client storage c = clients.push(); clientOf[msg.sender] = clients.length;
        c.id = FHE.fromExternal(x, p); c.upTo = intros.length; c.open = FHE.asEbool(true); c.fees = FHE.asEuint64(0); c.cashback = FHE.asEuint64(0); c.firmNet = FHE.asEuint64(0);
        FHE.allowThis(c.id); FHE.allowThis(c.open); FHE.allowThis(c.fees); FHE.allowThis(c.cashback); FHE.allowThis(c.firmNet);
    }
    function linkWallet(address w) external { require(clientOf[msg.sender] != 0 && clientOf[w] == 0); clientOf[w] = clientOf[msg.sender]; } // real version: w must agree
    /// Can be called again and again, so the list can be any length.
    function check(uint256 k, uint256 max) external {
        Client storage c = clients[k]; uint256 end = c.checked + max; if (end > c.upTo) end = c.upTo; ebool open = c.open;
        for (uint256 i = c.checked; i < end; i++) { ebool h = FHE.and(FHE.eq(intros[i].id, c.id), open); open = FHE.and(open, FHE.not(h)); hit[k][i] = h; FHE.allowThis(h); }
        c.open = open; FHE.allowThis(open); c.checked = end;
    }
    function pay(externalEuint64 a, bytes calldata p) external {
        uint256 k = clientOf[msg.sender]; require(k != 0); Client storage c = clients[--k]; require(c.checked == c.upTo);
        euint64 amt = FHE.fromExternal(a, p); euint64 zero = FHE.asEuint64(0);
        euint64 fee = FHE.select(c.open, zero, FHE.div(FHE.mul(amt, feeBps), 10_000)); euint64 back = FHE.select(c.open, zero, FHE.div(FHE.mul(amt, backBps), 10_000));
        c.fees = FHE.add(c.fees, fee); c.cashback = FHE.add(c.cashback, back); c.firmNet = FHE.add(c.firmNet, FHE.sub(FHE.sub(amt, fee), back));
        FHE.allowThis(c.fees); FHE.allowThis(c.cashback); FHE.allow(c.cashback, msg.sender); FHE.allowThis(c.firmNet); FHE.allow(c.firmNet, firm);
    }
    /// Anyone who registered can claim; a non-winner simply receives an encrypted zero.
    function claim(uint256 k, uint256 i) external { require(intros[i].by == msg.sender && i < clients[k].checked);
        euint64 t = FHE.select(hit[k][i], clients[k].fees, FHE.asEuint64(0)); claimed[k][i] = t; FHE.allowThis(t); FHE.allow(t, msg.sender); }
    function claimedOf(uint256 k, uint256 i) external view returns (euint64) { return claimed[k][i]; }
    function cashbackOf(uint256 k) external view returns (euint64) { return clients[k].cashback; }
    function firmNetOf(uint256 k) external view returns (euint64) { return clients[k].firmNet; }
}
