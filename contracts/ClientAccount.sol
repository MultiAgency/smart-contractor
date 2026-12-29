// SPDX-License-Identifier: MIT
pragma solidity 0.9.0;

import {IAgenticCommerce} from "./AgenticCommerce.sol";

interface IClientAccount {
    event Funded(bytes32 indexed budgetKey, address indexed customer, uint64 amount, uint64 periodEnd);
    event Committed(bytes32 indexed budgetKey, address indexed customer, uint32 indexed job, uint256 jobId, address agent, uint64 fee, uint64 deadline);
    event Released(bytes32 indexed budgetKey, address indexed customer, uint32 indexed job, uint256 jobId, uint64 fee);
    event Refunded(bytes32 indexed budgetKey, uint32 job, address indexed customer, uint64 amount);
    event Stopped(bytes32 indexed budgetKey, address indexed customer);
    event Closed(bytes32 indexed budgetKey, address indexed customer);
    event ContractorChanged(address indexed previous, address indexed next);

    function fundWithAuthorization(address customer, bytes32 budgetKey, uint64 amount, uint64 periodEnd, uint256 validAfter, uint256 validBefore, bytes calldata signature) external;
    function fundingNonce(bytes32 budgetKey, uint64 periodEnd) external view returns (bytes32);
    function commit(address customer, bytes32 budgetKey, uint32 job, address agent, uint64 fee, uint64 deadline, string calldata description) external;
    function complete(address customer, bytes32 budgetKey, uint32 job, bytes32 reason) external;
    function reject(address customer, bytes32 budgetKey, uint32 job, bytes32 reason) external;
    function settle(address customer, bytes32 budgetKey, uint32 job) external;
    function stop(bytes32 budgetKey) external;
    function close(address customer, bytes32 budgetKey) external;
    function refundUncommitted(address customer, bytes32 budgetKey) external;
    function setContractor(address next) external;
}

interface IERC20 {
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function receiveWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes calldata signature) external;
}

