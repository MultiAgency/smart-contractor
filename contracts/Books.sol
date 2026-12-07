// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

contract Books {
    event Logged(bytes32 indexed budgetKey, uint64 indexed seq, bytes message);
    event WriterChanged(address indexed previous, address indexed next);

    address public immutable owner;
    address public writer;

    error NotOwner();
    error NotWriter();
    error BadConfig();

    constructor(address writer_, address owner_) {
        if (writer_ == address(0) || owner_ == address(0)) revert BadConfig();
        writer = writer_;
        owner = owner_;
        emit WriterChanged(address(0), writer_);
    }

    function log(bytes32 budgetKey, uint64 seq, bytes calldata message) external {
        if (msg.sender != writer) revert NotWriter();
        emit Logged(budgetKey, seq, message);
    }

    function setWriter(address next) external {
        if (msg.sender != owner) revert NotOwner();
        if (next == address(0)) revert BadConfig();
        emit WriterChanged(writer, next);
        writer = next;
    }
}
