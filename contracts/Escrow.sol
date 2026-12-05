// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IEscrow {
    event Funded(bytes32 indexed budget, address indexed customer, uint64 amount, uint64 periodEnd);
    event Committed(bytes32 indexed budget, address indexed customer, uint8 indexed job, address agent, uint64 fee, uint64 deadline);
    event Released(bytes32 indexed budget, address indexed customer, uint8 indexed job, address agent, uint64 fee, bytes32 evidence);
    event Refunded(bytes32 indexed budget, uint8 job, address indexed customer, uint64 amount);
    event Stopped(bytes32 indexed budget, address indexed customer);
    event Closed(bytes32 indexed budget, address indexed customer);

    function fund(bytes32 budget, uint64 amount, uint64 periodEnd) external;
    function commit(address customer, bytes32 budget, uint8 job, address agent, uint64 fee, uint64 deadline) external;
    function release(address customer, bytes32 budget, uint8 job, bytes32 evidence) external;
    function stop(bytes32 budget) external;
    function close(address customer, bytes32 budget) external;
    function refundJob(address customer, bytes32 budget, uint8 job) external;
    function refundUncommitted(address customer, bytes32 budget) external;
}

interface IERC20 {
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
        address agent;
        JobStatus status;
        uint64 fee;
        uint64 deadline;
    }

    uint256 public constant GRACE = 3 days;
    int64 private constant HTS_SUCCESS = 22;

    address public immutable usdc;
    address public immutable contractor;
    uint8 public immutable maxJobs;
    uint64 public immutable maxReleasePerCall;
    uint64 public immutable maxReleasePerDay;

    mapping(address => mapping(bytes32 => Budget)) public budgets;
    mapping(address => mapping(bytes32 => mapping(uint8 => Job))) public jobs;
    uint64 public releaseDay;
    uint64 public releasedThatDay;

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
    error FeeOverCallCap();
    error BadDeadline();
    error NotCommitted();
    error OverDayCap();
    error NotDue();
    error AssociateFailed(int64 responseCode);
    error TransferFailed();

    constructor(address usdc_, address contractor_, uint8 maxJobs_, uint64 maxReleasePerCall_, uint64 maxReleasePerDay_) {
        if (usdc_ == address(0) || contractor_ == address(0) || maxJobs_ == 0 || maxReleasePerCall_ == 0 || maxReleasePerCall_ > maxReleasePerDay_) {
            revert BadConfig();
        }
        usdc = usdc_;
        contractor = contractor_;
        maxJobs = maxJobs_;
        maxReleasePerCall = maxReleasePerCall_;
        maxReleasePerDay = maxReleasePerDay_;
    }

    modifier onlyContractor() {
        if (msg.sender != contractor) revert NotContractor();
        _;
    }

    function associate() external {
        int64 code = int64(int256(IHRC719(usdc).associate()));
        if (code != HTS_SUCCESS) revert AssociateFailed(code);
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

    function commit(address customer, bytes32 budget, uint8 job, address agent, uint64 fee, uint64 deadline) external onlyContractor {
        Budget storage b = _active(customer, budget);
        Job storage j = _job(customer, budget, job);
        if (j.status != JobStatus.Unhired) revert JobTaken();
        if (agent == address(0)) revert NoAgent();
        if (fee == 0) revert ZeroAmount();
        if (fee > maxReleasePerCall) revert FeeOverCallCap();
        if (fee > b.uncommitted) revert FeeOverUncommitted();
        if (deadline <= block.timestamp || deadline > b.periodEnd) revert BadDeadline();
        j.agent = agent;
        j.status = JobStatus.Committed;
        j.fee = fee;
        j.deadline = deadline;
        b.uncommitted -= fee;
        b.committed += fee;
        emit Committed(budget, customer, job, agent, fee, deadline);
    }

    function release(address customer, bytes32 budget, uint8 job, bytes32 evidence) external onlyContractor {
        Job storage j = _job(customer, budget, job);
        if (j.status != JobStatus.Committed) revert NotCommitted();
        uint64 today = uint64(block.timestamp / 1 days);
        uint64 sameDay = releaseDay == today ? releasedThatDay : 0;
        if (sameDay + j.fee > maxReleasePerDay) revert OverDayCap();
        releaseDay = today;
        releasedThatDay = sameDay + j.fee;
        Budget storage b = budgets[customer][budget];
        j.status = JobStatus.Released;
        b.committed -= j.fee;
        b.released += j.fee;
        emit Released(budget, customer, job, j.agent, j.fee, evidence);
        _call(abi.encodeCall(IERC20.transfer, (j.agent, j.fee)));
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

    function refundJob(address customer, bytes32 budget, uint8 job) external {
        Job storage j = _job(customer, budget, job);
        if (j.status != JobStatus.Committed) revert NotCommitted();
        if (block.timestamp <= uint256(j.deadline) + GRACE) revert NotDue();
        Budget storage b = budgets[customer][budget];
        j.status = JobStatus.Refunded;
        b.committed -= j.fee;
        b.refunded += j.fee;
        emit Refunded(budget, job, customer, j.fee);
        _call(abi.encodeCall(IERC20.transfer, (customer, j.fee)));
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
        if (job == 0 || job > maxJobs) revert NoSuchJob();
        return jobs[customer][budget][job];
    }

    function _call(bytes memory data) private {
        (bool ok, bytes memory answer) = usdc.call(data);
        if (!ok || (answer.length != 0 && !abi.decode(answer, (bool)))) revert TransferFailed();
    }
}
