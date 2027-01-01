// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {
    FHE,
    ebool,
    euint64,
    euint128,
    eaddress,
    externalEuint64,
    externalEuint128,
    externalEaddress
} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";

/// @title CutIn: introduce in secret, still get your cut.
/// @notice One firm per contract. An introducer seals a company's ID. When that company signs up, it names who introduced
///         it, encrypted. If both match, the introducer earns a fee from every payment made through this contract.
///         Sealing a correct guess is not enough: the client has to name you.
/// @dev    Chain: BNB Smart Chain testnet (97). Not audited. Test money only.
///
///         Rule for every line below: code never branches or reverts on an encrypted value. Every revert depends on
///         public data only, so neither a failure nor a success says anything about a secret.
contract CutIn is ZamaBscConfig, EIP712, ReentrancyGuard {
    struct Introduction {
        address owner;
        uint64 expiresAt; // the client must join by this time
        bool depositRefunded;
        euint128 companyId; // readable by nobody
    }

    struct Client {
        address wallet; // the wallet that joined; receives the cashback
        uint64 joinedAt;
        // Introductions `start` to `upTo - 1` count for this client: those before had expired when it joined, those
        // after were sealed too late. `checked` is the next one to compare.
        uint256 start;
        uint256 upTo;
        uint256 checked;
        // Payouts go around the list in order. `nextPayout` is whose turn it is. `payoutsLeft` is how many steps are left
        // after the last payment: one per introduction, and one for the cashback. Zero means that nothing is due.
        uint256 nextPayout;
        uint256 payoutsLeft;
        euint128 companyId; // readable by nobody
        eaddress introducer; // who the client says introduced it, or zero for nobody; readable by nobody
        ebool noWinner; // true until an introduction matches; readable by nobody
        euint64 unpaidFee; // readable by nobody
        euint64 unpaidCashback; // readable by `wallet`
    }

    uint256 private constant BPS = 10_000;
    /// @notice Most introductions one `check` call compares. A larger `max` is lowered, not refused.
    uint256 public constant MAX_CHECKS = 25;
    /// @notice Most introductions one `claimBatch` call pays. More would pass Zama's depth limit.
    uint256 public constant MAX_CLAIMS = 8;
    /// @notice Most expired introductions that one `join` skips. `advanceFirstLive` can skip more.
    uint256 public constant MAX_SKIPS = 100;
    bytes32 private constant JOIN_TYPEHASH =
        keccak256("Join(address client,bytes32 encryptedId,bytes32 companyTag,uint256 expiry)");

    IERC7984 public immutable token;
    address public immutable firm;
    address public immutable identitySigner;
    uint64 public immutable feeBps;
    uint64 public immutable cashbackBps;
    uint256 public immutable depositAmount;
    uint256 public immutable maxActivePerWallet;
    uint64 public immutable introductionLifetime;

    Introduction[] private _introductions;
    Client[] private _clients;
    euint64 private _unpaidFirm; // readable by `firm`
    /// @notice Every introduction before this one has expired. New clients start here.
    uint256 public firstLive;

    /// @dev client => introduction => "the client confirmed this one"; readable by the introduction's owner. A guesser
    ///      learns nothing from it: "no" is the same answer for a wrong company and for a client that named someone else.
    mapping(uint256 => mapping(uint256 => ebool)) private _won;
    /// @dev wallet => client number + 1 (0 means not a client)
    mapping(address => uint256) private _clientOf;
    mapping(address => mapping(uint256 => bool)) public linkOffered;
    mapping(bytes32 => bool) public companyTagUsed;
    /// @notice Introductions whose deposit has not been refunded yet, per wallet.
    mapping(address => uint256) public activeIntroductions;

    event Introduced(uint256 indexed introduction, address indexed owner, uint64 expiresAt);
    event Joined(uint256 indexed client, address indexed wallet, uint256 start, uint256 upTo);
    event FirstLiveAdvanced(uint256 firstLive);
    event Checked(uint256 indexed client, uint256 checked, uint256 upTo);
    event LinkOffered(uint256 indexed client, address indexed wallet);
    event LinkCancelled(uint256 indexed client, address indexed wallet);
    event Linked(uint256 indexed client, address indexed wallet);
    /// @dev `amount` is what really moved; an encrypted zero if the payer's balance was too low.
    event Paid(uint256 indexed client, address indexed payer, euint64 amount);
    /// @dev Emitted identically for winners and losers. `amount` is encrypted.
    event Claimed(uint256 indexed client, uint256 indexed introduction, address indexed owner, euint64 amount);
    event CashbackClaimed(uint256 indexed client, address indexed wallet, euint64 amount);
    /// @dev The token refused this wallet, which anyone can see there too. Its fee stays owed; see `claim`.
    event PayoutSkipped(uint256 indexed client, uint256 indexed introduction);
    event FirmWithdrawn(euint64 amount);
    event DepositRefunded(uint256 indexed introduction, address indexed owner);

    error BadSettings();
    error WrongDeposit();
    error TooManyIntroductions();
    error MissingProof();
    error SignatureExpired();
    error WrongSignature();
    error CompanyAlreadyJoined();
    error AlreadyClient();
    error UnknownClient();
    error UnknownIntroduction();
    error NotClientWallet();
    error NoLinkOffer();
    error StillChecking();
    error NotChecked();
    error NothingDue();
    error NotFirm();
    error NotIntroducer();
    error NotExpired();
    error AlreadyRefunded();
    error RefundFailed();

    constructor(
        IERC7984 token_,
        address firm_,
        address identitySigner_,
        uint64 feeBps_,
        uint64 cashbackBps_,
        uint256 depositAmount_,
        uint256 maxActivePerWallet_,
        uint64 introductionLifetime_
    ) EIP712("CutIn", "1") {
        if (
            address(token_).code.length == 0 ||
            firm_ == address(0) ||
            identitySigner_ == address(0) ||
            feeBps_ > BPS ||
            cashbackBps_ > BPS - feeBps_ ||
            maxActivePerWallet_ == 0 ||
            introductionLifetime_ == 0 ||
            introductionLifetime_ > 3650 days
        ) revert BadSettings();
        token = token_;
        firm = firm_;
        identitySigner = identitySigner_;
        feeBps = feeBps_;
        cashbackBps = cashbackBps_;
        depositAmount = depositAmount_;
        maxActivePerWallet = maxActivePerWallet_;
        introductionLifetime = introductionLifetime_;
    }

    // ------------------------------------------------------------------ introducer

    /// @notice Seal a company's ID. Send exactly `depositAmount` BNB; it can be taken back after expiry.
    function introduce(
        externalEuint128 encId,
        bytes calldata proof
    ) external payable returns (uint256 introduction) {
        if (msg.value != depositAmount) revert WrongDeposit();
        if (activeIntroductions[msg.sender] >= maxActivePerWallet) revert TooManyIntroductions();

        euint128 id = _importId(encId, proof);
        uint64 expiresAt = uint64(block.timestamp) + introductionLifetime;
        introduction = _introductions.length;
        activeIntroductions[msg.sender]++;
        _introductions.push(Introduction(msg.sender, expiresAt, false, id));
        emit Introduced(introduction, msg.sender, expiresAt);
    }

    /// @notice Take back the deposit once the introduction has expired. Winning or losing makes no difference.
    function refundDeposit(uint256 introduction) external nonReentrant {
        Introduction storage intro = _introduction(introduction);
        if (msg.sender != intro.owner) revert NotIntroducer();
        if (block.timestamp <= intro.expiresAt) revert NotExpired();
        if (intro.depositRefunded) revert AlreadyRefunded();

        intro.depositRefunded = true;
        activeIntroductions[msg.sender]--;
        emit DepositRefunded(introduction, msg.sender);
        (bool ok, ) = msg.sender.call{value: depositAmount}("");
        if (!ok) revert RefundFailed();
    }

    // ------------------------------------------------------------------ client

    /// @notice Sign up. The identity server checks the company's website, encrypts the ID for this wallet and signs it.
    /// @param encIntroducer The wallet that introduced this company, or the zero address for nobody. Encrypted in the
    ///        client's browser, so the identity server never sees it. It can't be changed later.
    /// @param companyTag HMAC(server secret, normalized domain). Public, so it must never be a plain hash.
    function join(
        externalEuint128 encId,
        bytes calldata proof,
        externalEaddress encIntroducer,
        bytes calldata introducerProof,
        bytes32 companyTag,
        uint256 expiry,
        bytes calldata signature
    ) external returns (uint256 client) {
        if (block.timestamp > expiry) revert SignatureExpired();
        if (_clientOf[msg.sender] != 0) revert AlreadyClient();
        if (companyTagUsed[companyTag]) revert CompanyAlreadyJoined();
        bytes32 structHash = keccak256(
            abi.encode(JOIN_TYPEHASH, msg.sender, externalEuint128.unwrap(encId), companyTag, expiry)
        );
        if (ECDSA.recoverCalldata(_hashTypedDataV4(structHash), signature) != identitySigner) revert WrongSignature();

        companyTagUsed[companyTag] = true;
        client = _clients.length;
        _clientOf[msg.sender] = client + 1;

        Client storage c = _clients.push();
        c.wallet = msg.sender;
        c.joinedAt = uint64(block.timestamp);
        _skipExpired(MAX_SKIPS);
        c.start = firstLive;
        c.checked = firstLive;
        c.nextPayout = firstLive;
        c.upTo = _introductions.length;
        c.companyId = _importId(encId, proof);
        if (introducerProof.length == 0) revert MissingProof();
        c.introducer = FHE.allowThis(FHE.fromExternal(encIntroducer, introducerProof));
        c.noWinner = FHE.allowThis(FHE.asEbool(true));
        c.unpaidFee = FHE.allowThis(FHE.asEuint64(0));
        c.unpaidCashback = FHE.allow(FHE.allowThis(FHE.asEuint64(0)), msg.sender);
        emit Joined(client, msg.sender, c.start, c.upTo);
    }

    /// @notice Step 1 of 2: the client's main wallet offers to add another wallet.
    function linkWallet(address wallet) external {
        uint256 client = _callerClient();
        if (_clients[client].wallet != msg.sender) revert NotClientWallet();
        if (_clientOf[wallet] != 0) revert AlreadyClient();
        linkOffered[wallet][client] = true;
        emit LinkOffered(client, wallet);
    }

    /// @notice Take back an offer that has not been accepted yet. An accepted link stays.
    function cancelLink(address wallet) external {
        uint256 client = _callerClient();
        if (_clients[client].wallet != msg.sender) revert NotClientWallet();
        if (!linkOffered[wallet][client]) revert NoLinkOffer();
        delete linkOffered[wallet][client];
        emit LinkCancelled(client, wallet);
    }

    /// @notice Step 2 of 2: the other wallet agrees. Its payments then count for that client.
    function acceptLink(uint256 client) external {
        if (!linkOffered[msg.sender][client]) revert NoLinkOffer();
        if (_clientOf[msg.sender] != 0) revert AlreadyClient();
        delete linkOffered[msg.sender][client];
        _clientOf[msg.sender] = client + 1;
        emit Linked(client, msg.sender);
    }

    /// @notice Pay the firm. First approve this contract with `token.setOperator(cutIn, soon)`.
    /// @dev    A payer who is short moves an encrypted zero; everything below is then zero as well.
    function pay(externalEuint64 encAmount, bytes calldata proof) external nonReentrant {
        uint256 client = _callerClient();
        Client storage c = _clients[client];
        if (c.checked != c.upTo) revert StillChecking();
        if (proof.length == 0) revert MissingProof();

        euint64 requested = FHE.fromExternal(encAmount, proof);
        FHE.allowTransient(requested, address(token));
        euint64 amount = token.confidentialTransferFrom(msg.sender, address(this), requested);

        // mulDiv multiplies at a wider width, so no amount can overflow. Rounding dust goes to the firm.
        euint64 zero = FHE.asEuint64(0);
        euint64 fee = FHE.select(c.noWinner, zero, FHE.mulDiv(amount, feeBps, uint64(BPS)));
        euint64 cashback = FHE.select(c.noWinner, zero, FHE.mulDiv(amount, cashbackBps, uint64(BPS)));
        euint64 firmShare = FHE.sub(amount, FHE.add(fee, cashback));

        c.unpaidFee = FHE.allowThis(FHE.add(c.unpaidFee, fee));
        c.unpaidCashback = FHE.allow(FHE.allowThis(FHE.add(c.unpaidCashback, cashback)), c.wallet);
        _unpaidFirm = FHE.allow(FHE.allowThis(FHE.add(_unpaidFirm, firmShare)), firm);
        // A new payment never sends the turn back to the start, so nobody at the end of the list can be kept waiting.
        c.payoutsLeft = c.checked - c.start + 1;
        emit Paid(client, msg.sender, amount);
    }

    // ------------------------------------------------------------------ anyone

    /// @notice Move `firstLive` past up to `max` expired introductions, so new clients need not check them.
    /// @dev    The lifetime is fixed, so expiry times never decrease along the list: the first live introduction
    ///         ends the walk and none behind it can have expired.
    function advanceFirstLive(uint256 max) external {
        _skipExpired(max);
    }

    function _skipExpired(uint256 max) private {
        uint256 i = firstLive;
        uint256 left = _introductions.length - i;
        uint256 end = i + (max < left ? max : left);
        while (i < end && _introductions[i].expiresAt < block.timestamp) i++;
        if (i == firstLive) return;
        firstLive = i;
        emit FirstLiveAdvanced(i);
    }

    /// @notice Compare the client with its next `max` introductions (at most MAX_CHECKS). Repeat until done.
    /// @dev    Expired introductions (public) skip the comparison and are stored as an encrypted "no".
    function check(uint256 client, uint256 max) external {
        if (max > MAX_CHECKS) max = MAX_CHECKS;
        Client storage c = _client(client);
        uint256 i = c.checked;
        uint256 left = c.upTo - i;
        uint256 end = i + (max < left ? max : left);
        ebool noWinner = c.noWinner;

        eaddress introducer = c.introducer;
        for (; i < end; i++) {
            Introduction storage intro = _introductions[i];
            ebool hit;
            if (intro.expiresAt < c.joinedAt) {
                hit = FHE.asEbool(false);
            } else {
                ebool isNamed = FHE.and(FHE.eq(intro.companyId, c.companyId), FHE.eq(introducer, intro.owner));
                hit = FHE.and(isNamed, noWinner); // one introducer may have sealed the same company twice
                noWinner = FHE.and(noWinner, FHE.not(hit));
            }
            _won[client][i] = FHE.allow(FHE.allowThis(hit), intro.owner);
        }
        c.noWinner = FHE.allowThis(noWinner);
        c.checked = end;
        emit Checked(client, end, c.upTo);
    }

    /// @notice Pay out the next up to MAX_CLAIMS introductions of a client, winners and losers alike, and its cashback at
    ///         the end. Repeat until `payoutOf` says that nothing is left. Anyone can call it and nobody can choose who is
    ///         paid, so a call gives no hint about who won.
    /// @dev    A wallet that the token refuses is skipped, so it cannot stop the others. See `_payNext`.
    function payOut(uint256 client) external nonReentrant {
        Client storage c = _client(client);
        uint256 left = c.payoutsLeft;
        if (left == 0) revert NothingDue();
        uint256 i = c.nextPayout;
        for (uint256 n = 0; n < MAX_CLAIMS && left > 1; n++) {
            _payNext(c, client, i);
            if (++i == c.checked) i = c.start;
            left--;
        }
        if (left == 1) {
            _payCashback(c, client);
            left = 0;
        }
        c.nextPayout = i;
        c.payoutsLeft = left;
    }

    /// @notice Pay out one introduction. Anyone can call it; the money always goes to the introduction's owner. Prefer
    ///         `payOut`: claiming only for yourself is a hint that you won.
    ///         Non-winners receive an encrypted zero, with the same steps and events as a winner.
    function claim(uint256 client, uint256 introduction) external nonReentrant {
        Client storage c = _client(client);
        if (introduction < c.start || introduction >= c.checked) revert NotChecked();
        _claim(c, client, introduction);
    }

    /// @notice Pay out up to `max` introductions in a row, starting at `from`, winners and losers together
    ///         (at most MAX_CLAIMS).
    /// @dev    Takes a range, not a list, so the caller does not reveal a choice.
    function claimBatch(uint256 client, uint256 from, uint256 max) external nonReentrant {
        if (max > MAX_CLAIMS) max = MAX_CLAIMS;
        Client storage c = _client(client);
        uint256 checked = c.checked;
        if (from < c.start || from >= checked) revert NotChecked();
        uint256 left = checked - from;
        uint256 end = from + (max < left ? max : left);
        for (uint256 i = from; i < end; i++) _claim(c, client, i);
    }

    /// @notice Pay out a client's cashback. Anyone can call it; the money always goes to the client's main wallet.
    function claimCashback(uint256 client) external nonReentrant {
        _payCashback(_client(client), client);
    }

    function _payCashback(Client storage c, uint256 client) private {
        euint64 unpaid = c.unpaidCashback;
        euint64 sent = _send(c.wallet, unpaid);
        c.unpaidCashback = FHE.allow(FHE.allowThis(FHE.sub(unpaid, sent)), c.wallet);
        emit CashbackClaimed(client, c.wallet, sent);
    }

    // ------------------------------------------------------------------ firm

    /// @notice Send the firm everything it is owed.
    function firmWithdraw() external nonReentrant {
        if (msg.sender != firm) revert NotFirm();
        euint64 unpaid = FHE.isInitialized(_unpaidFirm) ? _unpaidFirm : FHE.asEuint64(0);
        euint64 sent = _send(firm, unpaid);
        _unpaidFirm = FHE.allow(FHE.allowThis(FHE.sub(unpaid, sent)), firm);
        emit FirmWithdrawn(sent);
    }

    // ------------------------------------------------------------------ views

    function introductionCount() external view returns (uint256) {
        return _introductions.length;
    }

    function clientCount() external view returns (uint256) {
        return _clients.length;
    }

    function introductionInfo(
        uint256 introduction
    ) external view returns (address owner, uint64 expiresAt, bool depositRefunded) {
        Introduction storage intro = _introduction(introduction);
        return (intro.owner, intro.expiresAt, intro.depositRefunded);
    }

    function clientInfo(
        uint256 client
    ) external view returns (address wallet, uint64 joinedAt, uint256 start, uint256 upTo, uint256 checked) {
        Client storage c = _client(client);
        return (c.wallet, c.joinedAt, c.start, c.upTo, c.checked);
    }

    /// @notice Whose turn it is, and how many steps are left. Zero steps: everybody was paid out after the last payment.
    function payoutOf(uint256 client) external view returns (uint256 next, uint256 left) {
        Client storage c = _client(client);
        return (c.nextPayout, c.payoutsLeft);
    }

    /// @notice The client a wallet belongs to. Reverts if none.
    function clientOf(address wallet) external view returns (uint256) {
        uint256 n = _clientOf[wallet];
        if (n == 0) revert UnknownClient();
        return n - 1;
    }

    /// @notice Encrypted "the client confirmed me". Only that introduction's owner can decrypt it.
    function confirmedOf(uint256 client, uint256 introduction) external view returns (ebool) {
        return _won[client][introduction];
    }

    /// @notice Encrypted. Only the client's main wallet can decrypt it.
    function unpaidCashbackOf(uint256 client) external view returns (euint64) {
        return _client(client).unpaidCashback;
    }

    /// @notice Encrypted. Only the firm can decrypt it.
    function unpaidFirm() external view returns (euint64) {
        return _unpaidFirm;
    }

    // ------------------------------------------------------------------ internal

    /// @dev Must run the same steps whether or not the introduction won. The debt drops only by what really moved,
    ///      so a loser's claim (zero moved) leaves the winner's money untouched. That needs the token's answer, so
    ///      the record is written after the transfer; every function that touches it is `nonReentrant`.
    function _claim(Client storage c, uint256 client, uint256 introduction) private {
        address owner = _introductions[introduction].owner;
        _settle(c, client, introduction, owner, _send(owner, _owed(c, client, introduction)));
    }

    /// @dev The same as `_claim`, but a wallet that the token refuses does not stop the list.
    function _payNext(Client storage c, uint256 client, uint256 introduction) private {
        address owner = _introductions[introduction].owner;
        euint64 payout = _owed(c, client, introduction);
        FHE.allowTransient(payout, address(token));
        try token.confidentialTransfer(owner, payout) returns (euint64 sent) {
            _settle(c, client, introduction, owner, sent);
        } catch {
            // Was it really about this wallet? The same transfer to this contract itself changes nothing and costs the
            // same. If the token is paused, or the caller left too little gas or too little of Zama's computing limit,
            // it fails too, and with it the whole call. So nobody can make us skip a wallet that could be paid.
            _send(address(this), payout);
            emit PayoutSkipped(client, introduction);
        }
    }

    function _owed(Client storage c, uint256 client, uint256 introduction) private returns (euint64) {
        return FHE.select(_won[client][introduction], c.unpaidFee, FHE.asEuint64(0));
    }

    function _settle(Client storage c, uint256 client, uint256 introduction, address owner, euint64 sent) private {
        c.unpaidFee = FHE.allowThis(FHE.sub(c.unpaidFee, sent));
        emit Claimed(client, introduction, owner, sent);
    }

    /// @dev Returns what the token really moved, never what was asked for.
    function _send(address to, euint64 amount) private returns (euint64 sent) {
        FHE.allowTransient(amount, address(token));
        return token.confidentialTransfer(to, amount);
    }

    /// @dev An empty proof would let the caller pass in an existing encrypted value, so it is refused.
    function _importId(externalEuint128 encId, bytes calldata proof) private returns (euint128 id) {
        if (proof.length == 0) revert MissingProof();
        id = FHE.fromExternal(encId, proof);
        FHE.allowThis(id);
    }

    function _callerClient() private view returns (uint256) {
        uint256 n = _clientOf[msg.sender];
        if (n == 0) revert UnknownClient();
        return n - 1;
    }

    function _client(uint256 client) private view returns (Client storage) {
        if (client >= _clients.length) revert UnknownClient();
        return _clients[client];
    }

    function _introduction(uint256 introduction) private view returns (Introduction storage) {
        if (introduction >= _introductions.length) revert UnknownIntroduction();
        return _introductions[introduction];
    }
}
