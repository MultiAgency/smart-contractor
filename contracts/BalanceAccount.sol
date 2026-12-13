// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IAgenticCommerce} from "./AgenticCommerce.sol";

interface IBalanceAccount {
    event Deposited(bytes32 indexed key, address indexed customer, uint64 amount);
    event Opened(bytes32 indexed key, address indexed customer, uint64 limit, uint64 start);
    event LimitSet(bytes32 indexed key, address indexed customer, uint64 limit);
    event Committed(bytes32 indexed key, address indexed customer, uint32 indexed job, uint256 jobId, address agent, uint64 fee, uint64 deadline);
    event Paid(bytes32 indexed key, address indexed customer, uint32 indexed job, uint256 jobId, uint64 fee);
    event GivenBack(bytes32 indexed key, address indexed customer, uint32 indexed job, uint64 fee);
    event Withdrawn(bytes32 indexed key, address indexed customer, uint64 amount);
    event ContractorChanged(address indexed previous, address indexed next);

    function depositWithAuthorization(address customer, bytes32 key, uint64 amount, uint256 salt, uint256 validAfter, uint256 validBefore, bytes calldata signature) external;
    function depositNonce(bytes32 key, uint256 salt) external view returns (bytes32);
    function open(address customer, bytes32 key, uint64 limit, uint64 start, uint256 validBefore, bytes calldata signature) external;
    function setLimit(address customer, bytes32 key, uint64 limit, uint256 validBefore, bytes calldata signature) external;
    function commit(address customer, bytes32 key, uint32 job, address agent, uint64 fee, uint64 deadline, string calldata description) external;
    function complete(address customer, bytes32 key, uint32 job, bytes32 reason) external;
    function giveBack(address customer, bytes32 key, uint32 job) external;
    function withdraw(address customer, bytes32 key, uint64 amount, uint256 validBefore, bytes calldata signature) external;
    function setContractor(address next) external;
}

interface IUsdc {
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function receiveWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes calldata signature) external;
}

interface IPaidIn {
    function paymentToken() external view returns (address);
}

