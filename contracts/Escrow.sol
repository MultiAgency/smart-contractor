// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IAgenticCommerce} from "./AgenticCommerce.sol";

interface IEscrow {
    event Funded(bytes32 indexed budget, address indexed customer, uint64 amount, uint64 periodEnd);
    event Committed(bytes32 indexed budget, address indexed customer, uint8 indexed job, uint256 jobId, address agent, uint64 fee, uint64 deadline);
    event Released(bytes32 indexed budget, address indexed customer, uint8 indexed job, uint256 jobId, uint64 fee);
    event Refunded(bytes32 indexed budget, uint8 job, address indexed customer, uint64 amount);
    event Stopped(bytes32 indexed budget, address indexed customer);
    event Closed(bytes32 indexed budget, address indexed customer);

    function fund(bytes32 budget, uint64 amount, uint64 periodEnd) external;
    function commit(address customer, bytes32 budget, uint8 job, address agent, uint64 fee, uint64 deadline, string calldata description) external;
    function settle(address customer, bytes32 budget, uint8 job) external;
    function stop(bytes32 budget) external;
    function close(address customer, bytes32 budget) external;
    function refundUncommitted(address customer, bytes32 budget) external;
}

interface IERC20 {
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

interface IHRC719 {
    function associate() external returns (uint256 responseCode);
}

contract Escrow is IEscrow {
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
    int64 private constant HTS_SUCCESS = 22;

    address public immutable usdc;
    address public immutable contractor;
    IAgenticCommerce public immutable commerce;
    uint64 public immutable maxFeePerJob;
    uint64 public immutable maxCommitPerDay;

    mapping(address => mapping(bytes32 => Budget)) public budgets;
    mapping(address => mapping(bytes32 => mapping(uint8 => Job))) public jobs;
    uint64 public commitDay;
    uint64 public committedThatDay;

    error BadConfig();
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
    error AssociateFailed(int64 responseCode);
    error TransferFailed();

    constructor(address usdc_, address contractor_, address commerce_, uint64 maxFeePerJob_, uint64 maxCommitPerDay_) {
        if (usdc_ == address(0) || contractor_ == address(0) || commerce_ == address(0) || maxFeePerJob_ == 0 || maxFeePerJob_ > maxCommitPerDay_) {
            revert BadConfig();
        }
        if (IAgenticCommerceToken(commerce_).paymentToken() != usdc_) revert BadConfig();
        usdc = usdc_;
        contractor = contractor_;
        commerce = IAgenticCommerce(commerce_);
        maxFeePerJob = maxFeePerJob_;
        maxCommitPerDay = maxCommitPerDay_;
    }

    modifier onlyContractor() {
        if (msg.sender != contractor) revert NotContractor();
        _;
    }

    function associate() external {
        int64 code = int64(int256(IHRC719(usdc).associate()));
        if (code != HTS_SUCCESS) revert AssociateFailed(code);
        _call(abi.encodeCall(IERC20.approve, (address(commerce), uint256(uint64(type(int64).max)))));
    }

    function fund(bytes32 budget, uint64 amount, uint64 periodEnd) external {
        Budget storage b = budgets[msg.sender][budget];
        if (b.status != Status.Unfunded) revert AlreadyFunded();
        if (amount == 0) revert ZeroAmount();
        if (periodEnd <= block.timestamp) revert PeriodOver();
        b.status = Status.Active;
        b.periodEnd = periodEnd;
        b.funded = amount;
        b.uncommitted = amount;
        emit Funded(budget, msg.sender, amount, periodEnd);
        _call(abi.encodeCall(IERC20.transferFrom, (msg.sender, address(this), amount)));
    }

    function commit(address customer, bytes32 budget, uint8 job, address agent, uint64 fee, uint64 deadline, string calldata description) external onlyContractor {
        Budget storage b = _active(customer, budget);
        Job storage j = _job(customer, budget, job);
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
        uint256 jobId = commerce.createJob(agent, contractor, uint256(deadline) + GRACE, description, address(0));
        j.jobId = jobId;
        emit Committed(budget, customer, job, jobId, agent, fee, deadline);
        commerce.setBudget(jobId, fee, "");
        commerce.fund(jobId, fee, "");
    }

    function settle(address customer, bytes32 budget, uint8 job) external {
        Job storage j = _job(customer, budget, job);
        if (j.status != JobStatus.Committed) revert NotCommitted();
        IAgenticCommerce.Job memory onChain = commerce.getJob(j.jobId);
        IAgenticCommerce.JobStatus status = onChain.status;
        if ((status == IAgenticCommerce.JobStatus.Funded || status == IAgenticCommerce.JobStatus.Submitted) && block.timestamp >= onChain.expiredAt) {
            commerce.claimRefund(j.jobId);
            status = IAgenticCommerce.JobStatus.Expired;
        }
        Budget storage b = budgets[customer][budget];
        if (status == IAgenticCommerce.JobStatus.Completed) {
            j.status = JobStatus.Released;
            b.committed -= j.fee;
            b.released += j.fee;
            emit Released(budget, customer, job, j.jobId, j.fee);
        } else if (status == IAgenticCommerce.JobStatus.Rejected || status == IAgenticCommerce.JobStatus.Expired) {
            j.status = JobStatus.Refunded;
            b.committed -= j.fee;
            b.refunded += j.fee;
            emit Refunded(budget, job, customer, j.fee);
            _call(abi.encodeCall(IERC20.transfer, (customer, j.fee)));
        } else {
            revert NotDue();
        }
    }

    function stop(bytes32 budget) external {
        Budget storage b = _active(msg.sender, budget);
        b.status = Status.Stopped;
        emit Stopped(budget, msg.sender);
        _refundUncommitted(msg.sender, budget, b);
    }

    function close(address customer, bytes32 budget) external onlyContractor {
        Budget storage b = _active(customer, budget);
        b.status = Status.Closed;
        emit Closed(budget, customer);
        _refundUncommitted(customer, budget, b);
    }

    function refundUncommitted(address customer, bytes32 budget) external {
        Budget storage b = _active(customer, budget);
        if (block.timestamp <= b.periodEnd) revert NotDue();
        b.status = Status.Ended;
        _refundUncommitted(customer, budget, b);
    }

    function _refundUncommitted(address customer, bytes32 budget, Budget storage b) private {
        uint64 amount = b.uncommitted;
        if (amount == 0) return;
        b.uncommitted = 0;
        b.refunded += amount;
        emit Refunded(budget, 0, customer, amount);
        _call(abi.encodeCall(IERC20.transfer, (customer, amount)));
    }

    function _active(address customer, bytes32 budget) private view returns (Budget storage b) {
        b = budgets[customer][budget];
        if (b.status != Status.Active) revert NotActive();
    }

    function _job(address customer, bytes32 budget, uint8 job) private view returns (Job storage) {
        if (job == 0) revert NoSuchJob();
        return jobs[customer][budget][job];
    }

    function _call(bytes memory data) private {
        (bool ok, bytes memory answer) = usdc.call(data);
        if (!ok || (answer.length != 0 && !abi.decode(answer, (bool)))) revert TransferFailed();
    }
}

interface IAgenticCommerceToken {
    function paymentToken() external view returns (address);
}
