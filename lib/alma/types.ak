use aiken/hash.{Blake2b_224, Hash}
use aiken/transaction/credential.{Address, Credential, VerificationKey}

pub type VerificationKeyHash =
  Hash<Blake2b_224, VerificationKey>

// Reputation metadata stored on-chain
pub type ReputationMetadata {
  score: Int,
  level: Int,
  events_count: Int,
  last_update: Int,
  // Categories as list of tuples since Dict isn't directly serializable in datums
  categories: List<(ByteArray, Int)>,
}

// Extended datum metadata
pub type DatumMetadata {
  data: Data,
  version: Int,
  // IPFS/Arweave CID for off-chain reputation data
  extra: Option<Data>,
}

// ALMA Datum - includes stake credential binding and reputation
pub type AlmaDatum {
  stake_credential: Credential,
  beneficiary: VerificationKeyHash,
  status: ByteArray,
  reputation: ReputationMetadata,
  metadata: DatumMetadata,
}

// Redeemers for ALMA operations
pub type AlmaRedeemer {
  Mint { msg: ByteArray }
  Burn
}

pub type ClaimRedeemer {
  ClaimToken
  BurnToken
  UpdateReputation {
    new_score: Int,
    new_level: Int,
    new_categories: List<(ByteArray, Int)>,
    ipfs_cid: Option<ByteArray>,
  }
}

// Policy configuration
pub type ScriptType {
  Sig
  All
  Any
  AtLeast
  After
  Before
  Public
}

pub type NativeScript {
  ntype: ScriptType,
  keyHash: Option<VerificationKeyHash>,
  slot: Option<Int>,
  require: Option<Int>,
}

pub type Policy {
  pType: ScriptType,
  pKeyHash: Option<VerificationKeyHash>,
  pSlot: Option<Int>,
  pRequire: Option<Int>,
  scripts: Option<List<NativeScript>>,
  // Authorized updaters for reputation
  authorized_updaters: Option<List<VerificationKeyHash>>,
}

// Mint parameters with public minting support
pub type MintParams {
  policy: Policy,
  script: Credential,
  nonce: ByteArray,
  treasury: Address,
  mint_fee: Int,
  allow_public_mint: Bool,
}