contract BalanceAccount is IBalanceAccount {
    enum JobStatus { Unhired, Open, Paid, GivenBack }

    struct Balance {
        bool opened;
        uint64 start;
        uint64 limit;
        uint64 spent;
        uint64 deposited;
        uint64 held;
        uint64 committed;
        uint64 paid;
        uint64 withdrawn;
    }

    struct Job {
        uint256 jobId;
        JobStatus status;
        uint64 fee;
    }


    bytes32 private constant DOMAIN_TYPE = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant OPEN_TYPE = keccak256("Open(address customer,bytes32 key,uint64 limit,uint64 start,uint256 nonce,uint256 validBefore)");
    bytes32 private constant LIMIT_TYPE = keccak256("Limit(address customer,bytes32 key,uint64 limit,uint256 nonce,uint256 validBefore)");
    bytes32 private constant WITHDRAW_TYPE = keccak256("Withdraw(address customer,bytes32 key,uint64 amount,uint256 nonce,uint256 validBefore)");

    address public immutable usdc;
    address public immutable owner;
    address public contractor;
    IAgenticCommerce public immutable commerce;
    uint64 public immutable maxFeePerJob;
    uint64 public immutable maxCommitPerDay;
    uint64 public immutable window;
    uint64 public immutable grace;

    mapping(address => mapping(bytes32 => Balance)) public balances;
    mapping(address => mapping(bytes32 => mapping(uint32 => Job))) public jobs;
    mapping(address => uint256) public nonces;
    uint64 public commitDay;
    uint64 public committedThatDay;

    error BadConfig();
    error NotOwner();
    error NotContractor();
    error AlreadyOpened();
    error NotOpened();
    error BadStart();
    error ZeroAmount();
    error NoSuchJob();
    error JobTaken();
    error NoAgent();
    error FeeOverHeld();
    error FeeOverLimit();
    error FeeOverJobCap();
    error OverDayCap();
    error BadDeadline();
    error NotOpen();
    error NotDue();
    error OverHeld();
    error SignatureExpired();
    error BadSignature();
    error TransferFailed();

    constructor(address usdc_, address contractor_, address owner_, address commerce_, uint64 maxFeePerJob_, uint64 maxCommitPerDay_, uint64 window_, uint64 grace_) {
        if (usdc_ == address(0) || contractor_ == address(0) || owner_ == address(0) || commerce_ == address(0) || window_ == 0 || grace_ == 0 || maxFeePerJob_ == 0 || maxFeePerJob_ > maxCommitPerDay_) {
            revert BadConfig();
        }
        if (IPaidIn(commerce_).paymentToken() != usdc_) revert BadConfig();
        usdc = usdc_;
        contractor = contractor_;
        owner = owner_;
        commerce = IAgenticCommerce(commerce_);
        maxFeePerJob = maxFeePerJob_;
        maxCommitPerDay = maxCommitPerDay_;
        window = window_;
        grace = grace_;
        _call(abi.encodeCall(IUsdc.approve, (commerce_, type(uint256).max)));
        emit ContractorChanged(address(0), contractor_);
    }

    modifier onlyContractor() {
        if (msg.sender != contractor) revert NotContractor();
        _;
    }

    function setContractor(address next) external {
        if (msg.sender != owner) revert NotOwner();
        if (next == address(0)) revert BadConfig();
        emit ContractorChanged(contractor, next);
        contractor = next;
    }

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPE, keccak256("BalanceAccount"), keccak256("1"), block.chainid, address(this)));
    }

    function depositWithAuthorization(address customer, bytes32 key, uint64 amount, uint256 salt, uint256 validAfter, uint256 validBefore, bytes calldata signature) external {
        if (amount == 0) revert ZeroAmount();
        _deposited(customer, key, amount);
        _call(abi.encodeCall(IUsdc.receiveWithAuthorization, (customer, address(this), amount, validAfter, validBefore, depositNonce(key, salt), signature)));
    }

    function depositNonce(bytes32 key, uint256 salt) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), key, salt));
    }

    function open(address customer, bytes32 key, uint64 limit, uint64 start, uint256 validBefore, bytes calldata signature) external {
        if (balances[customer][key].opened) revert AlreadyOpened();
        if (start > block.timestamp) revert BadStart();
        _signed(customer, validBefore, abi.encode(OPEN_TYPE, customer, key, limit, start), signature);
        Balance storage b = balances[customer][key];
        b.opened = true;
        b.start = start;
        b.limit = limit;
        emit Opened(key, customer, limit, start);
    }

    function setLimit(address customer, bytes32 key, uint64 limit, uint256 validBefore, bytes calldata signature) external {
        Balance storage b = _opened(customer, key);
        _signed(customer, validBefore, abi.encode(LIMIT_TYPE, customer, key, limit), signature);
        b.limit = limit;
        emit LimitSet(key, customer, limit);
    }

    function commit(address customer, bytes32 key, uint32 job, address agent, uint64 fee, uint64 deadline, string calldata description) external onlyContractor {
        Balance storage b = _opened(customer, key);
        Job storage j = _job(customer, key, job);
        if (j.status != JobStatus.Unhired) revert JobTaken();
        if (agent == address(0)) revert NoAgent();
        if (fee == 0) revert ZeroAmount();
        if (fee > maxFeePerJob) revert FeeOverJobCap();
        if (fee > b.held) revert FeeOverHeld();
        if (b.spent + fee > b.limit) revert FeeOverLimit();
        if (deadline <= block.timestamp || deadline > b.start + window) revert BadDeadline();
        uint64 today = uint64(block.timestamp / 1 days);
        uint64 sameDay = commitDay == today ? committedThatDay : 0;
        if (sameDay + fee > maxCommitPerDay) revert OverDayCap();
        commitDay = today;
        committedThatDay = sameDay + fee;
        b.held -= fee;
        b.committed += fee;
        b.spent += fee;
        j.status = JobStatus.Open;
        j.fee = fee;
        uint256 jobId = commerce.createJob(agent, address(this), uint256(deadline) + grace, description, address(0));
        j.jobId = jobId;
        emit Committed(key, customer, job, jobId, agent, fee, deadline);
        commerce.setBudget(jobId, fee, "");
        commerce.fund(jobId, fee, "");
    }

    function complete(address customer, bytes32 key, uint32 job, bytes32 reason) external onlyContractor {
        Job storage j = _open(customer, key, job);
        Balance storage b = balances[customer][key];
        j.status = JobStatus.Paid;
        b.committed -= j.fee;
        b.paid += j.fee;
        emit Paid(key, customer, job, j.jobId, j.fee);
        commerce.complete(j.jobId, reason, "");
    }

    function giveBack(address customer, bytes32 key, uint32 job) external {
        Job storage j = _open(customer, key, job);
        Balance storage b = balances[customer][key];
        IAgenticCommerce.Job memory onChain = commerce.getJob(j.jobId);
        j.status = JobStatus.GivenBack;
        b.committed -= j.fee;
        b.held += j.fee;
        emit GivenBack(key, customer, job, j.fee);
        if (onChain.status != IAgenticCommerce.JobStatus.Expired) {
            if (block.timestamp < onChain.expiredAt) revert NotDue();
            commerce.claimRefund(j.jobId);
        }
    }

    function withdraw(address customer, bytes32 key, uint64 amount, uint256 validBefore, bytes calldata signature) external {
        if (amount == 0) revert ZeroAmount();
        if (amount > balances[customer][key].held) revert OverHeld();
        _signed(customer, validBefore, abi.encode(WITHDRAW_TYPE, customer, key, amount), signature);
        Balance storage b = balances[customer][key];
        b.held -= amount;
        b.withdrawn += amount;
        emit Withdrawn(key, customer, amount);
        _call(abi.encodeCall(IUsdc.transfer, (customer, amount)));
    }

    function _deposited(address customer, bytes32 key, uint64 amount) private {
        Balance storage b = balances[customer][key];
        b.deposited += amount;
        b.held += amount;
        emit Deposited(key, customer, amount);
    }

    function _opened(address customer, bytes32 key) private returns (Balance storage b) {
        b = balances[customer][key];
        if (!b.opened) revert NotOpened();
        if (block.timestamp >= b.start + window) {
            b.start += ((uint64(block.timestamp) - b.start) / window) * window;
            b.spent = 0;
        }
    }

    function _job(address customer, bytes32 key, uint32 job) private view returns (Job storage) {
        if (job == 0) revert NoSuchJob();
        return jobs[customer][key][job];
    }

    function _open(address customer, bytes32 key, uint32 job) private view returns (Job storage j) {
        j = _job(customer, key, job);
        if (j.status != JobStatus.Open) revert NotOpen();
    }

    function _signed(address customer, uint256 validBefore, bytes memory signedFor, bytes calldata signature) private {
        if (block.timestamp > validBefore) revert SignatureExpired();
        if (signature.length != 65) revert BadSignature();
        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        uint8 v = uint8(signature[64]);
        if (uint256(s) > 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0 || (v != 27 && v != 28)) revert BadSignature();
        bytes32 structHash = keccak256(bytes.concat(signedFor, abi.encode(nonces[customer], validBefore)));
        address signer = ecrecover(keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR(), structHash)), v, r, s);
        if (signer == address(0) || signer != customer) revert BadSignature();
        nonces[customer] += 1;
    }

    function _call(bytes memory data) private {
        (bool ok, bytes memory answer) = usdc.call(data);
        if (!ok || (answer.length != 0 && !abi.decode(answer, (bool)))) revert TransferFailed();
    }
}
