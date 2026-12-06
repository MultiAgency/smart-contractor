// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IAgenticCommerce {
    enum JobStatus { Open, Funded, Submitted, Completed, Rejected, Expired }

    struct Job {
        uint256 id;
        address client;
        address provider;
        address evaluator;
        string description;
        uint256 budget;
        uint256 expiredAt;
        JobStatus status;
        address hook;
    }

    event JobCreated(uint256 indexed jobId, address indexed client, address indexed provider, address evaluator, uint256 expiredAt);
    event ProviderSet(uint256 indexed jobId, address indexed provider);
    event BudgetSet(uint256 indexed jobId, uint256 amount);
    event JobFunded(uint256 indexed jobId, address indexed client, uint256 amount);
    event JobSubmitted(uint256 indexed jobId, address indexed provider, bytes32 deliverable);
    event JobCompleted(uint256 indexed jobId, address indexed evaluator, bytes32 reason);
    event JobRejected(uint256 indexed jobId, address indexed rejector, bytes32 reason);
    event JobExpired(uint256 indexed jobId);
    event PaymentReleased(uint256 indexed jobId, address indexed provider, uint256 amount);
    event Refunded(uint256 indexed jobId, address indexed client, uint256 amount);

    function createJob(address provider, address evaluator, uint256 expiredAt, string calldata description, address hook) external returns (uint256 jobId);
    function setProvider(uint256 jobId, address provider, bytes calldata optParams) external;
    function setBudget(uint256 jobId, uint256 amount, bytes calldata optParams) external;
    function fund(uint256 jobId, uint256 expectedBudget, bytes calldata optParams) external;
    function submit(uint256 jobId, bytes32 deliverable, bytes calldata optParams) external;
    function complete(uint256 jobId, bytes32 reason, bytes calldata optParams) external;
    function reject(uint256 jobId, bytes32 reason, bytes calldata optParams) external;
    function claimRefund(uint256 jobId) external;
    function getJob(uint256 jobId) external view returns (Job memory);
}