contract ClientAccount is IClientAccount {
    enum Status { Unfunded, Active, Stopped, Closed, Ended }
    enum JobStatus { Unhired, Committed, Released, Refunded }

    struct Budget {
        Status status;
        uint64 periodEnd;
        uint64 funded;
        uint64 uncommitted;
        uint64 committed;
        uint64 released;
        uint64 refunded;
    }

    struct Job {
        uint256 jobId;
        JobStatus status;
        uint64 fee;
    }

    uint256 public constant GRACE = 3 days;

    address public immutable usdc;
    address public immutable owner;
    address public contractor;
    IAgenticCommerce public immutable commerce;
    uint64 public immutable maxFeePerJob;
    uint64 public immutable maxCommitPerDay;

    mapping(address => mapping(bytes32 => Budget)) public budgets;
    mapping(address => mapping(bytes32 => mapping(uint32 => Job))) public jobs;
    uint64 public commitDay;
    uint64 public committedThatDay;

    error BadConfig();
    error NotOwner();
    error NotContractor();
    error AlreadyFunded();
    error NotActive();
    error ZeroAmount();
    error PeriodOver();
    error NoSuchJob();
    error JobTaken();
    error NoAgent();
    error FeeOverUncommitted();
    error FeeOverJobCap();
    error OverDayCap();
    error BadDeadline();
    error NotCommitted();
    error NotDue();
    error TransferFailed();

    constructor(address usdc_, address contractor_, address owner_, address commerce_, uint64 maxFeePerJob_, uint64 maxCommitPerDay_) {
        if (usdc_ == address(0) || contractor_ == address(0) || owner_ == address(0) || commerce_ == address(0) || maxFeePerJob_ == 0 || maxFeePerJob_ > maxCommitPerDay_) {
            revert BadConfig();
        }
        if (IAgenticCommerceToken(commerce_).paymentToken() != usdc_) revert BadConfig();
        usdc = usdc_;
        contractor = contractor_;
        owner = owner_;
        commerce = IAgenticCommerce(commerce_);
        maxFeePerJob = maxFeePerJob_;
        maxCommitPerDay = maxCommitPerDay_;
        _call(abi.encodeCall(IERC20.approve, (commerce_, type(uint256).max)));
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

    function fundWithAuthorization(address customer, bytes32 budgetKey, uint64 amount, uint64 periodEnd, uint256 validAfter, uint256 validBefore, bytes calldata signature) external {
        Budget storage b = budgets[customer][budgetKey];
        if (b.status != Status.Unfunded) revert AlreadyFunded();
        if (amount == 0) revert ZeroAmount();
        if (periodEnd <= block.timestamp) revert PeriodOver();
        b.status = Status.Active;
        b.periodEnd = periodEnd;
        b.funded = amount;
        b.uncommitted = amount;
        emit Funded(budgetKey, customer, amount, periodEnd);
        _call(abi.encodeCall(IERC20.receiveWithAuthorization, (customer, address(this), amount, validAfter, validBefore, fundingNonce(budgetKey, periodEnd), signature)));
    }

    function fundingNonce(bytes32 budgetKey, uint64 periodEnd) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), budgetKey, periodEnd));
    }

    function commit(address customer, bytes32 budgetKey, uint32 job, address agent, uint64 fee, uint64 deadline, string calldata description) external onlyContractor {
        Budget storage b = _active(customer, budgetKey);
        Job storage j = _job(customer, budgetKey, job);
        if (j.status != JobStatus.Unhired) revert JobTaken();
        if (agent == address(0)) revert NoAgent();
        if (fee == 0) revert ZeroAmount();
        if (fee > maxFeePerJob) revert FeeOverJobCap();
        if (fee > b.uncommitted) revert FeeOverUncommitted();
        if (deadline <= block.timestamp || deadline > b.periodEnd) revert BadDeadline();
        uint64 today = uint64(block.timestamp / 1 days);
        uint64 sameDay = commitDay == today ? committedThatDay : 0;
        if (sameDay + fee > maxCommitPerDay) revert OverDayCap();
        commitDay = today;
        committedThatDay = sameDay + fee;
        b.uncommitted -= fee;
        b.committed += fee;
        j.status = JobStatus.Committed;
        j.fee = fee;
        uint256 jobId = commerce.createJob(agent, address(this), uint256(deadline) + GRACE, description, address(0));
        j.jobId = jobId;
        emit Committed(budgetKey, customer, job, jobId, agent, fee, deadline);
        commerce.setBudget(jobId, fee, "");
        commerce.fund(jobId, fee, "");
    }

    function complete(address customer, bytes32 budgetKey, uint32 job, bytes32 reason) external onlyContractor {
        Job storage j = _committed(customer, budgetKey, job);
        if (commerce.getJob(j.jobId).status == IAgenticCommerce.JobStatus.Funded) commerce.submit(j.jobId, reason, "");
        commerce.complete(j.jobId, reason, "");
        _released(customer, budgetKey, job, j);
    }

    function reject(address customer, bytes32 budgetKey, uint32 job, bytes32 reason) external onlyContractor {
        Job storage j = _committed(customer, budgetKey, job);
        commerce.reject(j.jobId, reason, "");
        _refunded(customer, budgetKey, job, j);
    }

    function settle(address customer, bytes32 budgetKey, uint32 job) external {
        Job storage j = _committed(customer, budgetKey, job);
        IAgenticCommerce.Job memory onChain = commerce.getJob(j.jobId);
        IAgenticCommerce.JobStatus status = onChain.status;
        if ((status == IAgenticCommerce.JobStatus.Funded || status == IAgenticCommerce.JobStatus.Submitted) && block.timestamp >= onChain.expiredAt) {
            commerce.claimRefund(j.jobId);
            status = IAgenticCommerce.JobStatus.Expired;
        }
        if (status == IAgenticCommerce.JobStatus.Completed) {
            _released(customer, budgetKey, job, j);
        } else if (status == IAgenticCommerce.JobStatus.Rejected || status == IAgenticCommerce.JobStatus.Expired) {
            _refunded(customer, budgetKey, job, j);
        } else {
            revert NotDue();
        }
    }

    function stop(bytes32 budgetKey) external {
        Budget storage b = _active(msg.sender, budgetKey);
        b.status = Status.Stopped;
        emit Stopped(budgetKey, msg.sender);
        _refundUncommitted(msg.sender, budgetKey, b);
    }

    function close(address customer, bytes32 budgetKey) external onlyContractor {
        Budget storage b = _active(customer, budgetKey);
        b.status = Status.Closed;
        emit Closed(budgetKey, customer);
        _refundUncommitted(customer, budgetKey, b);
    }

    function refundUncommitted(address customer, bytes32 budgetKey) external {
        Budget storage b = _active(customer, budgetKey);
        if (block.timestamp <= b.periodEnd) revert NotDue();
        b.status = Status.Ended;
        _refundUncommitted(customer, budgetKey, b);
    }

    function _released(address customer, bytes32 budgetKey, uint32 job, Job storage j) private {
        Budget storage b = budgets[customer][budgetKey];
        j.status = JobStatus.Released;
        b.committed -= j.fee;
        b.released += j.fee;
        emit Released(budgetKey, customer, job, j.jobId, j.fee);
    }

    function _refunded(address customer, bytes32 budgetKey, uint32 job, Job storage j) private {
        Budget storage b = budgets[customer][budgetKey];
        j.status = JobStatus.Refunded;
        b.committed -= j.fee;
        b.refunded += j.fee;
        emit Refunded(budgetKey, job, customer, j.fee);
        _call(abi.encodeCall(IERC20.transfer, (customer, j.fee)));
    }

    function _refundUncommitted(address customer, bytes32 budgetKey, Budget storage b) private {
        uint64 amount = b.uncommitted;
        if (amount == 0) return;
        b.uncommitted = 0;
        b.refunded += amount;
        emit Refunded(budgetKey, 0, customer, amount);
        _call(abi.encodeCall(IERC20.transfer, (customer, amount)));
    }

    function _active(address customer, bytes32 budgetKey) private view returns (Budget storage b) {
        b = budgets[customer][budgetKey];
        if (b.status != Status.Active) revert NotActive();
    }

    function _job(address customer, bytes32 budgetKey, uint32 job) private view returns (Job storage) {
        if (job == 0) revert NoSuchJob();
        return jobs[customer][budgetKey][job];
    }

    function _committed(address customer, bytes32 budgetKey, uint32 job) private view returns (Job storage j) {
        j = _job(customer, budgetKey, job);
        if (j.status != JobStatus.Committed) revert NotCommitted();
    }

    function _call(bytes memory data) private {
        (bool ok, bytes memory answer) = usdc.call(data);
        if (!ok || (answer.length != 0 && !abi.decode(answer, (bool)))) revert TransferFailed();
    }
}

interface IAgenticCommerceToken {
    function paymentToken() external view returns (address);
}
