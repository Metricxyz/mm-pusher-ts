// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {LazerTestPayload} from "../../../test/utils/LazerTestPayload.sol";

/// Regenerates the pinned vectors consumed by examples/mm-pusher-ts/test/*.test.ts.
/// Run via examples/mm-pusher-ts/demo/regen-vectors.sh (repo root cwd). The constants
/// below are arbitrary but FROZEN: changing any of them invalidates the committed pins.
contract GenerateVectors is Script {
    uint256 constant CHAIN_ID = 31337;
    address constant ORACLE = 0x1111111111111111111111111111111111111111;
    address constant PUSHER = 0x2222222222222222222222222222222222222222;
    address constant CREATOR = 0x3333333333333333333333333333333333333333;
    uint256 constant DEADLINE = 1800000000;
    uint256 constant SLOT_WORD = 0xabcdef;
    uint64 constant TS_MICROS = 1769872629000000;

    function run() external pure {
        bytes memory envelope = LazerTestPayload.defaultUpdate(TS_MICROS);
        bytes32 consentDigest = MessageHashUtils.toEthSignedMessageHash(
            keccak256(abi.encode(CHAIN_ID, ORACLE, DEADLINE, PUSHER, CREATOR))
        );
        bytes32 slotUpdateDigest = MessageHashUtils.toEthSignedMessageHash(
            keccak256(abi.encode(CHAIN_ID, ORACLE, CREATOR, SLOT_WORD))
        );
        console2.log(
            string.concat(
                '{"lazerEnvelope":"',
                vm.toString(envelope),
                '","consentDigest":"',
                vm.toString(consentDigest),
                '","slotUpdateDigest":"',
                vm.toString(slotUpdateDigest),
                '"}'
            )
        );
    }
}