interface IERC20Transfers {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

interface IHRC719Associate {
    function associate() external returns (uint256 responseCode);
}

contract AgenticCommerce is IAgenticCommerce {
    int64 private constant HTS_SUCCESS = 22;

    address public immutable paymentToken;
    uint256 public jobCounter;
    mapping(uint256 => Job) private jobs;

    error BadConfig();
    error NoSuchJob();
    error Unauthorized();
    error WrongStatus();
    error NoEvaluator();
    error NoProvider();
    error ProviderAlreadySet();
    error ExpiryNotInFuture();
    error ZeroBudget();
    error BudgetMismatch();
    error NotExpired();
    error PastExpiry();
    error HooksUnsupported();
    error AssociateFailed(int64 responseCode);
    error TransferFailed();

    constructor(address paymentToken_) {
        if (paymentToken_ == address(0)) revert BadConfig();
        paymentToken = paymentToken_;
    }

    function associate() external {
        int64 code = int64(int256(IHRC719Associate(paymentToken).associate()));
        if (code != HTS_SUCCESS) revert AssociateFailed(code);
    }

    function createJob(address provider, address evaluator, uint256 expiredAt, string calldata description, address hook) external returns (uint256 jobId) {
        if (evaluator == address(0)) revert NoEvaluator();
        if (expiredAt <= block.timestamp) revert ExpiryNotInFuture();
        if (hook != address(0)) revert HooksUnsupported();
        jobId = ++jobCounter;
        Job storage j = jobs[jobId];
        j.id = jobId;
        j.client = msg.sender;
        j.provider = provider;
        j.evaluator = evaluator;
        j.description = description;
        j.expiredAt = expiredAt;
        emit JobCreated(jobId, msg.sender, provider, evaluator, expiredAt);
    }

    function setProvider(uint256 jobId, address provider, bytes calldata) external {
        Job storage j = _job(jobId);
        if (msg.sender != j.client) revert Unauthorized();
        if (j.status != JobStatus.Open) revert WrongStatus();
        if (j.provider != address(0)) revert ProviderAlreadySet();
        if (provider == address(0)) revert NoProvider();
        j.provider = provider;
        emit ProviderSet(jobId, provider);
    }

    function setBudget(uint256 jobId, uint256 amount, bytes calldata) external {
        Job storage j = _job(jobId);
        if (msg.sender != j.client && msg.sender != j.provider) revert Unauthorized();
        if (j.status != JobStatus.Open) revert WrongStatus();
        j.budget = amount;
        emit BudgetSet(jobId, amount);
    }

    function fund(uint256 jobId, uint256 expectedBudget, bytes calldata) external {
        Job storage j = _job(jobId);
        if (msg.sender != j.client) revert Unauthorized();
        if (j.status != JobStatus.Open) revert WrongStatus();
        if (j.budget == 0) revert ZeroBudget();
        if (j.provider == address(0)) revert NoProvider();
        if (j.budget != expectedBudget) revert BudgetMismatch();
        if (block.timestamp >= j.expiredAt) revert PastExpiry();
        j.status = JobStatus.Funded;
        emit JobFunded(jobId, msg.sender, j.budget);
        _call(abi.encodeCall(IERC20Transfers.transferFrom, (msg.sender, address(this), j.budget)));
    }

    function submit(uint256 jobId, bytes32 deliverable, bytes calldata) external {
        Job storage j = _job(jobId);
        if (msg.sender != j.provider) revert Unauthorized();
        if (j.status != JobStatus.Funded) revert WrongStatus();
        j.status = JobStatus.Submitted;
        emit JobSubmitted(jobId, msg.sender, deliverable);
    }

    function complete(uint256 jobId, bytes32 reason, bytes calldata) external {
        Job storage j = _job(jobId);
        if (msg.sender != j.evaluator) revert Unauthorized();
        if (j.status != JobStatus.Submitted) revert WrongStatus();
        if (block.timestamp >= j.expiredAt) revert PastExpiry();
        j.status = JobStatus.Completed;
        emit JobCompleted(jobId, msg.sender, reason);
        emit PaymentReleased(jobId, j.provider, j.budget);
        _call(abi.encodeCall(IERC20Transfers.transfer, (j.provider, j.budget)));
    }

    function reject(uint256 jobId, bytes32 reason, bytes calldata) external {
        Job storage j = _job(jobId);
        JobStatus status = j.status;
        if (status == JobStatus.Open) {
            if (msg.sender != j.client) revert Unauthorized();
        } else if (status == JobStatus.Funded || status == JobStatus.Submitted) {
            if (msg.sender != j.evaluator) revert Unauthorized();
        } else {
            revert WrongStatus();
        }
        j.status = JobStatus.Rejected;
        emit JobRejected(jobId, msg.sender, reason);
        if (status != JobStatus.Open) _refund(jobId, j);
    }

    function claimRefund(uint256 jobId) external {
        Job storage j = _job(jobId);
        if (j.status != JobStatus.Funded && j.status != JobStatus.Submitted) revert WrongStatus();
        if (block.timestamp < j.expiredAt) revert NotExpired();
        j.status = JobStatus.Expired;
        emit JobExpired(jobId);
        _refund(jobId, j);
    }

    function getJob(uint256 jobId) external view returns (Job memory) {
        return _job(jobId);
    }

    function _refund(uint256 jobId, Job storage j) private {
        emit Refunded(jobId, j.client, j.budget);
        _call(abi.encodeCall(IERC20Transfers.transfer, (j.client, j.budget)));
    }

    function _job(uint256 jobId) private view returns (Job storage j) {
        j = jobs[jobId];
        if (j.client == address(0)) revert NoSuchJob();
    }

    function _call(bytes memory data) private {
        (bool ok, bytes memory answer) = paymentToken.call(data);
        if (!ok || (answer.length != 0 && !abi.decode(answer, (bool)))) revert TransferFailed();
    }
}
