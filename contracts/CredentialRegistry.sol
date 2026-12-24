// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title CredentialRegistry
/// @notice Solidity reference implementation of the registry rules that VeriChain ID enforces in its built-in
///         permissioned ledger (backend/app/ledger.py). Deploy to Hardhat / Besu / Polygon if you want to run the
///         same rules on an EVM chain. Only hashes and Merkle roots are stored; no personal data.
contract CredentialRegistry {
    struct Credential {
        bytes32 documentHash;   // SHA-256 of the exact issued file
        bytes32 claimsRoot;     // Merkle root of salted claim commitments (selective disclosure)
        address issuer;
        address holder;
        uint64 issuedAt;
        uint64 revokedAt;       // 0 = active
        bytes32 reasonCode;
    }

    address public owner;
    mapping(address => bool) public authorizedIssuer;
    mapping(bytes32 => Credential) private credentials;
    mapping(address => bytes32[]) private biometricAnchors;

    event IssuerSet(address indexed issuer, bool active);
    event CredentialIssued(bytes32 indexed id, address indexed issuer, address indexed holder, bytes32 documentHash);
    event CredentialRevoked(bytes32 indexed id, bytes32 reasonCode);
    event BiometricAnchored(address indexed holder, bytes32 commitment);

    modifier onlyOwner() { require(msg.sender == owner, "owner only"); _; }
    constructor() { owner = msg.sender; }

    function setIssuer(address issuer, bool active) external onlyOwner {
        authorizedIssuer[issuer] = active;
        emit IssuerSet(issuer, active);
    }

    function issue(bytes32 id, bytes32 documentHash, bytes32 claimsRoot, address holder) external {
        require(authorizedIssuer[msg.sender], "not an authorized issuer");
        require(id != 0 && documentHash != 0 && claimsRoot != 0, "empty value");
        require(credentials[id].issuedAt == 0, "id exists");
        credentials[id] = Credential(documentHash, claimsRoot, msg.sender, holder, uint64(block.timestamp), 0, 0);
        emit CredentialIssued(id, msg.sender, holder, documentHash);
    }

    function revoke(bytes32 id, bytes32 reasonCode) external {
        Credential storage c = credentials[id];
        require(c.issuedAt != 0, "unknown credential");
        require(msg.sender == c.issuer || msg.sender == owner, "not permitted");
        require(c.revokedAt == 0, "already revoked");
        c.revokedAt = uint64(block.timestamp);
        c.reasonCode = reasonCode;
        emit CredentialRevoked(id, reasonCode);
    }

    function anchorBiometric(bytes32 commitment) external {
        biometricAnchors[msg.sender].push(commitment);
        emit BiometricAnchored(msg.sender, commitment);
    }

    /// @return exists, revoked, documentHash, claimsRoot, issuer
    function verify(bytes32 id) external view returns (bool, bool, bytes32, bytes32, address) {
        Credential storage c = credentials[id];
        return (c.issuedAt != 0, c.revokedAt != 0, c.documentHash, c.claimsRoot, c.issuer);
    }
}
