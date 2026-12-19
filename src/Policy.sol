// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

enum Phase {UNREGISTERED, PREPARING, OPEN, CLEARING, DECRYPTING, PRICED, UNWRAP_REQUESTED, UNWRAPPED, EXECUTING, EXECUTED, ABORTING, REFUNDING}

interface IOpening {
    function phase(address token) external view returns (Phase);
    function book(address token) external view returns (address);
}

library Policy {
    address internal constant WBNB = 0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd;
    address internal constant BNC4 = 0xB179cBFdE44a9960Dd6C88bC3D163d36C65ae7C9;

    // v2 isolated Preset IDs (v1 used 9100002 with a 96-byte 3-field schema)
    uint256 internal constant PID = 9200002;
    uint256 internal constant STOCK4_PID = 9200003;

    // BondingV1 profile (WBNB quote, 80 lots -> cap 79)
    uint256 internal constant MAX_SUPPLY = 10_000_000_000 ether;
    uint256 internal constant SALE = 8_000_000_000 ether;
    uint256 internal constant RAISE = 0.1 ether;
    uint256 internal constant LOT = 100_000_000 ether;
    uint64 internal constant CAP = uint64(SALE / LOT - 1);

    // Stock4 Tax profile (BNC4 quote, 80 lots -> cap 79)
    uint256 internal constant STOCK4_MAX_SUPPLY = 1_000_000_000 ether;
    uint256 internal constant STOCK4_SALE = 800_000_000 ether;
    uint256 internal constant STOCK4_RAISE = 0.1 ether;
    uint256 internal constant STOCK4_LOT = 10_000_000 ether;
    uint64 internal constant STOCK4_CAP = uint64(STOCK4_SALE / STOCK4_LOT - 1);

    uint256 internal constant UNIT = 1e12;
    uint64 internal constant TIMEOUT = 1800;

    struct Params {
        uint32 preparation;
        uint32 window;
        address auction;
        address expectedPayer;
    }

    /// @dev Mirrors Stock4TaxToken.TaxTokenUserParams (10 fields).
    struct TaxTokenUserParams {
        address founder;
        uint256 buyFeeRate;
        uint256 sellFeeRate;
        uint256 rateFounder;
        uint256 rateHolder;
        uint256 rateBurn;
        uint256 rateLiquidity;
        uint256 minShare;
        bytes32 taxVaultTypeId;
        bytes taxVaultInitParams;
    }

    error InvalidParams();

    function params(bytes memory data) internal view returns (Params memory p) {
        if (data.length != 128) revert InvalidParams();
        p = abi.decode(data, (Params));
        if (
            p.preparation < 30 || p.preparation > 3600 || p.window < 30 || p.window > 3600
                || p.auction.code.length == 0 || p.expectedPayer == address(0)
        ) revert InvalidParams();
    }
}
