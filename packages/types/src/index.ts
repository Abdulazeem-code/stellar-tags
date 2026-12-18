import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}
/**
 * Known deployments of the payment_router contract. The WASM-based generator
 * cannot emit these (it has no network context), so scripts/generate-bindings.sh
 * injects them after generation.
 */
export const networks = {
  testnet: {
    networkPassphrase: "Test SDF Network ; September 2015",
    contractId: "CDNQ7OMHIFOLZHOKWQLOGDW7CF3DRMKXJC6OULNGNBWF4O4NO2NEIGER",
  },
} as const;






/**
 * A signed maker quote for a direct cross-currency settlement.
 */
export interface Quote {
  /**
 * Input amount paid by the sender.
 */
amount_in: i128;
  /**
 * Output amount paid by the maker.
 */
amount_out: i128;
  /**
 * Unix timestamp after which the quote cannot be settled.
 */
expires_at: u64;
  /**
 * Maker that authorizes the settlement and supplies the output tokens.
 */
maker: string;
  /**
 * Unique identifier used to prevent replaying a settled quote.
 */
quote_id: string;
  /**
 * Token the sender pays to the maker.
 */
token_in: string;
  /**
 * Token the maker pays to the recipient.
 */
token_out: string;
}


/**
 * A single transfer instruction for use with [`PaymentRouter::route_payments`].
 */
export interface Payment {
  /**
 * Amount to route, denominated in the token's smallest unit. Must be
 * positive and within the contract's configured min/max bounds.
 */
amount: i128;
  /**
 * Address the funds (minus the platform fee) are credited to.
 */
recipient: string;
  /**
 * Address the funds are debited from. Must authorize the call.
 */
sender: string;
  /**
 * Contract ID of the token (or Stellar Asset Contract) being transferred.
 */
token_address: string;
}


/**
 * A single price quote returned by the oracle.
 */
export interface PriceData {
  /**
 * Number of decimal places used in `price`.
 */
decimals: u32;
  /**
 * Fixed-point price value. The true price is `price / 10^decimals`.
 */
price: i128;
  /**
 * Unix timestamp (seconds) when this price was last updated on-chain.
 */
timestamp: u64;
}


/**
 * The result of a DEX quote, returned by [`PaymentRouter::quote_swap`].
 */
export interface SwapQuote {
  /**
 * Amount of `buy_token` the DEX expects to deliver for the quoted input.
 */
amount_out: i128;
  /**
 * Configured maximum slippage, in basis points, that produced
 * `min_amount_out`.
 */
max_slippage_bps: i128;
  /**
 * Tightest `min_amount_out` that still respects the contract's
 * `max_slippage_bps` for this quote.
 */
min_amount_out: i128;
}

/**
 * Describes which administrative parameter change a timelock entry represents.
 * Each variant carries all the arguments needed to apply that change when the
 * delay period is over.
 */
export type ActionType = {tag: "SetPlatformTreasury", values: readonly [string]} | {tag: "SetFeeConfig", values: readonly [i128, i128]} | {tag: "SetFeeBps", values: readonly [i128]} | {tag: "SetGovernance", values: readonly [string]} | {tag: "SetMinLimit", values: readonly [i128]} | {tag: "TransferAdmin", values: readonly [string]} | {tag: "Upgrade", values: readonly [Buffer]} | {tag: "SetBackupAdmin", values: readonly [string, u64]} | {tag: "RegisterDex", values: readonly [string]} | {tag: "DeregisterDex", values: readonly [string]} | {tag: "SetMaxSlippageBps", values: readonly [i128]} | {tag: "SetPairMaxSlippageBps", values: readonly [string, string, i128]} | {tag: "SetMultisigConfig", values: readonly [Array<string>, u32]};


/**
 * A single leg in a split swap route.
 */
export interface SplitRoute {
  /**
 * DEX contract address for this split.
 */
dex_address: string;
  /**
 * Minimum acceptable output tokens from this split swap.
 */
min_amount_out: i128;
  /**
 * Basis points weight allocated to this split (out of 10,000 total).
 */
weight_bps: u32;
}


/**
 * A user's combined routing stats, unpacked from the packed `BytesN<72>`
 * `UserRecord` ledger value (issues #663 and #894).
 *
 * Returned by [`PaymentRouter::get_user_record`] so a client can read both
 * counters and the packed flag bitmap in a single view call.
 */
export interface UserRecord {
  /**
 * Total amount routed by the user in the current 24-hour window.
 */
accumulated_amount: i128;
  /**
 * Packed 256-bit boolean flag bitmap (issue #894). Bit `i` records the
 * state of user flag `i` (e.g. KYC verified, rate-limited, VIP tier,
 * active subscription). Stored alongside the counters in a single
 * persistent ledger entry to minimize storage rent.
 */
flags: Buffer;
  /**
 * Unix timestamp (seconds) at which the 24-hour window last reset.
 */
last_reset_time: u64;
  /**
 * Cumulative lifetime amount routed by the user.
 */
volume: i128;
}


/**
 * A fee change proposal weighted by governance-token balances.
 */
export interface FeeProposal {
  created_at: u64;
  executed: boolean;
  fee_bps: i128;
  fee_cap: i128;
  no_votes: i128;
  proposer: string;
  quorum: i128;
  voting_ends_at: u64;
  yes_votes: i128;
}


/**
 * Structured payload for meta-transactions.
 */
export interface MetaPayment {
  amount: i128;
  deadline: u64;
  nonce: u64;
  recipient: string;
  sender: string;
  token_address: string;
}


/**
 * A single swap-routed transfer instruction for use with
 * [`PaymentRouter::route_payment_with_swap`] and
 * [`PaymentRouter::route_payments_with_swap`].
 */
export interface SwapPayment {
  /**
 * Amount of `sell_token` to pull from the sender and swap.
 */
amount_in: i128;
  /**
 * Token the recipient is paid in. Must differ from `sell_token`.
 */
buy_token: string;
  /**
 * Unix timestamp (seconds) after which the swap must not execute. `0`
 * disables the deadline, letting the DEX apply its own.
 */
deadline: u64;
  /**
 * Contract ID of the DEX adapter to invoke. Must be registered by the
 * admin, which keeps the cross-contract call pointed at audited code.
 */
dex: string;
  /**
 * Amount of `buy_token` the caller expected from a prior `quote_swap`
 * call. `0` disables the ceiling check; otherwise the realised output
 * must stay within the contract's `max_slippage_bps` of this figure.
 */
expected_amount_out: i128;
  /**
 * Minimum amount of `buy_token` the swap must deliver. This is the
 * slippage floor: if the DEX returns less, the whole payment reverts.
 */
min_amount_out: i128;
  /**
 * Address the swapped funds (minus the platform fee) are credited to.
 */
recipient: string;
  /**
 * Token the sender pays with, in that token's smallest unit.
 */
sell_token: string;
  /**
 * Address the funds are debited from. Must authorize the call.
 */
sender: string;
}


/**
 * A user's rolling 24-hour spending record.
 *
 * Retained purely so existing test snapshots that reference this type by
 * name keep compiling. Pre-#663 live contract state was stored as a packed
 * `BytesN<24>`; this struct is not read from or written to storage at runtime.
 */
export interface UserSpending {
  /**
 * Total amount routed by the user since `last_reset_time`.
 */
accumulated_amount: i128;
  /**
 * Unix timestamp (seconds) at which the 24-hour window last reset.
 */
last_reset_time: u64;
}


/**
 * A pending timelock entry stored in persistent ledger storage.
 */
export interface TimelockEntry {
  /**
 * The action payload to apply once the delay has elapsed.
 */
action: ActionType;
  /**
 * Ledger timestamp (seconds since epoch) when this action was queued.
 */
queued_at: u64;
}


/**
 * Status of a pending dead man's switch claim.
 */
export interface DmsClaimStatus {
  /**
 * The candidate admin address that will become admin if claim succeeds.
 */
candidate_admin: string;
  /**
 * The address that initiated the claim (backup admin or council member).
 */
claimant: string;
  /**
 * Unix timestamp when the 72-hour grace period ends.
 */
grace_period_end: u64;
  /**
 * Unix timestamp when the claim was initiated.
 */
initiated_at: u64;
  /**
 * The claim tier (1 = backup admin, 2 = council multi-sig).
 */
tier: u32;
}


/**
 * Multi-signature configuration for contract upgrades.
 */
export interface MultisigConfig {
  /**
 * The list of authorized signers.
 */
signers: Array<string>;
  /**
 * The minimum number of signers required to approve an upgrade.
 */
threshold: u32;
}

/**
 * Role definitions for the Role-Based Access Control (RBAC) system.
 *
 * Segregates operational privileges across dedicated role boundaries:
 * SuperAdmin (root Admin), Pauser, FeeManager, TreasuryManager, and
 * ComplianceOfficer.
 */
export enum Role {
  SuperAdmin = 1,
  TreasuryManager = 2,
  ComplianceOfficer = 3,
  FeeManager = 4,
  Pauser = 5,
  SecurityOfficer = 6,
  UpgradeManager = 7,
}

/**
 * Storage keys for the most recently added upgrade and batch features. Kept
 * separate so `DataKey` stays within Soroban's generated enum size limit.
 */
export type ExtraKey = {tag: "MultisigThreshold", values: void} | {tag: "UpgradeApproval", values: readonly [Buffer]} | {tag: "ReentrancyGuard", values: void} | {tag: "MerkleClaimedBits", values: readonly [u64]} | {tag: "TwoPhaseCommit", values: readonly [Buffer]} | {tag: "TelemetryHeader", values: void} | {tag: "TelemetrySlot", values: readonly [u32]};

/**
 * Tiered pause levels for the emergency circuit breaker (issue #890).
 *
 * - `None` (0): Contract is fully operational — both direct payments and
 * swap-routed payments are accepted.
 * - `SwapsOnly` (1): Only DEX swap operations (`route_payment_with_swap` and
 * `route_payments_with_swap`) are halted.  Direct `route_payments` calls
 * continue to function normally, so core merchant payment flows remain
 * unaffected during an isolated DEX exploit.
 * - `FullHalt` (2): All routing operations are halted.  Equivalent to the
 * legacy `Paused = true` behaviour.
 */
export enum PauseLevel {
  None = 0,
  SwapsOnly = 1,
  FullHalt = 2,
}


/**
 * A single archive leaf descriptor passed into `commit_archive_root` and
 * `prune_archived_entries`.
 *
 * The contract uses `record_type + primary_key (+ secondary_key)` to locate
 * the corresponding `DataKey` to delete during a prune. It does not re-hash
 * the leaves — the Merkle root is computed and trusted from off-chain.
 */
export interface ArchiveLeaf {
  /**
 * Primary key address:
 * - `UserVolume` / `UserSpending`: the sender address.
 * - `RefundBalance`: the user (sender) address.
 */
primary_key: string;
  /**
 * Which type of record this leaf represents.
 */
record_type: ArchiveRecordType;
  /**
 * Secondary key address:
 * - `RefundBalance`: the token contract address.
 * - Other types: ignored (may be any address).
 */
secondary_key: string;
}


/**
 * Metadata stored alongside each archive root.
 */
export interface ArchiveMetadata {
  /**
 * Unix timestamp (seconds) when this archive epoch was committed.
 */
committed_at: u64;
  /**
 * Free-form description tag (e.g. `"user_volume:2026-09"`).
 */
description: string;
  /**
 * Total number of leaf records included in this archive.
 */
record_count: u32;
}

/**
 * Record types supported by the archival system.
 *
 * The `repr(u32)` discriminant doubles as the tag byte prepended when
 * computing leaf hashes off-chain.
 */
export enum ArchiveRecordType {
  UserVolume = 1,
  UserSpending = 2,
  RefundBalance = 3,
}

export interface Client {
  /**
   * Construct and simulate a ping transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Routes a payment from a sender to a recipient, deducting a platform fee.
   */
  ping: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_fee transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the current protocol fee percentage in basis points.
   */
  get_fee: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a upgrade transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Replaces this contract's WASM with a previously uploaded version, once
   * the multi-signature group has authorized that exact hash.
   */
  upgrade: ({new_wasm_hash}: {new_wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a version transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the contract version.
   */
  version: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a has_role transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Queries whether a given account holds an active role assignment.
   */
  has_role: ({account, role}: {account: string, role: Role}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a unfreeze transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Removes the frozen state, restoring normal contract operation.
   */
  unfreeze: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the current admin address.
   */
  get_admin: (options?: MethodOptions) => Promise<AssembledTransaction<Option<string>>>

  /**
   * Construct and simulate a get_price transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Fetches the current exchange rate for a `(base_asset, quote_asset)`
   * pair from the configured price-feed oracle, validates it, and returns
   * the result.
   */
  get_price: ({base_asset, quote_asset}: {base_asset: string, quote_asset: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<PriceData>>>

  /**
   * Construct and simulate a is_frozen transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns whether the contract is currently frozen.
   */
  is_frozen: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a is_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns whether the contract is currently paused.
   */
  is_paused: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a set_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Set a new admin. SuperAdmin-protected.
   */
  set_admin: ({new_admin}: {new_admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_pause transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pauses or unpauses the payment router. Pauser-protected.
   */
  set_pause: ({paused}: {paused: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a grant_role transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Grants an operational role to `grantee`.
   */
  grant_role: ({admin, grantee, role}: {admin: string, grantee: string, role: Role}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a initialize transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Circuit-breaker guard applied to every non-essential operation.
   */
  initialize: ({admin, platform_treasury, fee_bps, fee_cap, max_amount}: {admin: string, platform_treasury: string, fee_bps: i128, fee_cap: i128, max_amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a quote_swap transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Asks a registered DEX how much `buy_token` a swap would return, and
   * derives the `min_amount_out` the sender should use from the contract's
   * configured slippage ceiling.
   */
  quote_swap: ({dex, sell_token, buy_token, amount_in}: {dex: string, sell_token: string, buy_token: string, amount_in: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<SwapQuote>>>

  /**
   * Construct and simulate a set_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Alias for `set_pause`. Pauser-protected.
   */
  set_paused: ({paused}: {paused: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a assign_role transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Grants an operational role to an account. SuperAdmin-protected.
   */
  assign_role: ({account, role}: {account: string, role: Role}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a claim_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Dead man's switch claim: transfers admin rights to `claimant` if they
   * are the configured backup admin and the admin has not pinged (directly
   * or via routing a payment) for at least the configured timeout.
   */
  claim_admin: ({claimant}: {claimant: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a revoke_role transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Revokes an operational role from `grantee`.
   */
  revoke_role: ({admin, grantee, role}: {admin: string, grantee: string, role: Role}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_fee_bps transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Updates the fee basis points.
   * Requires governance authority if a governance address is set; otherwise admin-only.
   */
  set_fee_bps: ({new_fee_bps}: {new_fee_bps: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a queue_action transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Queues an admin action to be executed after a 24-hour delay.
   */
  queue_action: ({action}: {action: ActionType}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a register_dex transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Allows swap routing to invoke a DEX router contract. Admin-only.
   */
  register_dex: ({dex}: {dex: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a cancel_action transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Cancels a pending timelock entry before it can be executed.
   */
  cancel_action: ({nonce}: {nonce: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a harvest_yield transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Claims all currently available yield to the platform treasury. TreasuryManager-protected.
   */
  harvest_yield: ({token}: {token: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a route_payment transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Routes a payment from a sender to a recipient, deducting a platform fee.
   */
  route_payment: ({sender, recipient, token_address, amount}: {sender: string, recipient: string, token_address: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_min_limit transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sets the minimum allowed routing amount. FeeManager-protected.
   */
  set_min_limit: ({min_limit}: {min_limit: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a cancel_upgrade transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Discards every approval collected for `new_wasm_hash`. Admin-only.
   */
  cancel_upgrade: ({new_wasm_hash}: {new_wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a deregister_dex transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Stops swap routing from invoking a DEX router contract. Admin-only.
   */
  deregister_dex: ({dex}: {dex: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a execute_action transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Executes a previously queued action identified by `nonce`.
   */
  execute_action: ({nonce}: {nonce: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_meta_nonce transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the current meta-transaction nonce for a user.
   */
  get_meta_nonce: ({user}: {user: string}, options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a get_rate_limit transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the active per-ledger invocation cap. A value of `0` means
   * rate limiting is disabled.
   */
  get_rate_limit: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a get_role_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the administrative role governing the specified role.
   */
  get_role_admin: ({role}: {role: Role}, options?: MethodOptions) => Promise<AssembledTransaction<Role>>

  /**
   * Construct and simulate a is_blacklisted transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns whether an address is blacklisted.
   */
  is_blacklisted: ({address}: {address: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a recover_tokens transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Recovers tokens accidentally sent directly to the contract address. Admin-only.
   */
  recover_tokens: ({token, amount}: {token: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a route_payments transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Routes multiple payments in a single transaction. If any payment fails,
   * the entire batch is reverted atomically.
   */
  route_payments: ({payments}: {payments: Array<Payment>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_fee_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Alias for `set_fee_config_legacy`. Admin-only.
   */
  set_fee_config: ({fee_bps, fee_cap}: {fee_bps: i128, fee_cap: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_governance transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sets the governance contract address. After this call, only the governance
   * contract can update fees. Admin-only — can only be set once per governance cycle.
   */
  set_governance: ({gov}: {gov: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_kyc_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Configures the trusted KYC oracle and the high-value payment threshold. ComplianceOfficer-protected.
   */
  set_kyc_config: ({oracle, threshold}: {oracle: string, threshold: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_rate_limit transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sets the maximum number of payment invocations a single sender may
   * make per ledger sequence. Admin-only.
   */
  set_rate_limit: ({max_calls_per_ledger}: {max_calls_per_ledger: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a transfer_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Transfers admin rights to a new address. Requires current SuperAdmin authorization.
   */
  transfer_admin: ({new_admin}: {new_admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a approve_upgrade transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Records `signer`'s authorization of an upgrade to `new_wasm_hash`.
   */
  approve_upgrade: ({signer, new_wasm_hash}: {signer: string, new_wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_pause_level transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the current tiered circuit-breaker pause level (issue #890).
   */
  get_pause_level: (options?: MethodOptions) => Promise<AssembledTransaction<PauseLevel>>

  /**
   * Construct and simulate a get_role_member transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the primary designated member address for a role, if one is configured.
   */
  get_role_member: ({role}: {role: Role}, options?: MethodOptions) => Promise<AssembledTransaction<Option<string>>>

  /**
   * Construct and simulate a get_user_record transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns a sender's combined routing record: the amount accumulated in
   * the current 24-hour window and their cumulative lifetime volume
   * (issue #663).
   */
  get_user_record: ({user}: {user: string}, options?: MethodOptions) => Promise<AssembledTransaction<UserRecord>>

  /**
   * Construct and simulate a get_user_volume transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the cumulative amount a given sender has routed through the contract.
   */
  get_user_volume: ({user}: {user: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a renew_heartbeat transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Renews the dead man's switch heartbeat on behalf of the configured
   * heartbeat operator (issue #889).
   */
  renew_heartbeat: ({operator}: {operator: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_pause_level transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sets the tiered circuit-breaker pause level (issue #890).
   */
  set_pause_level: ({level}: {level: PauseLevel}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a withdraw_refund transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Withdraws a specific amount from the user's internal refund balance.
   */
  withdraw_refund: ({user, token, amount}: {user: string, token: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a deposit_to_yield transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Deposits idle treasury funds into the configured lending protocol.
   */
  deposit_to_yield: ({token, amount}: {token: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a emergency_freeze transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Instantly freezes the contract, blocking all payments and timelock
   * executions.  This is the emergency last resort when an admin key is
   * known to be compromised.
   */
  emergency_freeze: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_archive_info transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the Merkle root and metadata for an archive epoch, or `None`
   * if no archive exists for that epoch.
   */
  get_archive_info: ({epoch}: {epoch: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Option<readonly [Buffer, ArchiveMetadata]>>>

  /**
   * Construct and simulate a get_fee_proposal transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_fee_proposal: ({proposal_id}: {proposal_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Option<FeeProposal>>>

  /**
   * Construct and simulate a set_price_oracle transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Configures the price-feed oracle contract address. ComplianceOfficer-protected.
   */
  set_price_oracle: ({oracle}: {oracle: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a blacklist_address transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Adds an address to the blacklist. ComplianceOfficer-protected.
   */
  blacklist_address: ({address}: {address: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a claim_all_refunds transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Claims and withdraws the entire available refund balance for a user and token.
   */
  claim_all_refunds: ({user, token}: {user: string, token: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a get_archive_epoch transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the current archive epoch counter (0 = no epochs committed yet).
   */
  get_archive_epoch: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a get_kyc_threshold transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the configured KYC threshold, or `None` when enforcement is off.
   */
  get_kyc_threshold: (options?: MethodOptions) => Promise<AssembledTransaction<Option<i128>>>

  /**
   * Construct and simulate a get_queued_action transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the pending `TimelockEntry` for the given nonce, or an error if
   * it does not exist.
   */
  get_queued_action: ({nonce}: {nonce: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<TimelockEntry>>>

  /**
   * Construct and simulate a is_dex_registered transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns whether a DEX router is approved for swap routing.
   */
  is_dex_registered: ({dex}: {dex: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a emergency_withdraw transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin-only emergency withdrawal of tokens held by this contract.
   */
  emergency_withdraw: ({token, amount}: {token: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_fallback_price transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the stored fallback price for a (base, quote) asset pair, if any.
   */
  get_fallback_price: ({base_asset, quote_asset}: {base_asset: string, quote_asset: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<PriceData>>>

  /**
   * Construct and simulate a get_refund_balance transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the available internal refund balance for a user and token.
   */
  get_refund_balance: ({user, token}: {user: string, token: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a get_yield_position transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the tracked principal deposited for `token`.
   */
  get_yield_position: ({token}: {token: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a propose_fee_change transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Creates a fee proposal weighted by governance-token balances.
   */
  propose_fee_change: ({proposer, fee_bps, fee_cap, voting_period}: {proposer: string, fee_bps: i128, fee_cap: i128, voting_period: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a route_payment_meta transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Routes a payment authorised by an off-chain relayer's Ed25519 signature
   * instead of the sender's on-chain authorization.
   */
  route_payment_meta: ({sender, signer_pubkey, recipient, token_address, amount, nonce, deadline, signature}: {sender: string, signer_pubkey: Buffer, recipient: string, token_address: string, amount: i128, nonce: u64, deadline: u64, signature: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_fallback_price transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Stores an admin-supplied fallback price for a (base, quote) asset pair.
   * ComplianceOfficer-protected.
   */
  set_fallback_price: ({base_asset, quote_asset, fallback_price, decimals}: {base_asset: string, quote_asset: string, fallback_price: i128, decimals: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_yield_protocol transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Configures the lending protocol used for treasury yield operations. TreasuryManager-protected.
   */
  set_yield_protocol: ({protocol}: {protocol: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a add_supported_token transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Records a token as supported (no-op; routing accepts any token contract ID).
   */
  add_supported_token: ({token}: {token: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a commit_archive_root transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Commits a SHA-256 Merkle root of a batch of payment-record snapshots
   * into persistent storage, opening a new archive epoch.
   */
  commit_archive_root: ({root, leaves, description}: {root: Buffer, leaves: Array<ArchiveLeaf>, description: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a get_multisig_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the current multi-signature admin group.
   */
  get_multisig_config: (options?: MethodOptions) => Promise<AssembledTransaction<Result<MultisigConfig>>>

  /**
   * Construct and simulate a migrate_user_record transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Permissionless migration of a sender's legacy pre-#663 split entries
   * (`UserSpending` + `UserVolume`) into the single packed `UserRecord`
   * (issue #663).
   */
  migrate_user_record: ({user}: {user: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a remove_backup_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Disables the dead man's switch, removing the backup admin and its
   * claim window. The inactivity timeout is left in storage untouched so
   * a later re-arming (via timelock) can reuse it.
   */
  remove_backup_admin: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a route_multihop_swap transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Routes a payment through a multi-hop swap path on a registered DEX.
   */
  route_multihop_swap: ({sender, recipient, dex, amount_in, path, floors}: {sender: string, recipient: string, dex: string, amount_in: i128, path: Array<string>, floors: Array<i128>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a set_multisig_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Configures the multi-signature admin group that authorizes upgrades.
   */
  set_multisig_config: ({signers, threshold}: {signers: Array<string>, threshold: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a unblacklist_address transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Removes an address from the blacklist. ComplianceOfficer-protected.
   */
  unblacklist_address: ({address}: {address: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a withdraw_from_yield transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Withdraws treasury principal from the configured lending protocol. TreasuryManager-protected.
   */
  withdraw_from_yield: ({token, amount}: {token: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a configure_governance transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Configures the DAO token and minimum voting weight for fee proposals.
   * This administrative bootstrap does not itself change fees; subsequent
   * fee changes can be made through the proposal lifecycle.
   */
  configure_governance: ({governance_token, quorum}: {governance_token: string, quorum: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_dead_mans_switch transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the dead man's switch configuration.
   */
  get_dead_mans_switch: (options?: MethodOptions) => Promise<AssembledTransaction<readonly [Option<string>, u64, u64, u64]>>

  /**
   * Construct and simulate a get_max_slippage_bps transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the maximum tolerated swap slippage in basis points.
   */
  get_max_slippage_bps: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a set_max_slippage_bps transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sets the maximum tolerated swap slippage. Admin-only.
   */
  set_max_slippage_bps: ({max_slippage_bps}: {max_slippage_bps: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a execute_batch_actions transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Executes a batch of previously queued timelock actions identified by
   * `nonces`, in order.
   */
  execute_batch_actions: ({nonces}: {nonces: Array<u64>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_effective_fee_bps transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the effective fee_bps for a sender after applying any
   * volume-based tiered discount.
   */
  get_effective_fee_bps: ({sender}: {sender: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a get_upgrade_approvals transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the signers whose approval of an upgrade to `new_wasm_hash`
   * currently counts.
   */
  get_upgrade_approvals: ({new_wasm_hash}: {new_wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Array<string>>>

  /**
   * Construct and simulate a is_upgrade_authorized transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns whether an upgrade to `new_wasm_hash` is already authorized.
   */
  is_upgrade_authorized: ({new_wasm_hash}: {new_wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<boolean>>>

  /**
   * Construct and simulate a set_fee_config_legacy transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Updates the fee basis points and fee cap.
   * Requires governance authority if a governance address is set; otherwise admin-only.
   */
  set_fee_config_legacy: ({fee_bps, fee_cap}: {fee_bps: i128, fee_cap: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_platform_treasury transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Updates the treasury address that receives the platform fee.
   */
  set_platform_treasury: ({new_treasury}: {new_treasury: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_heartbeat_operator transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the currently designated heartbeat operator, if any.
   */
  get_heartbeat_operator: (options?: MethodOptions) => Promise<AssembledTransaction<Option<string>>>

  /**
   * Construct and simulate a prune_archived_entries transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Deletes on-chain ledger entries committed via `commit_archive_root`.
   */
  prune_archived_entries: ({committed_epoch, leaves}: {committed_epoch: u64, leaves: Array<ArchiveLeaf>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u32>>>

  /**
   * Construct and simulate a set_heartbeat_operator transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Appoints `operator` as the designated heartbeat renewal address.
   */
  set_heartbeat_operator: ({operator}: {operator: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a approve_multisig_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Records an existing multisig member's approval of a proposed signer
   * set and threshold. The current threshold must approve before the admin
   * can apply the change with `set_multisig_config`.
   */
  approve_multisig_config: ({signers, threshold, signer}: {signers: Array<string>, threshold: u32, signer: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u32>>>

  /**
   * Construct and simulate a revoke_upgrade_approval transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Withdraws a signer's previously recorded approval of an upgrade.
   */
  revoke_upgrade_approval: ({signer, new_wasm_hash}: {signer: string, new_wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a route_payment_with_swap transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Routes a payment in any token, swapping it into the recipient's
   * preferred token on the way.
   */
  route_payment_with_swap: ({payment}: {payment: SwapPayment}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a set_staleness_threshold transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sets the maximum age (in seconds) a price reading may have before it is
   * considered stale. ComplianceOfficer-protected.
   */
  set_staleness_threshold: ({threshold_secs}: {threshold_secs: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_rate_limit_remaining transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns how many more payment invocations `sender` can make in the
   * current ledger under the active cap.
   */
  get_rate_limit_remaining: ({sender}: {sender: string}, options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a route_payment_with_quote transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Settles a maker-signed cross-currency quote. The sender pays the
   * quoted input to the maker, who supplies the quoted output directly to
   * the recipient.
   */
  route_payment_with_quote: ({sender, recipient, quote, maker_pubkey, signature}: {sender: string, recipient: string, quote: Quote, maker_pubkey: Buffer, signature: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a route_payments_with_swap transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Routes several swap-routed payments in a single transaction. If any
   * payment fails, the entire batch is reverted atomically, including any
   * swaps that already executed earlier in the batch.
   */
  route_payments_with_swap: ({payments}: {payments: Array<SwapPayment>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a set_rate_limit_whitelist transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Whitelists an address, exempting it from the per-ledger invocation cap
   * so legitimate high-volume senders are never throttled. Admin-only.
   */
  set_rate_limit_whitelist: ({address}: {address: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_pair_max_slippage_bps transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the configured cap for `(token_in, token_out)`, or the global
   * cap when no pair override exists. Invalid stored overrides fail closed.
   */
  get_pair_max_slippage_bps: ({token_in, token_out}: {token_in: string, token_out: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a is_rate_limit_whitelisted transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns whether an address is exempt from the rate limiter.
   */
  is_rate_limit_whitelisted: ({address}: {address: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a remove_heartbeat_operator transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Removes the designated heartbeat operator.
   */
  remove_heartbeat_operator: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_backup_admin_internal transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Arms the dead man's switch directly (bypassing the timelock).
   */
  set_backup_admin_internal: ({backup, timeout_seconds}: {backup: string, timeout_seconds: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_pair_max_slippage_bps transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sets a pair-specific slippage cap. Prefer the timelocked
   * `SetPairMaxSlippageBps` action for production configuration.
   */
  set_pair_max_slippage_bps: ({token_in, token_out, max_slippage_bps}: {token_in: string, token_out: string, max_slippage_bps: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a is_dead_mans_switch_expired transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns `true` if the dead man's switch is armed (a backup admin is
   * configured) and the timeout has elapsed, i.e. `claim_admin` would
   * currently succeed for the backup.
   */
  is_dead_mans_switch_expired: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a remove_rate_limit_whitelist transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Removes an address from the rate-limit whitelist, restoring the
   * standard per-ledger cap for it. Admin-only.
   */
  remove_rate_limit_whitelist: ({address}: {address: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a route_payment_with_swap_raw transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Swaps `token_in` through a caller-supplied DEX path and routes the
   * resulting `token_out` to the recipient. The DEX adapter must return the
   * received output and any unused input as `[received, unused]`; unused
   * input is credited to the sender's refund balance.
   *
   * # Panics
   * Panics if the DEX router returns a swap result with fewer than 2 elements,
   * or if `swap_result.get(0)` or `swap_result.get(1)` returns `None`.
   */
  route_payment_with_swap_raw: ({sender, recipient, dex_router, token_in, token_out, amount_in, path, min_amount_out}: {sender: string, recipient: string, dex_router: string, token_in: string, token_out: string, amount_in: i128, path: Array<string>, min_amount_out: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a route_split_payment_with_swap transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Routes a payment through multiple DEX pools using split routing.
   */
  route_split_payment_with_swap: ({sender, recipient, sell_token, buy_token, amount_in, splits}: {sender: string, recipient: string, sell_token: string, buy_token: string, amount_in: i128, splits: Array<SplitRoute>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(null, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAAAAAEhSb3V0ZXMgYSBwYXltZW50IGZyb20gYSBzZW5kZXIgdG8gYSByZWNpcGllbnQsIGRlZHVjdGluZyBhIHBsYXRmb3JtIGZlZS4AAAAEcGluZwAAAAAAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAADxSZXR1cm5zIHRoZSBjdXJyZW50IHByb3RvY29sIGZlZSBwZXJjZW50YWdlIGluIGJhc2lzIHBvaW50cy4AAAAHZ2V0X2ZlZQAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAIBSZXBsYWNlcyB0aGlzIGNvbnRyYWN0J3MgV0FTTSB3aXRoIGEgcHJldmlvdXNseSB1cGxvYWRlZCB2ZXJzaW9uLCBvbmNlCnRoZSBtdWx0aS1zaWduYXR1cmUgZ3JvdXAgaGFzIGF1dGhvcml6ZWQgdGhhdCBleGFjdCBoYXNoLgAAAAd1cGdyYWRlAAAAAAEAAAAAAAAADW5ld193YXNtX2hhc2gAAAAAAAPuAAAAIAAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAB1SZXR1cm5zIHRoZSBjb250cmFjdCB2ZXJzaW9uLgAAAAAAAAd2ZXJzaW9uAAAAAAAAAAABAAAAEA==",
        "AAAAAAAAAEBRdWVyaWVzIHdoZXRoZXIgYSBnaXZlbiBhY2NvdW50IGhvbGRzIGFuIGFjdGl2ZSByb2xlIGFzc2lnbm1lbnQuAAAACGhhc19yb2xlAAAAAgAAAAAAAAAHYWNjb3VudAAAAAATAAAAAAAAAARyb2xlAAAH0AAAAARSb2xlAAAAAQAAAAE=",
        "AAAAAAAAAD5SZW1vdmVzIHRoZSBmcm96ZW4gc3RhdGUsIHJlc3RvcmluZyBub3JtYWwgY29udHJhY3Qgb3BlcmF0aW9uLgAAAAAACHVuZnJlZXplAAAAAAAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAACJSZXR1cm5zIHRoZSBjdXJyZW50IGFkbWluIGFkZHJlc3MuAAAAAAAJZ2V0X2FkbWluAAAAAAAAAAAAAAEAAAPoAAAAEw==",
        "AAAAAAAAAJVGZXRjaGVzIHRoZSBjdXJyZW50IGV4Y2hhbmdlIHJhdGUgZm9yIGEgYChiYXNlX2Fzc2V0LCBxdW90ZV9hc3NldClgCnBhaXIgZnJvbSB0aGUgY29uZmlndXJlZCBwcmljZS1mZWVkIG9yYWNsZSwgdmFsaWRhdGVzIGl0LCBhbmQgcmV0dXJucwp0aGUgcmVzdWx0LgAAAAAAAAlnZXRfcHJpY2UAAAAAAAACAAAAAAAAAApiYXNlX2Fzc2V0AAAAAAATAAAAAAAAAAtxdW90ZV9hc3NldAAAAAATAAAAAQAAA+kAAAfQAAAACVByaWNlRGF0YQAAAAAAAAM=",
        "AAAAAAAAADFSZXR1cm5zIHdoZXRoZXIgdGhlIGNvbnRyYWN0IGlzIGN1cnJlbnRseSBmcm96ZW4uAAAAAAAACWlzX2Zyb3plbgAAAAAAAAAAAAABAAAAAQ==",
        "AAAAAAAAADFSZXR1cm5zIHdoZXRoZXIgdGhlIGNvbnRyYWN0IGlzIGN1cnJlbnRseSBwYXVzZWQuAAAAAAAACWlzX3BhdXNlZAAAAAAAAAAAAAABAAAAAQ==",
        "AAAAAAAAACZTZXQgYSBuZXcgYWRtaW4uIFN1cGVyQWRtaW4tcHJvdGVjdGVkLgAAAAAACXNldF9hZG1pbgAAAAAAAAEAAAAAAAAACW5ld19hZG1pbgAAAAAAABMAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAADhQYXVzZXMgb3IgdW5wYXVzZXMgdGhlIHBheW1lbnQgcm91dGVyLiBQYXVzZXItcHJvdGVjdGVkLgAAAAlzZXRfcGF1c2UAAAAAAAABAAAAAAAAAAZwYXVzZWQAAAAAAAEAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAChHcmFudHMgYW4gb3BlcmF0aW9uYWwgcm9sZSB0byBgZ3JhbnRlZWAuAAAACmdyYW50X3JvbGUAAAAAAAMAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAHZ3JhbnRlZQAAAAATAAAAAAAAAARyb2xlAAAH0AAAAARSb2xlAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAD9DaXJjdWl0LWJyZWFrZXIgZ3VhcmQgYXBwbGllZCB0byBldmVyeSBub24tZXNzZW50aWFsIG9wZXJhdGlvbi4AAAAACmluaXRpYWxpemUAAAAAAAUAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAARcGxhdGZvcm1fdHJlYXN1cnkAAAAAAAATAAAAAAAAAAdmZWVfYnBzAAAAAAsAAAAAAAAAB2ZlZV9jYXAAAAAACwAAAAAAAAAKbWF4X2Ftb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAKdBc2tzIGEgcmVnaXN0ZXJlZCBERVggaG93IG11Y2ggYGJ1eV90b2tlbmAgYSBzd2FwIHdvdWxkIHJldHVybiwgYW5kCmRlcml2ZXMgdGhlIGBtaW5fYW1vdW50X291dGAgdGhlIHNlbmRlciBzaG91bGQgdXNlIGZyb20gdGhlIGNvbnRyYWN0J3MKY29uZmlndXJlZCBzbGlwcGFnZSBjZWlsaW5nLgAAAAAKcXVvdGVfc3dhcAAAAAAABAAAAAAAAAADZGV4AAAAABMAAAAAAAAACnNlbGxfdG9rZW4AAAAAABMAAAAAAAAACWJ1eV90b2tlbgAAAAAAABMAAAAAAAAACWFtb3VudF9pbgAAAAAAAAsAAAABAAAD6QAAB9AAAAAJU3dhcFF1b3RlAAAAAAAAAw==",
        "AAAAAAAAAChBbGlhcyBmb3IgYHNldF9wYXVzZWAuIFBhdXNlci1wcm90ZWN0ZWQuAAAACnNldF9wYXVzZWQAAAAAAAEAAAAAAAAABnBhdXNlZAAAAAAAAQAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAD9HcmFudHMgYW4gb3BlcmF0aW9uYWwgcm9sZSB0byBhbiBhY2NvdW50LiBTdXBlckFkbWluLXByb3RlY3RlZC4AAAAAC2Fzc2lnbl9yb2xlAAAAAAIAAAAAAAAAB2FjY291bnQAAAAAEwAAAAAAAAAEcm9sZQAAB9AAAAAEUm9sZQAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAMtEZWFkIG1hbidzIHN3aXRjaCBjbGFpbTogdHJhbnNmZXJzIGFkbWluIHJpZ2h0cyB0byBgY2xhaW1hbnRgIGlmIHRoZXkKYXJlIHRoZSBjb25maWd1cmVkIGJhY2t1cCBhZG1pbiBhbmQgdGhlIGFkbWluIGhhcyBub3QgcGluZ2VkIChkaXJlY3RseQpvciB2aWEgcm91dGluZyBhIHBheW1lbnQpIGZvciBhdCBsZWFzdCB0aGUgY29uZmlndXJlZCB0aW1lb3V0LgAAAAALY2xhaW1fYWRtaW4AAAAAAQAAAAAAAAAIY2xhaW1hbnQAAAATAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAACtSZXZva2VzIGFuIG9wZXJhdGlvbmFsIHJvbGUgZnJvbSBgZ3JhbnRlZWAuAAAAAAtyZXZva2Vfcm9sZQAAAAADAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAB2dyYW50ZWUAAAAAEwAAAAAAAAAEcm9sZQAAB9AAAAAEUm9sZQAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAHFVcGRhdGVzIHRoZSBmZWUgYmFzaXMgcG9pbnRzLgpSZXF1aXJlcyBnb3Zlcm5hbmNlIGF1dGhvcml0eSBpZiBhIGdvdmVybmFuY2UgYWRkcmVzcyBpcyBzZXQ7IG90aGVyd2lzZSBhZG1pbi1vbmx5LgAAAAAAAAtzZXRfZmVlX2JwcwAAAAABAAAAAAAAAAtuZXdfZmVlX2JwcwAAAAALAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAADxRdWV1ZXMgYW4gYWRtaW4gYWN0aW9uIHRvIGJlIGV4ZWN1dGVkIGFmdGVyIGEgMjQtaG91ciBkZWxheS4AAAAMcXVldWVfYWN0aW9uAAAAAQAAAAAAAAAGYWN0aW9uAAAAAAfQAAAACkFjdGlvblR5cGUAAAAAAAEAAAPpAAAABgAAAAM=",
        "AAAAAAAAAEBBbGxvd3Mgc3dhcCByb3V0aW5nIHRvIGludm9rZSBhIERFWCByb3V0ZXIgY29udHJhY3QuIEFkbWluLW9ubHkuAAAADHJlZ2lzdGVyX2RleAAAAAEAAAAAAAAAA2RleAAAAAATAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAADtDYW5jZWxzIGEgcGVuZGluZyB0aW1lbG9jayBlbnRyeSBiZWZvcmUgaXQgY2FuIGJlIGV4ZWN1dGVkLgAAAAANY2FuY2VsX2FjdGlvbgAAAAAAAAEAAAAAAAAABW5vbmNlAAAAAAAABgAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAFlDbGFpbXMgYWxsIGN1cnJlbnRseSBhdmFpbGFibGUgeWllbGQgdG8gdGhlIHBsYXRmb3JtIHRyZWFzdXJ5LiBUcmVhc3VyeU1hbmFnZXItcHJvdGVjdGVkLgAAAAAAAA1oYXJ2ZXN0X3lpZWxkAAAAAAAAAQAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAA+kAAAALAAAAAw==",
        "AAAAAAAAAEhSb3V0ZXMgYSBwYXltZW50IGZyb20gYSBzZW5kZXIgdG8gYSByZWNpcGllbnQsIGRlZHVjdGluZyBhIHBsYXRmb3JtIGZlZS4AAAANcm91dGVfcGF5bWVudAAAAAAAAAQAAAAAAAAABnNlbmRlcgAAAAAAEwAAAAAAAAAJcmVjaXBpZW50AAAAAAAAEwAAAAAAAAANdG9rZW5fYWRkcmVzcwAAAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAD5TZXRzIHRoZSBtaW5pbXVtIGFsbG93ZWQgcm91dGluZyBhbW91bnQuIEZlZU1hbmFnZXItcHJvdGVjdGVkLgAAAAAADXNldF9taW5fbGltaXQAAAAAAAABAAAAAAAAAAltaW5fbGltaXQAAAAAAAALAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAEJEaXNjYXJkcyBldmVyeSBhcHByb3ZhbCBjb2xsZWN0ZWQgZm9yIGBuZXdfd2FzbV9oYXNoYC4gQWRtaW4tb25seS4AAAAAAA5jYW5jZWxfdXBncmFkZQAAAAAAAQAAAAAAAAANbmV3X3dhc21faGFzaAAAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAENTdG9wcyBzd2FwIHJvdXRpbmcgZnJvbSBpbnZva2luZyBhIERFWCByb3V0ZXIgY29udHJhY3QuIEFkbWluLW9ubHkuAAAAAA5kZXJlZ2lzdGVyX2RleAAAAAAAAQAAAAAAAAADZGV4AAAAABMAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAADpFeGVjdXRlcyBhIHByZXZpb3VzbHkgcXVldWVkIGFjdGlvbiBpZGVudGlmaWVkIGJ5IGBub25jZWAuAAAAAAAOZXhlY3V0ZV9hY3Rpb24AAAAAAAEAAAAAAAAABW5vbmNlAAAAAAAABgAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAADZSZXR1cm5zIHRoZSBjdXJyZW50IG1ldGEtdHJhbnNhY3Rpb24gbm9uY2UgZm9yIGEgdXNlci4AAAAAAA5nZXRfbWV0YV9ub25jZQAAAAAAAQAAAAAAAAAEdXNlcgAAABMAAAABAAAABg==",
        "AAAAAAAAAF1SZXR1cm5zIHRoZSBhY3RpdmUgcGVyLWxlZGdlciBpbnZvY2F0aW9uIGNhcC4gQSB2YWx1ZSBvZiBgMGAgbWVhbnMKcmF0ZSBsaW1pdGluZyBpcyBkaXNhYmxlZC4AAAAAAAAOZ2V0X3JhdGVfbGltaXQAAAAAAAAAAAABAAAABA==",
        "AAAAAAAAAD1SZXR1cm5zIHRoZSBhZG1pbmlzdHJhdGl2ZSByb2xlIGdvdmVybmluZyB0aGUgc3BlY2lmaWVkIHJvbGUuAAAAAAAADmdldF9yb2xlX2FkbWluAAAAAAABAAAAAAAAAARyb2xlAAAH0AAAAARSb2xlAAAAAQAAB9AAAAAEUm9sZQ==",
        "AAAAAAAAACpSZXR1cm5zIHdoZXRoZXIgYW4gYWRkcmVzcyBpcyBibGFja2xpc3RlZC4AAAAAAA5pc19ibGFja2xpc3RlZAAAAAAAAQAAAAAAAAAHYWRkcmVzcwAAAAATAAAAAQAAAAE=",
        "AAAAAAAAAE9SZWNvdmVycyB0b2tlbnMgYWNjaWRlbnRhbGx5IHNlbnQgZGlyZWN0bHkgdG8gdGhlIGNvbnRyYWN0IGFkZHJlc3MuIEFkbWluLW9ubHkuAAAAAA5yZWNvdmVyX3Rva2VucwAAAAAAAgAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAHBSb3V0ZXMgbXVsdGlwbGUgcGF5bWVudHMgaW4gYSBzaW5nbGUgdHJhbnNhY3Rpb24uIElmIGFueSBwYXltZW50IGZhaWxzLAp0aGUgZW50aXJlIGJhdGNoIGlzIHJldmVydGVkIGF0b21pY2FsbHkuAAAADnJvdXRlX3BheW1lbnRzAAAAAAABAAAAAAAAAAhwYXltZW50cwAAA+oAAAfQAAAAB1BheW1lbnQAAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAC5BbGlhcyBmb3IgYHNldF9mZWVfY29uZmlnX2xlZ2FjeWAuIEFkbWluLW9ubHkuAAAAAAAOc2V0X2ZlZV9jb25maWcAAAAAAAIAAAAAAAAAB2ZlZV9icHMAAAAACwAAAAAAAAAHZmVlX2NhcAAAAAALAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAJ5TZXRzIHRoZSBnb3Zlcm5hbmNlIGNvbnRyYWN0IGFkZHJlc3MuIEFmdGVyIHRoaXMgY2FsbCwgb25seSB0aGUgZ292ZXJuYW5jZQpjb250cmFjdCBjYW4gdXBkYXRlIGZlZXMuIEFkbWluLW9ubHkg4oCUIGNhbiBvbmx5IGJlIHNldCBvbmNlIHBlciBnb3Zlcm5hbmNlIGN5Y2xlLgAAAAAADnNldF9nb3Zlcm5hbmNlAAAAAAABAAAAAAAAAANnb3YAAAAAEwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAGRDb25maWd1cmVzIHRoZSB0cnVzdGVkIEtZQyBvcmFjbGUgYW5kIHRoZSBoaWdoLXZhbHVlIHBheW1lbnQgdGhyZXNob2xkLiBDb21wbGlhbmNlT2ZmaWNlci1wcm90ZWN0ZWQuAAAADnNldF9reWNfY29uZmlnAAAAAAACAAAAAAAAAAZvcmFjbGUAAAAAABMAAAAAAAAACXRocmVzaG9sZAAAAAAAAAsAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAGhTZXRzIHRoZSBtYXhpbXVtIG51bWJlciBvZiBwYXltZW50IGludm9jYXRpb25zIGEgc2luZ2xlIHNlbmRlciBtYXkKbWFrZSBwZXIgbGVkZ2VyIHNlcXVlbmNlLiBBZG1pbi1vbmx5LgAAAA5zZXRfcmF0ZV9saW1pdAAAAAAAAQAAAAAAAAAUbWF4X2NhbGxzX3Blcl9sZWRnZXIAAAAEAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAFNUcmFuc2ZlcnMgYWRtaW4gcmlnaHRzIHRvIGEgbmV3IGFkZHJlc3MuIFJlcXVpcmVzIGN1cnJlbnQgU3VwZXJBZG1pbiBhdXRob3JpemF0aW9uLgAAAAAOdHJhbnNmZXJfYWRtaW4AAAAAAAEAAAAAAAAACW5ld19hZG1pbgAAAAAAABMAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAEJSZWNvcmRzIGBzaWduZXJgJ3MgYXV0aG9yaXphdGlvbiBvZiBhbiB1cGdyYWRlIHRvIGBuZXdfd2FzbV9oYXNoYC4AAAAAAA9hcHByb3ZlX3VwZ3JhZGUAAAAAAgAAAAAAAAAGc2lnbmVyAAAAAAATAAAAAAAAAA1uZXdfd2FzbV9oYXNoAAAAAAAD7gAAACAAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAERSZXR1cm5zIHRoZSBjdXJyZW50IHRpZXJlZCBjaXJjdWl0LWJyZWFrZXIgcGF1c2UgbGV2ZWwgKGlzc3VlICM4OTApLgAAAA9nZXRfcGF1c2VfbGV2ZWwAAAAAAAAAAAEAAAfQAAAAClBhdXNlTGV2ZWwAAA==",
        "AAAAAAAAAE9SZXR1cm5zIHRoZSBwcmltYXJ5IGRlc2lnbmF0ZWQgbWVtYmVyIGFkZHJlc3MgZm9yIGEgcm9sZSwgaWYgb25lIGlzIGNvbmZpZ3VyZWQuAAAAAA9nZXRfcm9sZV9tZW1iZXIAAAAAAQAAAAAAAAAEcm9sZQAAB9AAAAAEUm9sZQAAAAEAAAPoAAAAEw==",
        "AAAAAAAAAJNSZXR1cm5zIGEgc2VuZGVyJ3MgY29tYmluZWQgcm91dGluZyByZWNvcmQ6IHRoZSBhbW91bnQgYWNjdW11bGF0ZWQgaW4KdGhlIGN1cnJlbnQgMjQtaG91ciB3aW5kb3cgYW5kIHRoZWlyIGN1bXVsYXRpdmUgbGlmZXRpbWUgdm9sdW1lCihpc3N1ZSAjNjYzKS4AAAAAD2dldF91c2VyX3JlY29yZAAAAAABAAAAAAAAAAR1c2VyAAAAEwAAAAEAAAfQAAAAClVzZXJSZWNvcmQAAA==",
        "AAAAAAAAAE1SZXR1cm5zIHRoZSBjdW11bGF0aXZlIGFtb3VudCBhIGdpdmVuIHNlbmRlciBoYXMgcm91dGVkIHRocm91Z2ggdGhlIGNvbnRyYWN0LgAAAAAAAA9nZXRfdXNlcl92b2x1bWUAAAAAAQAAAAAAAAAEdXNlcgAAABMAAAABAAAACw==",
        "AAAAAAAAAGNSZW5ld3MgdGhlIGRlYWQgbWFuJ3Mgc3dpdGNoIGhlYXJ0YmVhdCBvbiBiZWhhbGYgb2YgdGhlIGNvbmZpZ3VyZWQKaGVhcnRiZWF0IG9wZXJhdG9yIChpc3N1ZSAjODg5KS4AAAAAD3JlbmV3X2hlYXJ0YmVhdAAAAAABAAAAAAAAAAhvcGVyYXRvcgAAABMAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAADlTZXRzIHRoZSB0aWVyZWQgY2lyY3VpdC1icmVha2VyIHBhdXNlIGxldmVsIChpc3N1ZSAjODkwKS4AAAAAAAAPc2V0X3BhdXNlX2xldmVsAAAAAAEAAAAAAAAABWxldmVsAAAAAAAH0AAAAApQYXVzZUxldmVsAAAAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAERXaXRoZHJhd3MgYSBzcGVjaWZpYyBhbW91bnQgZnJvbSB0aGUgdXNlcidzIGludGVybmFsIHJlZnVuZCBiYWxhbmNlLgAAAA93aXRoZHJhd19yZWZ1bmQAAAAAAwAAAAAAAAAEdXNlcgAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAEJEZXBvc2l0cyBpZGxlIHRyZWFzdXJ5IGZ1bmRzIGludG8gdGhlIGNvbmZpZ3VyZWQgbGVuZGluZyBwcm90b2NvbC4AAAAAABBkZXBvc2l0X3RvX3lpZWxkAAAAAgAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAJ9JbnN0YW50bHkgZnJlZXplcyB0aGUgY29udHJhY3QsIGJsb2NraW5nIGFsbCBwYXltZW50cyBhbmQgdGltZWxvY2sKZXhlY3V0aW9ucy4gIFRoaXMgaXMgdGhlIGVtZXJnZW5jeSBsYXN0IHJlc29ydCB3aGVuIGFuIGFkbWluIGtleSBpcwprbm93biB0byBiZSBjb21wcm9taXNlZC4AAAAAEGVtZXJnZW5jeV9mcmVlemUAAAAAAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAGlSZXR1cm5zIHRoZSBNZXJrbGUgcm9vdCBhbmQgbWV0YWRhdGEgZm9yIGFuIGFyY2hpdmUgZXBvY2gsIG9yIGBOb25lYAppZiBubyBhcmNoaXZlIGV4aXN0cyBmb3IgdGhhdCBlcG9jaC4AAAAAAAAQZ2V0X2FyY2hpdmVfaW5mbwAAAAEAAAAAAAAABWVwb2NoAAAAAAAABgAAAAEAAAPoAAAD7QAAAAIAAAPuAAAAIAAAB9AAAAAPQXJjaGl2ZU1ldGFkYXRhAA==",
        "AAAAAAAAAAAAAAAQZ2V0X2ZlZV9wcm9wb3NhbAAAAAEAAAAAAAAAC3Byb3Bvc2FsX2lkAAAAAAYAAAABAAAD6AAAB9AAAAALRmVlUHJvcG9zYWwA",
        "AAAAAAAAAE9Db25maWd1cmVzIHRoZSBwcmljZS1mZWVkIG9yYWNsZSBjb250cmFjdCBhZGRyZXNzLiBDb21wbGlhbmNlT2ZmaWNlci1wcm90ZWN0ZWQuAAAAABBzZXRfcHJpY2Vfb3JhY2xlAAAAAQAAAAAAAAAGb3JhY2xlAAAAAAATAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAD5BZGRzIGFuIGFkZHJlc3MgdG8gdGhlIGJsYWNrbGlzdC4gQ29tcGxpYW5jZU9mZmljZXItcHJvdGVjdGVkLgAAAAAAEWJsYWNrbGlzdF9hZGRyZXNzAAAAAAAAAQAAAAAAAAAHYWRkcmVzcwAAAAATAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAE5DbGFpbXMgYW5kIHdpdGhkcmF3cyB0aGUgZW50aXJlIGF2YWlsYWJsZSByZWZ1bmQgYmFsYW5jZSBmb3IgYSB1c2VyIGFuZCB0b2tlbi4AAAAAABFjbGFpbV9hbGxfcmVmdW5kcwAAAAAAAAIAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAD6QAAAAsAAAAD",
        "AAAAAAAAAEhSZXR1cm5zIHRoZSBjdXJyZW50IGFyY2hpdmUgZXBvY2ggY291bnRlciAoMCA9IG5vIGVwb2NocyBjb21taXR0ZWQgeWV0KS4AAAARZ2V0X2FyY2hpdmVfZXBvY2gAAAAAAAAAAAAAAQAAAAY=",
        "AAAAAAAAAEhSZXR1cm5zIHRoZSBjb25maWd1cmVkIEtZQyB0aHJlc2hvbGQsIG9yIGBOb25lYCB3aGVuIGVuZm9yY2VtZW50IGlzIG9mZi4AAAARZ2V0X2t5Y190aHJlc2hvbGQAAAAAAAAAAAAAAQAAA+gAAAAL",
        "AAAAAAAAAFpSZXR1cm5zIHRoZSBwZW5kaW5nIGBUaW1lbG9ja0VudHJ5YCBmb3IgdGhlIGdpdmVuIG5vbmNlLCBvciBhbiBlcnJvciBpZgppdCBkb2VzIG5vdCBleGlzdC4AAAAAABFnZXRfcXVldWVkX2FjdGlvbgAAAAAAAAEAAAAAAAAABW5vbmNlAAAAAAAABgAAAAEAAAPpAAAH0AAAAA1UaW1lbG9ja0VudHJ5AAAAAAAAAw==",
        "AAAAAAAAADpSZXR1cm5zIHdoZXRoZXIgYSBERVggcm91dGVyIGlzIGFwcHJvdmVkIGZvciBzd2FwIHJvdXRpbmcuAAAAAAARaXNfZGV4X3JlZ2lzdGVyZWQAAAAAAAABAAAAAAAAAANkZXgAAAAAEwAAAAEAAAAB",
        "AAAAAAAAAEBBZG1pbi1vbmx5IGVtZXJnZW5jeSB3aXRoZHJhd2FsIG9mIHRva2VucyBoZWxkIGJ5IHRoaXMgY29udHJhY3QuAAAAEmVtZXJnZW5jeV93aXRoZHJhdwAAAAAAAgAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAElSZXR1cm5zIHRoZSBzdG9yZWQgZmFsbGJhY2sgcHJpY2UgZm9yIGEgKGJhc2UsIHF1b3RlKSBhc3NldCBwYWlyLCBpZiBhbnkuAAAAAAAAEmdldF9mYWxsYmFja19wcmljZQAAAAAAAgAAAAAAAAAKYmFzZV9hc3NldAAAAAAAEwAAAAAAAAALcXVvdGVfYXNzZXQAAAAAEwAAAAEAAAPoAAAH0AAAAAlQcmljZURhdGEAAAA=",
        "AAAAAAAAAENSZXR1cm5zIHRoZSBhdmFpbGFibGUgaW50ZXJuYWwgcmVmdW5kIGJhbGFuY2UgZm9yIGEgdXNlciBhbmQgdG9rZW4uAAAAABJnZXRfcmVmdW5kX2JhbGFuY2UAAAAAAAIAAAAAAAAABHVzZXIAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAACw==",
        "AAAAAAAAADRSZXR1cm5zIHRoZSB0cmFja2VkIHByaW5jaXBhbCBkZXBvc2l0ZWQgZm9yIGB0b2tlbmAuAAAAEmdldF95aWVsZF9wb3NpdGlvbgAAAAAAAQAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAs=",
        "AAAAAAAAAD1DcmVhdGVzIGEgZmVlIHByb3Bvc2FsIHdlaWdodGVkIGJ5IGdvdmVybmFuY2UtdG9rZW4gYmFsYW5jZXMuAAAAAAAAEnByb3Bvc2VfZmVlX2NoYW5nZQAAAAAABAAAAAAAAAAIcHJvcG9zZXIAAAATAAAAAAAAAAdmZWVfYnBzAAAAAAsAAAAAAAAAB2ZlZV9jYXAAAAAACwAAAAAAAAANdm90aW5nX3BlcmlvZAAAAAAAAAYAAAABAAAD6QAAAAYAAAAD",
        "AAAAAAAAAHdSb3V0ZXMgYSBwYXltZW50IGF1dGhvcmlzZWQgYnkgYW4gb2ZmLWNoYWluIHJlbGF5ZXIncyBFZDI1NTE5IHNpZ25hdHVyZQppbnN0ZWFkIG9mIHRoZSBzZW5kZXIncyBvbi1jaGFpbiBhdXRob3JpemF0aW9uLgAAAAAScm91dGVfcGF5bWVudF9tZXRhAAAAAAAIAAAAAAAAAAZzZW5kZXIAAAAAABMAAAAAAAAADXNpZ25lcl9wdWJrZXkAAAAAAAPuAAAAIAAAAAAAAAAJcmVjaXBpZW50AAAAAAAAEwAAAAAAAAANdG9rZW5fYWRkcmVzcwAAAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAFbm9uY2UAAAAAAAAGAAAAAAAAAAhkZWFkbGluZQAAAAYAAAAAAAAACXNpZ25hdHVyZQAAAAAAA+4AAABAAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAGRTdG9yZXMgYW4gYWRtaW4tc3VwcGxpZWQgZmFsbGJhY2sgcHJpY2UgZm9yIGEgKGJhc2UsIHF1b3RlKSBhc3NldCBwYWlyLgpDb21wbGlhbmNlT2ZmaWNlci1wcm90ZWN0ZWQuAAAAEnNldF9mYWxsYmFja19wcmljZQAAAAAABAAAAAAAAAAKYmFzZV9hc3NldAAAAAAAEwAAAAAAAAALcXVvdGVfYXNzZXQAAAAAEwAAAAAAAAAOZmFsbGJhY2tfcHJpY2UAAAAAAAsAAAAAAAAACGRlY2ltYWxzAAAABAAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAF5Db25maWd1cmVzIHRoZSBsZW5kaW5nIHByb3RvY29sIHVzZWQgZm9yIHRyZWFzdXJ5IHlpZWxkIG9wZXJhdGlvbnMuIFRyZWFzdXJ5TWFuYWdlci1wcm90ZWN0ZWQuAAAAAAASc2V0X3lpZWxkX3Byb3RvY29sAAAAAAABAAAAAAAAAAhwcm90b2NvbAAAABMAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAExSZWNvcmRzIGEgdG9rZW4gYXMgc3VwcG9ydGVkIChuby1vcDsgcm91dGluZyBhY2NlcHRzIGFueSB0b2tlbiBjb250cmFjdCBJRCkuAAAAE2FkZF9zdXBwb3J0ZWRfdG9rZW4AAAAAAQAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAHpDb21taXRzIGEgU0hBLTI1NiBNZXJrbGUgcm9vdCBvZiBhIGJhdGNoIG9mIHBheW1lbnQtcmVjb3JkIHNuYXBzaG90cwppbnRvIHBlcnNpc3RlbnQgc3RvcmFnZSwgb3BlbmluZyBhIG5ldyBhcmNoaXZlIGVwb2NoLgAAAAAAE2NvbW1pdF9hcmNoaXZlX3Jvb3QAAAAAAwAAAAAAAAAEcm9vdAAAA+4AAAAgAAAAAAAAAAZsZWF2ZXMAAAAAA+oAAAfQAAAAC0FyY2hpdmVMZWFmAAAAAAAAAAALZGVzY3JpcHRpb24AAAAAEAAAAAEAAAPpAAAABgAAAAM=",
        "AAAAAAAAADBSZXR1cm5zIHRoZSBjdXJyZW50IG11bHRpLXNpZ25hdHVyZSBhZG1pbiBncm91cC4AAAATZ2V0X211bHRpc2lnX2NvbmZpZwAAAAAAAAAAAQAAA+kAAAfQAAAADk11bHRpc2lnQ29uZmlnAAAAAAAD",
        "AAAAAAAAAJZQZXJtaXNzaW9ubGVzcyBtaWdyYXRpb24gb2YgYSBzZW5kZXIncyBsZWdhY3kgcHJlLSM2NjMgc3BsaXQgZW50cmllcwooYFVzZXJTcGVuZGluZ2AgKyBgVXNlclZvbHVtZWApIGludG8gdGhlIHNpbmdsZSBwYWNrZWQgYFVzZXJSZWNvcmRgCihpc3N1ZSAjNjYzKS4AAAAAABNtaWdyYXRlX3VzZXJfcmVjb3JkAAAAAAEAAAAAAAAABHVzZXIAAAATAAAAAQAAAAE=",
        "AAAAAAAAALVEaXNhYmxlcyB0aGUgZGVhZCBtYW4ncyBzd2l0Y2gsIHJlbW92aW5nIHRoZSBiYWNrdXAgYWRtaW4gYW5kIGl0cwpjbGFpbSB3aW5kb3cuIFRoZSBpbmFjdGl2aXR5IHRpbWVvdXQgaXMgbGVmdCBpbiBzdG9yYWdlIHVudG91Y2hlZCBzbwphIGxhdGVyIHJlLWFybWluZyAodmlhIHRpbWVsb2NrKSBjYW4gcmV1c2UgaXQuAAAAAAAAE3JlbW92ZV9iYWNrdXBfYWRtaW4AAAAAAAAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAENSb3V0ZXMgYSBwYXltZW50IHRocm91Z2ggYSBtdWx0aS1ob3Agc3dhcCBwYXRoIG9uIGEgcmVnaXN0ZXJlZCBERVguAAAAABNyb3V0ZV9tdWx0aWhvcF9zd2FwAAAAAAYAAAAAAAAABnNlbmRlcgAAAAAAEwAAAAAAAAAJcmVjaXBpZW50AAAAAAAAEwAAAAAAAAADZGV4AAAAABMAAAAAAAAACWFtb3VudF9pbgAAAAAAAAsAAAAAAAAABHBhdGgAAAPqAAAAEwAAAAAAAAAGZmxvb3JzAAAAAAPqAAAACwAAAAEAAAPpAAAACwAAAAM=",
        "AAAAAAAAAERDb25maWd1cmVzIHRoZSBtdWx0aS1zaWduYXR1cmUgYWRtaW4gZ3JvdXAgdGhhdCBhdXRob3JpemVzIHVwZ3JhZGVzLgAAABNzZXRfbXVsdGlzaWdfY29uZmlnAAAAAAIAAAAAAAAAB3NpZ25lcnMAAAAD6gAAABMAAAAAAAAACXRocmVzaG9sZAAAAAAAAAQAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAENSZW1vdmVzIGFuIGFkZHJlc3MgZnJvbSB0aGUgYmxhY2tsaXN0LiBDb21wbGlhbmNlT2ZmaWNlci1wcm90ZWN0ZWQuAAAAABN1bmJsYWNrbGlzdF9hZGRyZXNzAAAAAAEAAAAAAAAAB2FkZHJlc3MAAAAAEwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAF1XaXRoZHJhd3MgdHJlYXN1cnkgcHJpbmNpcGFsIGZyb20gdGhlIGNvbmZpZ3VyZWQgbGVuZGluZyBwcm90b2NvbC4gVHJlYXN1cnlNYW5hZ2VyLXByb3RlY3RlZC4AAAAAAAATd2l0aGRyYXdfZnJvbV95aWVsZAAAAAACAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAMNDb25maWd1cmVzIHRoZSBEQU8gdG9rZW4gYW5kIG1pbmltdW0gdm90aW5nIHdlaWdodCBmb3IgZmVlIHByb3Bvc2Fscy4KVGhpcyBhZG1pbmlzdHJhdGl2ZSBib290c3RyYXAgZG9lcyBub3QgaXRzZWxmIGNoYW5nZSBmZWVzOyBzdWJzZXF1ZW50CmZlZSBjaGFuZ2VzIGNhbiBiZSBtYWRlIHRocm91Z2ggdGhlIHByb3Bvc2FsIGxpZmVjeWNsZS4AAAAAFGNvbmZpZ3VyZV9nb3Zlcm5hbmNlAAAAAgAAAAAAAAAQZ292ZXJuYW5jZV90b2tlbgAAABMAAAAAAAAABnF1b3J1bQAAAAAACwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAACxSZXR1cm5zIHRoZSBkZWFkIG1hbidzIHN3aXRjaCBjb25maWd1cmF0aW9uLgAAABRnZXRfZGVhZF9tYW5zX3N3aXRjaAAAAAAAAAABAAAD7QAAAAQAAAPoAAAAEwAAAAYAAAAGAAAABg==",
        "AAAAAAAAADxSZXR1cm5zIHRoZSBtYXhpbXVtIHRvbGVyYXRlZCBzd2FwIHNsaXBwYWdlIGluIGJhc2lzIHBvaW50cy4AAAAUZ2V0X21heF9zbGlwcGFnZV9icHMAAAAAAAAAAQAAAAs=",
        "AAAAAAAAADVTZXRzIHRoZSBtYXhpbXVtIHRvbGVyYXRlZCBzd2FwIHNsaXBwYWdlLiBBZG1pbi1vbmx5LgAAAAAAABRzZXRfbWF4X3NsaXBwYWdlX2JwcwAAAAEAAAAAAAAAEG1heF9zbGlwcGFnZV9icHMAAAALAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAFhFeGVjdXRlcyBhIGJhdGNoIG9mIHByZXZpb3VzbHkgcXVldWVkIHRpbWVsb2NrIGFjdGlvbnMgaWRlbnRpZmllZCBieQpgbm9uY2VzYCwgaW4gb3JkZXIuAAAAFWV4ZWN1dGVfYmF0Y2hfYWN0aW9ucwAAAAAAAAEAAAAAAAAABm5vbmNlcwAAAAAD6gAAAAYAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAFtSZXR1cm5zIHRoZSBlZmZlY3RpdmUgZmVlX2JwcyBmb3IgYSBzZW5kZXIgYWZ0ZXIgYXBwbHlpbmcgYW55CnZvbHVtZS1iYXNlZCB0aWVyZWQgZGlzY291bnQuAAAAABVnZXRfZWZmZWN0aXZlX2ZlZV9icHMAAAAAAAABAAAAAAAAAAZzZW5kZXIAAAAAABMAAAABAAAACw==",
        "AAAAAAAAAFVSZXR1cm5zIHRoZSBzaWduZXJzIHdob3NlIGFwcHJvdmFsIG9mIGFuIHVwZ3JhZGUgdG8gYG5ld193YXNtX2hhc2hgCmN1cnJlbnRseSBjb3VudHMuAAAAAAAAFWdldF91cGdyYWRlX2FwcHJvdmFscwAAAAAAAAEAAAAAAAAADW5ld193YXNtX2hhc2gAAAAAAAPuAAAAIAAAAAEAAAPqAAAAEw==",
        "AAAAAAAAAERSZXR1cm5zIHdoZXRoZXIgYW4gdXBncmFkZSB0byBgbmV3X3dhc21faGFzaGAgaXMgYWxyZWFkeSBhdXRob3JpemVkLgAAABVpc191cGdyYWRlX2F1dGhvcml6ZWQAAAAAAAABAAAAAAAAAA1uZXdfd2FzbV9oYXNoAAAAAAAD7gAAACAAAAABAAAD6QAAAAEAAAAD",
        "AAAAAAAAAH1VcGRhdGVzIHRoZSBmZWUgYmFzaXMgcG9pbnRzIGFuZCBmZWUgY2FwLgpSZXF1aXJlcyBnb3Zlcm5hbmNlIGF1dGhvcml0eSBpZiBhIGdvdmVybmFuY2UgYWRkcmVzcyBpcyBzZXQ7IG90aGVyd2lzZSBhZG1pbi1vbmx5LgAAAAAAABVzZXRfZmVlX2NvbmZpZ19sZWdhY3kAAAAAAAACAAAAAAAAAAdmZWVfYnBzAAAAAAsAAAAAAAAAB2ZlZV9jYXAAAAAACwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAADxVcGRhdGVzIHRoZSB0cmVhc3VyeSBhZGRyZXNzIHRoYXQgcmVjZWl2ZXMgdGhlIHBsYXRmb3JtIGZlZS4AAAAVc2V0X3BsYXRmb3JtX3RyZWFzdXJ5AAAAAAAAAQAAAAAAAAAMbmV3X3RyZWFzdXJ5AAAAEwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAADxSZXR1cm5zIHRoZSBjdXJyZW50bHkgZGVzaWduYXRlZCBoZWFydGJlYXQgb3BlcmF0b3IsIGlmIGFueS4AAAAWZ2V0X2hlYXJ0YmVhdF9vcGVyYXRvcgAAAAAAAAAAAAEAAAPoAAAAEw==",
        "AAAAAAAAAEREZWxldGVzIG9uLWNoYWluIGxlZGdlciBlbnRyaWVzIGNvbW1pdHRlZCB2aWEgYGNvbW1pdF9hcmNoaXZlX3Jvb3RgLgAAABZwcnVuZV9hcmNoaXZlZF9lbnRyaWVzAAAAAAACAAAAAAAAAA9jb21taXR0ZWRfZXBvY2gAAAAABgAAAAAAAAAGbGVhdmVzAAAAAAPqAAAH0AAAAAtBcmNoaXZlTGVhZgAAAAABAAAD6QAAAAQAAAAD",
        "AAAAAAAAAEBBcHBvaW50cyBgb3BlcmF0b3JgIGFzIHRoZSBkZXNpZ25hdGVkIGhlYXJ0YmVhdCByZW5ld2FsIGFkZHJlc3MuAAAAFnNldF9oZWFydGJlYXRfb3BlcmF0b3IAAAAAAAEAAAAAAAAACG9wZXJhdG9yAAAAEwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAALtSZWNvcmRzIGFuIGV4aXN0aW5nIG11bHRpc2lnIG1lbWJlcidzIGFwcHJvdmFsIG9mIGEgcHJvcG9zZWQgc2lnbmVyCnNldCBhbmQgdGhyZXNob2xkLiBUaGUgY3VycmVudCB0aHJlc2hvbGQgbXVzdCBhcHByb3ZlIGJlZm9yZSB0aGUgYWRtaW4KY2FuIGFwcGx5IHRoZSBjaGFuZ2Ugd2l0aCBgc2V0X211bHRpc2lnX2NvbmZpZ2AuAAAAABdhcHByb3ZlX211bHRpc2lnX2NvbmZpZwAAAAADAAAAAAAAAAdzaWduZXJzAAAAA+oAAAATAAAAAAAAAAl0aHJlc2hvbGQAAAAAAAAEAAAAAAAAAAZzaWduZXIAAAAAABMAAAABAAAD6QAAAAQAAAAD",
        "AAAAAAAAAEBXaXRoZHJhd3MgYSBzaWduZXIncyBwcmV2aW91c2x5IHJlY29yZGVkIGFwcHJvdmFsIG9mIGFuIHVwZ3JhZGUuAAAAF3Jldm9rZV91cGdyYWRlX2FwcHJvdmFsAAAAAAIAAAAAAAAABnNpZ25lcgAAAAAAEwAAAAAAAAANbmV3X3dhc21faGFzaAAAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAFtSb3V0ZXMgYSBwYXltZW50IGluIGFueSB0b2tlbiwgc3dhcHBpbmcgaXQgaW50byB0aGUgcmVjaXBpZW50J3MKcHJlZmVycmVkIHRva2VuIG9uIHRoZSB3YXkuAAAAABdyb3V0ZV9wYXltZW50X3dpdGhfc3dhcAAAAAABAAAAAAAAAAdwYXltZW50AAAAB9AAAAALU3dhcFBheW1lbnQAAAAAAQAAA+kAAAALAAAAAw==",
        "AAAAAAAAAHZTZXRzIHRoZSBtYXhpbXVtIGFnZSAoaW4gc2Vjb25kcykgYSBwcmljZSByZWFkaW5nIG1heSBoYXZlIGJlZm9yZSBpdCBpcwpjb25zaWRlcmVkIHN0YWxlLiBDb21wbGlhbmNlT2ZmaWNlci1wcm90ZWN0ZWQuAAAAAAAXc2V0X3N0YWxlbmVzc190aHJlc2hvbGQAAAAAAQAAAAAAAAAOdGhyZXNob2xkX3NlY3MAAAAAAAYAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAGdSZXR1cm5zIGhvdyBtYW55IG1vcmUgcGF5bWVudCBpbnZvY2F0aW9ucyBgc2VuZGVyYCBjYW4gbWFrZSBpbiB0aGUKY3VycmVudCBsZWRnZXIgdW5kZXIgdGhlIGFjdGl2ZSBjYXAuAAAAABhnZXRfcmF0ZV9saW1pdF9yZW1haW5pbmcAAAABAAAAAAAAAAZzZW5kZXIAAAAAABMAAAABAAAABA==",
        "AAAAAAAAAJVTZXR0bGVzIGEgbWFrZXItc2lnbmVkIGNyb3NzLWN1cnJlbmN5IHF1b3RlLiBUaGUgc2VuZGVyIHBheXMgdGhlCnF1b3RlZCBpbnB1dCB0byB0aGUgbWFrZXIsIHdobyBzdXBwbGllcyB0aGUgcXVvdGVkIG91dHB1dCBkaXJlY3RseSB0bwp0aGUgcmVjaXBpZW50LgAAAAAAABhyb3V0ZV9wYXltZW50X3dpdGhfcXVvdGUAAAAFAAAAAAAAAAZzZW5kZXIAAAAAABMAAAAAAAAACXJlY2lwaWVudAAAAAAAABMAAAAAAAAABXF1b3RlAAAAAAAH0AAAAAVRdW90ZQAAAAAAAAAAAAAMbWFrZXJfcHVia2V5AAAD7gAAACAAAAAAAAAACXNpZ25hdHVyZQAAAAAAA+4AAABAAAAAAQAAA+kAAAALAAAAAw==",
        "AAAAAAAAALtSb3V0ZXMgc2V2ZXJhbCBzd2FwLXJvdXRlZCBwYXltZW50cyBpbiBhIHNpbmdsZSB0cmFuc2FjdGlvbi4gSWYgYW55CnBheW1lbnQgZmFpbHMsIHRoZSBlbnRpcmUgYmF0Y2ggaXMgcmV2ZXJ0ZWQgYXRvbWljYWxseSwgaW5jbHVkaW5nIGFueQpzd2FwcyB0aGF0IGFscmVhZHkgZXhlY3V0ZWQgZWFybGllciBpbiB0aGUgYmF0Y2guAAAAABhyb3V0ZV9wYXltZW50c193aXRoX3N3YXAAAAABAAAAAAAAAAhwYXltZW50cwAAA+oAAAfQAAAAC1N3YXBQYXltZW50AAAAAAEAAAPpAAAACwAAAAM=",
        "AAAAAAAAAIlXaGl0ZWxpc3RzIGFuIGFkZHJlc3MsIGV4ZW1wdGluZyBpdCBmcm9tIHRoZSBwZXItbGVkZ2VyIGludm9jYXRpb24gY2FwCnNvIGxlZ2l0aW1hdGUgaGlnaC12b2x1bWUgc2VuZGVycyBhcmUgbmV2ZXIgdGhyb3R0bGVkLiBBZG1pbi1vbmx5LgAAAAAAABhzZXRfcmF0ZV9saW1pdF93aGl0ZWxpc3QAAAABAAAAAAAAAAdhZGRyZXNzAAAAABMAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAI1SZXR1cm5zIHRoZSBjb25maWd1cmVkIGNhcCBmb3IgYCh0b2tlbl9pbiwgdG9rZW5fb3V0KWAsIG9yIHRoZSBnbG9iYWwKY2FwIHdoZW4gbm8gcGFpciBvdmVycmlkZSBleGlzdHMuIEludmFsaWQgc3RvcmVkIG92ZXJyaWRlcyBmYWlsIGNsb3NlZC4AAAAAAAAZZ2V0X3BhaXJfbWF4X3NsaXBwYWdlX2JwcwAAAAAAAAIAAAAAAAAACHRva2VuX2luAAAAEwAAAAAAAAAJdG9rZW5fb3V0AAAAAAAAEwAAAAEAAAPpAAAACwAAAAM=",
        "AAAAAAAAADtSZXR1cm5zIHdoZXRoZXIgYW4gYWRkcmVzcyBpcyBleGVtcHQgZnJvbSB0aGUgcmF0ZSBsaW1pdGVyLgAAAAAZaXNfcmF0ZV9saW1pdF93aGl0ZWxpc3RlZAAAAAAAAAEAAAAAAAAAB2FkZHJlc3MAAAAAEwAAAAEAAAAB",
        "AAAAAAAAACpSZW1vdmVzIHRoZSBkZXNpZ25hdGVkIGhlYXJ0YmVhdCBvcGVyYXRvci4AAAAAABlyZW1vdmVfaGVhcnRiZWF0X29wZXJhdG9yAAAAAAAAAAAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAD1Bcm1zIHRoZSBkZWFkIG1hbidzIHN3aXRjaCBkaXJlY3RseSAoYnlwYXNzaW5nIHRoZSB0aW1lbG9jaykuAAAAAAAAGXNldF9iYWNrdXBfYWRtaW5faW50ZXJuYWwAAAAAAAACAAAAAAAAAAZiYWNrdXAAAAAAABMAAAAAAAAAD3RpbWVvdXRfc2Vjb25kcwAAAAAGAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAHVTZXRzIGEgcGFpci1zcGVjaWZpYyBzbGlwcGFnZSBjYXAuIFByZWZlciB0aGUgdGltZWxvY2tlZApgU2V0UGFpck1heFNsaXBwYWdlQnBzYCBhY3Rpb24gZm9yIHByb2R1Y3Rpb24gY29uZmlndXJhdGlvbi4AAAAAAAAZc2V0X3BhaXJfbWF4X3NsaXBwYWdlX2JwcwAAAAAAAAMAAAAAAAAACHRva2VuX2luAAAAEwAAAAAAAAAJdG9rZW5fb3V0AAAAAAAAEwAAAAAAAAAQbWF4X3NsaXBwYWdlX2JwcwAAAAsAAAABAAAD6QAAAAIAAAAD",
        "AAAAAAAAAKdSZXR1cm5zIGB0cnVlYCBpZiB0aGUgZGVhZCBtYW4ncyBzd2l0Y2ggaXMgYXJtZWQgKGEgYmFja3VwIGFkbWluIGlzCmNvbmZpZ3VyZWQpIGFuZCB0aGUgdGltZW91dCBoYXMgZWxhcHNlZCwgaS5lLiBgY2xhaW1fYWRtaW5gIHdvdWxkCmN1cnJlbnRseSBzdWNjZWVkIGZvciB0aGUgYmFja3VwLgAAAAAbaXNfZGVhZF9tYW5zX3N3aXRjaF9leHBpcmVkAAAAAAAAAAABAAAAAQ==",
        "AAAAAAAAAGtSZW1vdmVzIGFuIGFkZHJlc3MgZnJvbSB0aGUgcmF0ZS1saW1pdCB3aGl0ZWxpc3QsIHJlc3RvcmluZyB0aGUKc3RhbmRhcmQgcGVyLWxlZGdlciBjYXAgZm9yIGl0LiBBZG1pbi1vbmx5LgAAAAAbcmVtb3ZlX3JhdGVfbGltaXRfd2hpdGVsaXN0AAAAAAEAAAAAAAAAB2FkZHJlc3MAAAAAEwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAZlTd2FwcyBgdG9rZW5faW5gIHRocm91Z2ggYSBjYWxsZXItc3VwcGxpZWQgREVYIHBhdGggYW5kIHJvdXRlcyB0aGUKcmVzdWx0aW5nIGB0b2tlbl9vdXRgIHRvIHRoZSByZWNpcGllbnQuIFRoZSBERVggYWRhcHRlciBtdXN0IHJldHVybiB0aGUKcmVjZWl2ZWQgb3V0cHV0IGFuZCBhbnkgdW51c2VkIGlucHV0IGFzIGBbcmVjZWl2ZWQsIHVudXNlZF1gOyB1bnVzZWQKaW5wdXQgaXMgY3JlZGl0ZWQgdG8gdGhlIHNlbmRlcidzIHJlZnVuZCBiYWxhbmNlLgoKIyBQYW5pY3MKUGFuaWNzIGlmIHRoZSBERVggcm91dGVyIHJldHVybnMgYSBzd2FwIHJlc3VsdCB3aXRoIGZld2VyIHRoYW4gMiBlbGVtZW50cywKb3IgaWYgYHN3YXBfcmVzdWx0LmdldCgwKWAgb3IgYHN3YXBfcmVzdWx0LmdldCgxKWAgcmV0dXJucyBgTm9uZWAuAAAAAAAAG3JvdXRlX3BheW1lbnRfd2l0aF9zd2FwX3JhdwAAAAAIAAAAAAAAAAZzZW5kZXIAAAAAABMAAAAAAAAACXJlY2lwaWVudAAAAAAAABMAAAAAAAAACmRleF9yb3V0ZXIAAAAAABMAAAAAAAAACHRva2VuX2luAAAAEwAAAAAAAAAJdG9rZW5fb3V0AAAAAAAAEwAAAAAAAAAJYW1vdW50X2luAAAAAAAACwAAAAAAAAAEcGF0aAAAA+oAAAATAAAAAAAAAA5taW5fYW1vdW50X291dAAAAAAACwAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAEBSb3V0ZXMgYSBwYXltZW50IHRocm91Z2ggbXVsdGlwbGUgREVYIHBvb2xzIHVzaW5nIHNwbGl0IHJvdXRpbmcuAAAAHXJvdXRlX3NwbGl0X3BheW1lbnRfd2l0aF9zd2FwAAAAAAAABgAAAAAAAAAGc2VuZGVyAAAAAAATAAAAAAAAAAlyZWNpcGllbnQAAAAAAAATAAAAAAAAAApzZWxsX3Rva2VuAAAAAAATAAAAAAAAAAlidXlfdG9rZW4AAAAAAAATAAAAAAAAAAlhbW91bnRfaW4AAAAAAAALAAAAAAAAAAZzcGxpdHMAAAAAA+oAAAfQAAAAClNwbGl0Um91dGUAAAAAAAEAAAPpAAAACwAAAAM=",
        "AAAAAQAAADxBIHNpZ25lZCBtYWtlciBxdW90ZSBmb3IgYSBkaXJlY3QgY3Jvc3MtY3VycmVuY3kgc2V0dGxlbWVudC4AAAAAAAAABVF1b3RlAAAAAAAABwAAACBJbnB1dCBhbW91bnQgcGFpZCBieSB0aGUgc2VuZGVyLgAAAAlhbW91bnRfaW4AAAAAAAALAAAAIE91dHB1dCBhbW91bnQgcGFpZCBieSB0aGUgbWFrZXIuAAAACmFtb3VudF9vdXQAAAAAAAsAAAA3VW5peCB0aW1lc3RhbXAgYWZ0ZXIgd2hpY2ggdGhlIHF1b3RlIGNhbm5vdCBiZSBzZXR0bGVkLgAAAAAKZXhwaXJlc19hdAAAAAAABgAAAERNYWtlciB0aGF0IGF1dGhvcml6ZXMgdGhlIHNldHRsZW1lbnQgYW5kIHN1cHBsaWVzIHRoZSBvdXRwdXQgdG9rZW5zLgAAAAVtYWtlcgAAAAAAABMAAAA8VW5pcXVlIGlkZW50aWZpZXIgdXNlZCB0byBwcmV2ZW50IHJlcGxheWluZyBhIHNldHRsZWQgcXVvdGUuAAAACHF1b3RlX2lkAAAAEAAAACNUb2tlbiB0aGUgc2VuZGVyIHBheXMgdG8gdGhlIG1ha2VyLgAAAAAIdG9rZW5faW4AAAATAAAAJlRva2VuIHRoZSBtYWtlciBwYXlzIHRvIHRoZSByZWNpcGllbnQuAAAAAAAJdG9rZW5fb3V0AAAAAAAAEw==",
        "AAAAAQAAAE1BIHNpbmdsZSB0cmFuc2ZlciBpbnN0cnVjdGlvbiBmb3IgdXNlIHdpdGggW2BQYXltZW50Um91dGVyOjpyb3V0ZV9wYXltZW50c2BdLgAAAAAAAAAAAAAHUGF5bWVudAAAAAAEAAAAgEFtb3VudCB0byByb3V0ZSwgZGVub21pbmF0ZWQgaW4gdGhlIHRva2VuJ3Mgc21hbGxlc3QgdW5pdC4gTXVzdCBiZQpwb3NpdGl2ZSBhbmQgd2l0aGluIHRoZSBjb250cmFjdCdzIGNvbmZpZ3VyZWQgbWluL21heCBib3VuZHMuAAAABmFtb3VudAAAAAAACwAAADtBZGRyZXNzIHRoZSBmdW5kcyAobWludXMgdGhlIHBsYXRmb3JtIGZlZSkgYXJlIGNyZWRpdGVkIHRvLgAAAAAJcmVjaXBpZW50AAAAAAAAEwAAADxBZGRyZXNzIHRoZSBmdW5kcyBhcmUgZGViaXRlZCBmcm9tLiBNdXN0IGF1dGhvcml6ZSB0aGUgY2FsbC4AAAAGc2VuZGVyAAAAAAATAAAAR0NvbnRyYWN0IElEIG9mIHRoZSB0b2tlbiAob3IgU3RlbGxhciBBc3NldCBDb250cmFjdCkgYmVpbmcgdHJhbnNmZXJyZWQuAAAAAA10b2tlbl9hZGRyZXNzAAAAAAAAEw==",
        "AAAAAQAAACxBIHNpbmdsZSBwcmljZSBxdW90ZSByZXR1cm5lZCBieSB0aGUgb3JhY2xlLgAAAAAAAAAJUHJpY2VEYXRhAAAAAAAAAwAAAClOdW1iZXIgb2YgZGVjaW1hbCBwbGFjZXMgdXNlZCBpbiBgcHJpY2VgLgAAAAAAAAhkZWNpbWFscwAAAAQAAABBRml4ZWQtcG9pbnQgcHJpY2UgdmFsdWUuIFRoZSB0cnVlIHByaWNlIGlzIGBwcmljZSAvIDEwXmRlY2ltYWxzYC4AAAAAAAAFcHJpY2UAAAAAAAALAAAAQ1VuaXggdGltZXN0YW1wIChzZWNvbmRzKSB3aGVuIHRoaXMgcHJpY2Ugd2FzIGxhc3QgdXBkYXRlZCBvbi1jaGFpbi4AAAAACXRpbWVzdGFtcAAAAAAAAAY=",
        "AAAAAQAAAEVUaGUgcmVzdWx0IG9mIGEgREVYIHF1b3RlLCByZXR1cm5lZCBieSBbYFBheW1lbnRSb3V0ZXI6OnF1b3RlX3N3YXBgXS4AAAAAAAAAAAAACVN3YXBRdW90ZQAAAAAAAAMAAABGQW1vdW50IG9mIGBidXlfdG9rZW5gIHRoZSBERVggZXhwZWN0cyB0byBkZWxpdmVyIGZvciB0aGUgcXVvdGVkIGlucHV0LgAAAAAACmFtb3VudF9vdXQAAAAAAAsAAABNQ29uZmlndXJlZCBtYXhpbXVtIHNsaXBwYWdlLCBpbiBiYXNpcyBwb2ludHMsIHRoYXQgcHJvZHVjZWQKYG1pbl9hbW91bnRfb3V0YC4AAAAAAAAQbWF4X3NsaXBwYWdlX2JwcwAAAAsAAABfVGlnaHRlc3QgYG1pbl9hbW91bnRfb3V0YCB0aGF0IHN0aWxsIHJlc3BlY3RzIHRoZSBjb250cmFjdCdzCmBtYXhfc2xpcHBhZ2VfYnBzYCBmb3IgdGhpcyBxdW90ZS4AAAAADm1pbl9hbW91bnRfb3V0AAAAAAAL",
        "AAAAAgAAAK5EZXNjcmliZXMgd2hpY2ggYWRtaW5pc3RyYXRpdmUgcGFyYW1ldGVyIGNoYW5nZSBhIHRpbWVsb2NrIGVudHJ5IHJlcHJlc2VudHMuCkVhY2ggdmFyaWFudCBjYXJyaWVzIGFsbCB0aGUgYXJndW1lbnRzIG5lZWRlZCB0byBhcHBseSB0aGF0IGNoYW5nZSB3aGVuIHRoZQpkZWxheSBwZXJpb2QgaXMgb3Zlci4AAAAAAAAAAAAKQWN0aW9uVHlwZQAAAAAADQAAAAEAAAAlQ2hhbmdlIHRoZSBwbGF0Zm9ybSB0cmVhc3VyeSBhZGRyZXNzLgAAAAAAABNTZXRQbGF0Zm9ybVRyZWFzdXJ5AAAAAAEAAAATAAAAAQAAAEhVcGRhdGUgZmVlIGJhc2lzLXBvaW50cyBhbmQgZmVlIGNhcCB0b2dldGhlciAobGVnYWN5IC8gY29tYmluZWQgc2V0dGVyKS4AAAAMU2V0RmVlQ29uZmlnAAAAAgAAAAsAAAALAAAAAQAAAB1VcGRhdGUgZmVlIGJhc2lzLXBvaW50cyBvbmx5LgAAAAAAAAlTZXRGZWVCcHMAAAAAAAABAAAACwAAAAEAAAAkU2V0IHRoZSBnb3Zlcm5hbmNlIGNvbnRyYWN0IGFkZHJlc3MuAAAADVNldEdvdmVybmFuY2UAAAAAAAABAAAAEwAAAAEAAAAhQ2hhbmdlIHRoZSBtaW5pbXVtIHJvdXRpbmcgbGltaXQuAAAAAAAAC1NldE1pbkxpbWl0AAAAAAEAAAALAAAAAQAAACdUcmFuc2ZlciBhZG1pbiByaWdodHMgdG8gYSBuZXcgYWRkcmVzcy4AAAAADVRyYW5zZmVyQWRtaW4AAAAAAAABAAAAEwAAAAEAAAAaVXBncmFkZSB0aGUgY29udHJhY3QgV0FTTS4AAAAAAAdVcGdyYWRlAAAAAAEAAAPuAAAAIAAAAAEAAABUQXJtIHRoZSBkZWFkIG1hbidzIHN3aXRjaDogbm9taW5hdGUgYSBiYWNrdXAgYWRtaW4gYW5kIGl0cyBjbGFpbQp0aW1lb3V0IGluIHNlY29uZHMuAAAADlNldEJhY2t1cEFkbWluAAAAAAACAAAAEwAAAAYAAAABAAAAM0FsbG93IHN3YXAgcm91dGluZyB0byBpbnZva2UgYSBERVggcm91dGVyIGNvbnRyYWN0LgAAAAALUmVnaXN0ZXJEZXgAAAAAAQAAABMAAAABAAAANlN0b3Agc3dhcCByb3V0aW5nIGZyb20gaW52b2tpbmcgYSBERVggcm91dGVyIGNvbnRyYWN0LgAAAAAADURlcmVnaXN0ZXJEZXgAAAAAAAABAAAAEwAAAAEAAAArVXBkYXRlIHRoZSBtYXhpbXVtIHRvbGVyYXRlZCBzd2FwIHNsaXBwYWdlLgAAAAARU2V0TWF4U2xpcHBhZ2VCcHMAAAAAAAABAAAACwAAAAEAAAA5VXBkYXRlIHRoZSBtYXhpbXVtIHRvbGVyYXRlZCBzbGlwcGFnZSBmb3Igb25lIHRva2VuIHBhaXIuAAAAAAAAFVNldFBhaXJNYXhTbGlwcGFnZUJwcwAAAAAAAAMAAAATAAAAEwAAAAsAAAABAAAAQENvbmZpZ3VyZSB0aGUgbXVsdGktc2lnbmF0dXJlIGFkbWluIGdyb3VwIGZvciBjb250cmFjdCB1cGdyYWRlcy4AAAARU2V0TXVsdGlzaWdDb25maWcAAAAAAAACAAAD6gAAABMAAAAE",
        "AAAAAQAAACNBIHNpbmdsZSBsZWcgaW4gYSBzcGxpdCBzd2FwIHJvdXRlLgAAAAAAAAAAClNwbGl0Um91dGUAAAAAAAMAAAAkREVYIGNvbnRyYWN0IGFkZHJlc3MgZm9yIHRoaXMgc3BsaXQuAAAAC2RleF9hZGRyZXNzAAAAABMAAAA2TWluaW11bSBhY2NlcHRhYmxlIG91dHB1dCB0b2tlbnMgZnJvbSB0aGlzIHNwbGl0IHN3YXAuAAAAAAAObWluX2Ftb3VudF9vdXQAAAAAAAsAAABCQmFzaXMgcG9pbnRzIHdlaWdodCBhbGxvY2F0ZWQgdG8gdGhpcyBzcGxpdCAob3V0IG9mIDEwLDAwMCB0b3RhbCkuAAAAAAAKd2VpZ2h0X2JwcwAAAAAABA==",
        "AAAAAQAAAP1BIHVzZXIncyBjb21iaW5lZCByb3V0aW5nIHN0YXRzLCB1bnBhY2tlZCBmcm9tIHRoZSBwYWNrZWQgYEJ5dGVzTjw3Mj5gCmBVc2VyUmVjb3JkYCBsZWRnZXIgdmFsdWUgKGlzc3VlcyAjNjYzIGFuZCAjODk0KS4KClJldHVybmVkIGJ5IFtgUGF5bWVudFJvdXRlcjo6Z2V0X3VzZXJfcmVjb3JkYF0gc28gYSBjbGllbnQgY2FuIHJlYWQgYm90aApjb3VudGVycyBhbmQgdGhlIHBhY2tlZCBmbGFnIGJpdG1hcCBpbiBhIHNpbmdsZSB2aWV3IGNhbGwuAAAAAAAAAAAAAApVc2VyUmVjb3JkAAAAAAAEAAAAPlRvdGFsIGFtb3VudCByb3V0ZWQgYnkgdGhlIHVzZXIgaW4gdGhlIGN1cnJlbnQgMjQtaG91ciB3aW5kb3cuAAAAAAASYWNjdW11bGF0ZWRfYW1vdW50AAAAAAALAAAA+VBhY2tlZCAyNTYtYml0IGJvb2xlYW4gZmxhZyBiaXRtYXAgKGlzc3VlICM4OTQpLiBCaXQgYGlgIHJlY29yZHMgdGhlCnN0YXRlIG9mIHVzZXIgZmxhZyBgaWAgKGUuZy4gS1lDIHZlcmlmaWVkLCByYXRlLWxpbWl0ZWQsIFZJUCB0aWVyLAphY3RpdmUgc3Vic2NyaXB0aW9uKS4gU3RvcmVkIGFsb25nc2lkZSB0aGUgY291bnRlcnMgaW4gYSBzaW5nbGUKcGVyc2lzdGVudCBsZWRnZXIgZW50cnkgdG8gbWluaW1pemUgc3RvcmFnZSByZW50LgAAAAAAAAVmbGFncwAAAAAAA+4AAAAgAAAAQFVuaXggdGltZXN0YW1wIChzZWNvbmRzKSBhdCB3aGljaCB0aGUgMjQtaG91ciB3aW5kb3cgbGFzdCByZXNldC4AAAAPbGFzdF9yZXNldF90aW1lAAAAAAYAAAAuQ3VtdWxhdGl2ZSBsaWZldGltZSBhbW91bnQgcm91dGVkIGJ5IHRoZSB1c2VyLgAAAAAABnZvbHVtZQAAAAAACw==",
        "AAAAAQAAADxBIGZlZSBjaGFuZ2UgcHJvcG9zYWwgd2VpZ2h0ZWQgYnkgZ292ZXJuYW5jZS10b2tlbiBiYWxhbmNlcy4AAAAAAAAAC0ZlZVByb3Bvc2FsAAAAAAkAAAAAAAAACmNyZWF0ZWRfYXQAAAAAAAYAAAAAAAAACGV4ZWN1dGVkAAAAAQAAAAAAAAAHZmVlX2JwcwAAAAALAAAAAAAAAAdmZWVfY2FwAAAAAAsAAAAAAAAACG5vX3ZvdGVzAAAACwAAAAAAAAAIcHJvcG9zZXIAAAATAAAAAAAAAAZxdW9ydW0AAAAAAAsAAAAAAAAADnZvdGluZ19lbmRzX2F0AAAAAAAGAAAAAAAAAAl5ZXNfdm90ZXMAAAAAAAAL",
        "AAAAAQAAAClTdHJ1Y3R1cmVkIHBheWxvYWQgZm9yIG1ldGEtdHJhbnNhY3Rpb25zLgAAAAAAAAAAAAALTWV0YVBheW1lbnQAAAAABgAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAhkZWFkbGluZQAAAAYAAAAAAAAABW5vbmNlAAAAAAAABgAAAAAAAAAJcmVjaXBpZW50AAAAAAAAEwAAAAAAAAAGc2VuZGVyAAAAAAATAAAAAAAAAA10b2tlbl9hZGRyZXNzAAAAAAAAEw==",
        "AAAAAQAAAJJBIHNpbmdsZSBzd2FwLXJvdXRlZCB0cmFuc2ZlciBpbnN0cnVjdGlvbiBmb3IgdXNlIHdpdGgKW2BQYXltZW50Um91dGVyOjpyb3V0ZV9wYXltZW50X3dpdGhfc3dhcGBdIGFuZApbYFBheW1lbnRSb3V0ZXI6OnJvdXRlX3BheW1lbnRzX3dpdGhfc3dhcGBdLgAAAAAAAAAAAAtTd2FwUGF5bWVudAAAAAAJAAAAOEFtb3VudCBvZiBgc2VsbF90b2tlbmAgdG8gcHVsbCBmcm9tIHRoZSBzZW5kZXIgYW5kIHN3YXAuAAAACWFtb3VudF9pbgAAAAAAAAsAAAA+VG9rZW4gdGhlIHJlY2lwaWVudCBpcyBwYWlkIGluLiBNdXN0IGRpZmZlciBmcm9tIGBzZWxsX3Rva2VuYC4AAAAAAAlidXlfdG9rZW4AAAAAAAATAAAAeVVuaXggdGltZXN0YW1wIChzZWNvbmRzKSBhZnRlciB3aGljaCB0aGUgc3dhcCBtdXN0IG5vdCBleGVjdXRlLiBgMGAKZGlzYWJsZXMgdGhlIGRlYWRsaW5lLCBsZXR0aW5nIHRoZSBERVggYXBwbHkgaXRzIG93bi4AAAAAAAAIZGVhZGxpbmUAAAAGAAAAh0NvbnRyYWN0IElEIG9mIHRoZSBERVggYWRhcHRlciB0byBpbnZva2UuIE11c3QgYmUgcmVnaXN0ZXJlZCBieSB0aGUKYWRtaW4sIHdoaWNoIGtlZXBzIHRoZSBjcm9zcy1jb250cmFjdCBjYWxsIHBvaW50ZWQgYXQgYXVkaXRlZCBjb2RlLgAAAAADZGV4AAAAABMAAADKQW1vdW50IG9mIGBidXlfdG9rZW5gIHRoZSBjYWxsZXIgZXhwZWN0ZWQgZnJvbSBhIHByaW9yIGBxdW90ZV9zd2FwYApjYWxsLiBgMGAgZGlzYWJsZXMgdGhlIGNlaWxpbmcgY2hlY2s7IG90aGVyd2lzZSB0aGUgcmVhbGlzZWQgb3V0cHV0Cm11c3Qgc3RheSB3aXRoaW4gdGhlIGNvbnRyYWN0J3MgYG1heF9zbGlwcGFnZV9icHNgIG9mIHRoaXMgZmlndXJlLgAAAAAAE2V4cGVjdGVkX2Ftb3VudF9vdXQAAAAACwAAAIRNaW5pbXVtIGFtb3VudCBvZiBgYnV5X3Rva2VuYCB0aGUgc3dhcCBtdXN0IGRlbGl2ZXIuIFRoaXMgaXMgdGhlCnNsaXBwYWdlIGZsb29yOiBpZiB0aGUgREVYIHJldHVybnMgbGVzcywgdGhlIHdob2xlIHBheW1lbnQgcmV2ZXJ0cy4AAAAObWluX2Ftb3VudF9vdXQAAAAAAAsAAABDQWRkcmVzcyB0aGUgc3dhcHBlZCBmdW5kcyAobWludXMgdGhlIHBsYXRmb3JtIGZlZSkgYXJlIGNyZWRpdGVkIHRvLgAAAAAJcmVjaXBpZW50AAAAAAAAEwAAADpUb2tlbiB0aGUgc2VuZGVyIHBheXMgd2l0aCwgaW4gdGhhdCB0b2tlbidzIHNtYWxsZXN0IHVuaXQuAAAAAAAKc2VsbF90b2tlbgAAAAAAEwAAADxBZGRyZXNzIHRoZSBmdW5kcyBhcmUgZGViaXRlZCBmcm9tLiBNdXN0IGF1dGhvcml6ZSB0aGUgY2FsbC4AAAAGc2VuZGVyAAAAAAAT",
        "AAAAAQAAAQdBIHVzZXIncyByb2xsaW5nIDI0LWhvdXIgc3BlbmRpbmcgcmVjb3JkLgoKUmV0YWluZWQgcHVyZWx5IHNvIGV4aXN0aW5nIHRlc3Qgc25hcHNob3RzIHRoYXQgcmVmZXJlbmNlIHRoaXMgdHlwZSBieQpuYW1lIGtlZXAgY29tcGlsaW5nLiBQcmUtIzY2MyBsaXZlIGNvbnRyYWN0IHN0YXRlIHdhcyBzdG9yZWQgYXMgYSBwYWNrZWQKYEJ5dGVzTjwyND5gOyB0aGlzIHN0cnVjdCBpcyBub3QgcmVhZCBmcm9tIG9yIHdyaXR0ZW4gdG8gc3RvcmFnZSBhdCBydW50aW1lLgAAAAAAAAAADFVzZXJTcGVuZGluZwAAAAIAAAA4VG90YWwgYW1vdW50IHJvdXRlZCBieSB0aGUgdXNlciBzaW5jZSBgbGFzdF9yZXNldF90aW1lYC4AAAASYWNjdW11bGF0ZWRfYW1vdW50AAAAAAALAAAAQFVuaXggdGltZXN0YW1wIChzZWNvbmRzKSBhdCB3aGljaCB0aGUgMjQtaG91ciB3aW5kb3cgbGFzdCByZXNldC4AAAAPbGFzdF9yZXNldF90aW1lAAAAAAY=",
        "AAAAAQAAAD1BIHBlbmRpbmcgdGltZWxvY2sgZW50cnkgc3RvcmVkIGluIHBlcnNpc3RlbnQgbGVkZ2VyIHN0b3JhZ2UuAAAAAAAAAAAAAA1UaW1lbG9ja0VudHJ5AAAAAAAAAgAAADdUaGUgYWN0aW9uIHBheWxvYWQgdG8gYXBwbHkgb25jZSB0aGUgZGVsYXkgaGFzIGVsYXBzZWQuAAAAAAZhY3Rpb24AAAAAB9AAAAAKQWN0aW9uVHlwZQAAAAAAQ0xlZGdlciB0aW1lc3RhbXAgKHNlY29uZHMgc2luY2UgZXBvY2gpIHdoZW4gdGhpcyBhY3Rpb24gd2FzIHF1ZXVlZC4AAAAACXF1ZXVlZF9hdAAAAAAAAAY=",
        "AAAAAQAAACxTdGF0dXMgb2YgYSBwZW5kaW5nIGRlYWQgbWFuJ3Mgc3dpdGNoIGNsYWltLgAAAAAAAAAORG1zQ2xhaW1TdGF0dXMAAAAAAAUAAABFVGhlIGNhbmRpZGF0ZSBhZG1pbiBhZGRyZXNzIHRoYXQgd2lsbCBiZWNvbWUgYWRtaW4gaWYgY2xhaW0gc3VjY2VlZHMuAAAAAAAAD2NhbmRpZGF0ZV9hZG1pbgAAAAATAAAARlRoZSBhZGRyZXNzIHRoYXQgaW5pdGlhdGVkIHRoZSBjbGFpbSAoYmFja3VwIGFkbWluIG9yIGNvdW5jaWwgbWVtYmVyKS4AAAAAAAhjbGFpbWFudAAAABMAAAAyVW5peCB0aW1lc3RhbXAgd2hlbiB0aGUgNzItaG91ciBncmFjZSBwZXJpb2QgZW5kcy4AAAAAABBncmFjZV9wZXJpb2RfZW5kAAAABgAAACxVbml4IHRpbWVzdGFtcCB3aGVuIHRoZSBjbGFpbSB3YXMgaW5pdGlhdGVkLgAAAAxpbml0aWF0ZWRfYXQAAAAGAAAAOVRoZSBjbGFpbSB0aWVyICgxID0gYmFja3VwIGFkbWluLCAyID0gY291bmNpbCBtdWx0aS1zaWcpLgAAAAAAAAR0aWVyAAAABA==",
        "AAAAAQAAADRNdWx0aS1zaWduYXR1cmUgY29uZmlndXJhdGlvbiBmb3IgY29udHJhY3QgdXBncmFkZXMuAAAAAAAAAA5NdWx0aXNpZ0NvbmZpZwAAAAAAAgAAAB9UaGUgbGlzdCBvZiBhdXRob3JpemVkIHNpZ25lcnMuAAAAAAdzaWduZXJzAAAAA+oAAAATAAAAPVRoZSBtaW5pbXVtIG51bWJlciBvZiBzaWduZXJzIHJlcXVpcmVkIHRvIGFwcHJvdmUgYW4gdXBncmFkZS4AAAAAAAAJdGhyZXNob2xkAAAAAAAABA==",
        "AAAAAwAAANtSb2xlIGRlZmluaXRpb25zIGZvciB0aGUgUm9sZS1CYXNlZCBBY2Nlc3MgQ29udHJvbCAoUkJBQykgc3lzdGVtLgoKU2VncmVnYXRlcyBvcGVyYXRpb25hbCBwcml2aWxlZ2VzIGFjcm9zcyBkZWRpY2F0ZWQgcm9sZSBib3VuZGFyaWVzOgpTdXBlckFkbWluIChyb290IEFkbWluKSwgUGF1c2VyLCBGZWVNYW5hZ2VyLCBUcmVhc3VyeU1hbmFnZXIsIGFuZApDb21wbGlhbmNlT2ZmaWNlci4AAAAAAAAAAARSb2xlAAAABwAAAIhTdXByZW1lIGFkbWluaXN0cmF0b3Igd2l0aCBleGNsdXNpdmUgYXV0aG9yaXR5IG92ZXIgcm9sZSBhc3NpZ25tZW50cywKY29udHJhY3QgdXBncmFkZXMsIGVtZXJnZW5jeSBmcmVlemUvdW5mcmVlemUsIGFuZCByb290IGdvdmVybmFuY2UuAAAAClN1cGVyQWRtaW4AAAAAAAEAAAB7TWFuYWdlciB3aXRoIGV4Y2x1c2l2ZSBhdXRob3JpdHkgb3ZlciBwbGF0Zm9ybSB0cmVhc3VyeSwgeWllbGQgb3BlcmF0aW9ucywKdG9rZW4gcmVjb3ZlcnksIGFuZCBlbWVyZ2VuY3kgYXNzZXQgd2l0aGRyYXdhbHMuAAAAAA9UcmVhc3VyeU1hbmFnZXIAAAAAAgAAAHdDb21wbGlhbmNlIG9mZmljZXIgd2l0aCBhdXRob3JpdHkgb3ZlciBhZGRyZXNzIGJsYWNrbGlzdGluZywgS1lDIG9yYWNsZQpjb25maWd1cmF0aW9ucywgYW5kIG9yYWNsZSBwcmljZSBjb25maWd1cmF0aW9uLgAAAAARQ29tcGxpYW5jZU9mZmljZXIAAAAAAAADAAAAYEZlZSBtYW5hZ2VyIHdpdGggYXV0aG9yaXR5IG92ZXIgcGxhdGZvcm0gZmVlIGJhc2lzIHBvaW50cywgZmVlIGNhcHMsIGFuZAptaW5pbXVtIHBheW1lbnQgbGltaXRzLgAAAApGZWVNYW5hZ2VyAAAAAAAEAAAAoVBhdXNlciB3aXRoIGF1dGhvcml0eSBvdmVyIHRoZSBvcGVyYXRpb25hbCBwYXVzZSBzd2l0Y2guIEtlcHQgc2VwYXJhdGUKZnJvbSB0aGUgYnJvYWRlciBjb21wbGlhbmNlIHJvbGUgc28gdGhlIGFiaWxpdHkgdG8gaGFsdCByb3V0aW5nIGNhbiBiZQpkZWxlZ2F0ZWQgbmFycm93bHkuAAAAAAAABlBhdXNlcgAAAAAABQAAAE1TZWN1cml0eSBvZmZpY2VyIHdpdGggYXV0aG9yaXR5IG92ZXIgc2VjdXJpdHkgcG9saWNpZXMgYW5kIGZyZWV6ZSBvcGVyYXRpb25zLgAAAAAAAA9TZWN1cml0eU9mZmljZXIAAAAABgAAAEpVcGdyYWRlIG1hbmFnZXIgd2l0aCBhdXRob3JpdHkgb3ZlciBjb250cmFjdCBjb2RlIHVwZ3JhZGVzIGFuZCBtaWdyYXRpb25zLgAAAAAADlVwZ3JhZGVNYW5hZ2VyAAAAAAAH",
        "AAAAAgAAAJFTdG9yYWdlIGtleXMgZm9yIHRoZSBtb3N0IHJlY2VudGx5IGFkZGVkIHVwZ3JhZGUgYW5kIGJhdGNoIGZlYXR1cmVzLiBLZXB0CnNlcGFyYXRlIHNvIGBEYXRhS2V5YCBzdGF5cyB3aXRoaW4gU29yb2JhbidzIGdlbmVyYXRlZCBlbnVtIHNpemUgbGltaXQuAAAAAAAAAAAAAAhFeHRyYUtleQAAAAcAAAAAAAAAAAAAABFNdWx0aXNpZ1RocmVzaG9sZAAAAAAAAAEAAAAAAAAAD1VwZ3JhZGVBcHByb3ZhbAAAAAABAAAD7gAAACAAAAAAAAAAAAAAAA9SZWVudHJhbmN5R3VhcmQAAAAAAQAAAAAAAAARTWVya2xlQ2xhaW1lZEJpdHMAAAAAAAABAAAABgAAAAEAAAAAAAAADlR3b1BoYXNlQ29tbWl0AAAAAAABAAAD7gAAACAAAAAAAAAAAAAAAA9UZWxlbWV0cnlIZWFkZXIAAAAAAQAAAAAAAAANVGVsZW1ldHJ5U2xvdAAAAAAAAAEAAAAE",
        "AAAAAwAAAhxUaWVyZWQgcGF1c2UgbGV2ZWxzIGZvciB0aGUgZW1lcmdlbmN5IGNpcmN1aXQgYnJlYWtlciAoaXNzdWUgIzg5MCkuCgotIGBOb25lYCAoMCk6IENvbnRyYWN0IGlzIGZ1bGx5IG9wZXJhdGlvbmFsIOKAlCBib3RoIGRpcmVjdCBwYXltZW50cyBhbmQKc3dhcC1yb3V0ZWQgcGF5bWVudHMgYXJlIGFjY2VwdGVkLgotIGBTd2Fwc09ubHlgICgxKTogT25seSBERVggc3dhcCBvcGVyYXRpb25zIChgcm91dGVfcGF5bWVudF93aXRoX3N3YXBgIGFuZApgcm91dGVfcGF5bWVudHNfd2l0aF9zd2FwYCkgYXJlIGhhbHRlZC4gIERpcmVjdCBgcm91dGVfcGF5bWVudHNgIGNhbGxzCmNvbnRpbnVlIHRvIGZ1bmN0aW9uIG5vcm1hbGx5LCBzbyBjb3JlIG1lcmNoYW50IHBheW1lbnQgZmxvd3MgcmVtYWluCnVuYWZmZWN0ZWQgZHVyaW5nIGFuIGlzb2xhdGVkIERFWCBleHBsb2l0LgotIGBGdWxsSGFsdGAgKDIpOiBBbGwgcm91dGluZyBvcGVyYXRpb25zIGFyZSBoYWx0ZWQuICBFcXVpdmFsZW50IHRvIHRoZQpsZWdhY3kgYFBhdXNlZCA9IHRydWVgIGJlaGF2aW91ci4AAAAAAAAAClBhdXNlTGV2ZWwAAAAAAAMAAAAbQ29udHJhY3QgZnVsbHkgb3BlcmF0aW9uYWwuAAAAAAROb25lAAAAAAAAACtERVggc3dhcHMgaGFsdGVkOyBkaXJlY3QgcGF5bWVudHMgY29udGludWUuAAAAAAlTd2Fwc09ubHkAAAAAAAABAAAAE0FsbCByb3V0aW5nIGhhbHRlZC4AAAAACEZ1bGxIYWx0AAAAAg==",
        "AAAAAQAAATxBIHNpbmdsZSBhcmNoaXZlIGxlYWYgZGVzY3JpcHRvciBwYXNzZWQgaW50byBgY29tbWl0X2FyY2hpdmVfcm9vdGAgYW5kCmBwcnVuZV9hcmNoaXZlZF9lbnRyaWVzYC4KClRoZSBjb250cmFjdCB1c2VzIGByZWNvcmRfdHlwZSArIHByaW1hcnlfa2V5ICgrIHNlY29uZGFyeV9rZXkpYCB0byBsb2NhdGUKdGhlIGNvcnJlc3BvbmRpbmcgYERhdGFLZXlgIHRvIGRlbGV0ZSBkdXJpbmcgYSBwcnVuZS4gSXQgZG9lcyBub3QgcmUtaGFzaAp0aGUgbGVhdmVzIOKAlCB0aGUgTWVya2xlIHJvb3QgaXMgY29tcHV0ZWQgYW5kIHRydXN0ZWQgZnJvbSBvZmYtY2hhaW4uAAAAAAAAAAtBcmNoaXZlTGVhZgAAAAADAAAAd1ByaW1hcnkga2V5IGFkZHJlc3M6Ci0gYFVzZXJWb2x1bWVgIC8gYFVzZXJTcGVuZGluZ2A6IHRoZSBzZW5kZXIgYWRkcmVzcy4KLSBgUmVmdW5kQmFsYW5jZWA6IHRoZSB1c2VyIChzZW5kZXIpIGFkZHJlc3MuAAAAAAtwcmltYXJ5X2tleQAAAAATAAAAKldoaWNoIHR5cGUgb2YgcmVjb3JkIHRoaXMgbGVhZiByZXByZXNlbnRzLgAAAAAAC3JlY29yZF90eXBlAAAAB9AAAAARQXJjaGl2ZVJlY29yZFR5cGUAAAAAAAByU2Vjb25kYXJ5IGtleSBhZGRyZXNzOgotIGBSZWZ1bmRCYWxhbmNlYDogdGhlIHRva2VuIGNvbnRyYWN0IGFkZHJlc3MuCi0gT3RoZXIgdHlwZXM6IGlnbm9yZWQgKG1heSBiZSBhbnkgYWRkcmVzcykuAAAAAAANc2Vjb25kYXJ5X2tleQAAAAAAABM=",
        "AAAAAQAAACxNZXRhZGF0YSBzdG9yZWQgYWxvbmdzaWRlIGVhY2ggYXJjaGl2ZSByb290LgAAAAAAAAAPQXJjaGl2ZU1ldGFkYXRhAAAAAAMAAAA/VW5peCB0aW1lc3RhbXAgKHNlY29uZHMpIHdoZW4gdGhpcyBhcmNoaXZlIGVwb2NoIHdhcyBjb21taXR0ZWQuAAAAAAxjb21taXR0ZWRfYXQAAAAGAAAAOUZyZWUtZm9ybSBkZXNjcmlwdGlvbiB0YWcgKGUuZy4gYCJ1c2VyX3ZvbHVtZToyMDI2LTA5ImApLgAAAAAAAAtkZXNjcmlwdGlvbgAAAAAQAAAANlRvdGFsIG51bWJlciBvZiBsZWFmIHJlY29yZHMgaW5jbHVkZWQgaW4gdGhpcyBhcmNoaXZlLgAAAAAADHJlY29yZF9jb3VudAAAAAQ=",
        "AAAAAwAAAJRSZWNvcmQgdHlwZXMgc3VwcG9ydGVkIGJ5IHRoZSBhcmNoaXZhbCBzeXN0ZW0uCgpUaGUgYHJlcHIodTMyKWAgZGlzY3JpbWluYW50IGRvdWJsZXMgYXMgdGhlIHRhZyBieXRlIHByZXBlbmRlZCB3aGVuCmNvbXB1dGluZyBsZWFmIGhhc2hlcyBvZmYtY2hhaW4uAAAAAAAAABFBcmNoaXZlUmVjb3JkVHlwZQAAAAAAAAMAAABFYERhdGFLZXk6OlVzZXJWb2x1bWUoYWRkcmVzcylgIOKAlCBjdW11bGF0aXZlIGxpZmV0aW1lIHJvdXRlZCB2b2x1bWUuAAAAAAAAClVzZXJWb2x1bWUAAAAAAAEAAABEYERhdGFLZXk6OlVzZXJTcGVuZGluZyhhZGRyZXNzKWAg4oCUIHBhY2tlZCAyNC1ob3VyIHNwZW5kaW5nIHdpbmRvdy4AAAAMVXNlclNwZW5kaW5nAAAAAgAAAENgRGF0YUtleTo6UmVmdW5kQmFsYW5jZSh1c2VyLCB0b2tlbilgIOKAlCB1bmNsYWltZWQgcmVmdW5kIGJhbGFuY2UuAAAAAA1SZWZ1bmRCYWxhbmNlAAAAAAAAAw==" ]),
      options
    )
  }
  public readonly fromJSON = {
    ping: this.txFromJSON<Result<void>>,
        get_fee: this.txFromJSON<i128>,
        upgrade: this.txFromJSON<Result<void>>,
        version: this.txFromJSON<string>,
        has_role: this.txFromJSON<boolean>,
        unfreeze: this.txFromJSON<Result<void>>,
        get_admin: this.txFromJSON<Option<string>>,
        get_price: this.txFromJSON<Result<PriceData>>,
        is_frozen: this.txFromJSON<boolean>,
        is_paused: this.txFromJSON<boolean>,
        set_admin: this.txFromJSON<Result<void>>,
        set_pause: this.txFromJSON<Result<void>>,
        grant_role: this.txFromJSON<Result<void>>,
        initialize: this.txFromJSON<Result<void>>,
        quote_swap: this.txFromJSON<Result<SwapQuote>>,
        set_paused: this.txFromJSON<Result<void>>,
        assign_role: this.txFromJSON<Result<void>>,
        claim_admin: this.txFromJSON<Result<void>>,
        revoke_role: this.txFromJSON<Result<void>>,
        set_fee_bps: this.txFromJSON<Result<void>>,
        queue_action: this.txFromJSON<Result<u64>>,
        register_dex: this.txFromJSON<Result<void>>,
        cancel_action: this.txFromJSON<Result<void>>,
        harvest_yield: this.txFromJSON<Result<i128>>,
        route_payment: this.txFromJSON<Result<void>>,
        set_min_limit: this.txFromJSON<Result<void>>,
        cancel_upgrade: this.txFromJSON<Result<void>>,
        deregister_dex: this.txFromJSON<Result<void>>,
        execute_action: this.txFromJSON<Result<void>>,
        get_meta_nonce: this.txFromJSON<u64>,
        get_rate_limit: this.txFromJSON<u32>,
        get_role_admin: this.txFromJSON<Role>,
        is_blacklisted: this.txFromJSON<boolean>,
        recover_tokens: this.txFromJSON<Result<void>>,
        route_payments: this.txFromJSON<Result<void>>,
        set_fee_config: this.txFromJSON<Result<void>>,
        set_governance: this.txFromJSON<Result<void>>,
        set_kyc_config: this.txFromJSON<Result<void>>,
        set_rate_limit: this.txFromJSON<Result<void>>,
        transfer_admin: this.txFromJSON<Result<void>>,
        approve_upgrade: this.txFromJSON<Result<void>>,
        get_pause_level: this.txFromJSON<PauseLevel>,
        get_role_member: this.txFromJSON<Option<string>>,
        get_user_record: this.txFromJSON<UserRecord>,
        get_user_volume: this.txFromJSON<i128>,
        renew_heartbeat: this.txFromJSON<Result<void>>,
        set_pause_level: this.txFromJSON<Result<void>>,
        withdraw_refund: this.txFromJSON<Result<void>>,
        deposit_to_yield: this.txFromJSON<Result<void>>,
        emergency_freeze: this.txFromJSON<Result<void>>,
        get_archive_info: this.txFromJSON<Option<readonly [Buffer, ArchiveMetadata]>>,
        get_fee_proposal: this.txFromJSON<Option<FeeProposal>>,
        set_price_oracle: this.txFromJSON<Result<void>>,
        blacklist_address: this.txFromJSON<Result<void>>,
        claim_all_refunds: this.txFromJSON<Result<i128>>,
        get_archive_epoch: this.txFromJSON<u64>,
        get_kyc_threshold: this.txFromJSON<Option<i128>>,
        get_queued_action: this.txFromJSON<Result<TimelockEntry>>,
        is_dex_registered: this.txFromJSON<boolean>,
        emergency_withdraw: this.txFromJSON<Result<void>>,
        get_fallback_price: this.txFromJSON<Option<PriceData>>,
        get_refund_balance: this.txFromJSON<i128>,
        get_yield_position: this.txFromJSON<i128>,
        propose_fee_change: this.txFromJSON<Result<u64>>,
        route_payment_meta: this.txFromJSON<Result<void>>,
        set_fallback_price: this.txFromJSON<Result<void>>,
        set_yield_protocol: this.txFromJSON<Result<void>>,
        add_supported_token: this.txFromJSON<Result<void>>,
        commit_archive_root: this.txFromJSON<Result<u64>>,
        get_multisig_config: this.txFromJSON<Result<MultisigConfig>>,
        migrate_user_record: this.txFromJSON<boolean>,
        remove_backup_admin: this.txFromJSON<Result<void>>,
        route_multihop_swap: this.txFromJSON<Result<i128>>,
        set_multisig_config: this.txFromJSON<Result<void>>,
        unblacklist_address: this.txFromJSON<Result<void>>,
        withdraw_from_yield: this.txFromJSON<Result<void>>,
        configure_governance: this.txFromJSON<Result<void>>,
        get_dead_mans_switch: this.txFromJSON<readonly [Option<string>, u64, u64, u64]>,
        get_max_slippage_bps: this.txFromJSON<i128>,
        set_max_slippage_bps: this.txFromJSON<Result<void>>,
        execute_batch_actions: this.txFromJSON<Result<void>>,
        get_effective_fee_bps: this.txFromJSON<i128>,
        get_upgrade_approvals: this.txFromJSON<Array<string>>,
        is_upgrade_authorized: this.txFromJSON<Result<boolean>>,
        set_fee_config_legacy: this.txFromJSON<Result<void>>,
        set_platform_treasury: this.txFromJSON<Result<void>>,
        get_heartbeat_operator: this.txFromJSON<Option<string>>,
        prune_archived_entries: this.txFromJSON<Result<u32>>,
        set_heartbeat_operator: this.txFromJSON<Result<void>>,
        approve_multisig_config: this.txFromJSON<Result<u32>>,
        revoke_upgrade_approval: this.txFromJSON<Result<void>>,
        route_payment_with_swap: this.txFromJSON<Result<i128>>,
        set_staleness_threshold: this.txFromJSON<Result<void>>,
        get_rate_limit_remaining: this.txFromJSON<u32>,
        route_payment_with_quote: this.txFromJSON<Result<i128>>,
        route_payments_with_swap: this.txFromJSON<Result<i128>>,
        set_rate_limit_whitelist: this.txFromJSON<Result<void>>,
        get_pair_max_slippage_bps: this.txFromJSON<Result<i128>>,
        is_rate_limit_whitelisted: this.txFromJSON<boolean>,
        remove_heartbeat_operator: this.txFromJSON<Result<void>>,
        set_backup_admin_internal: this.txFromJSON<Result<void>>,
        set_pair_max_slippage_bps: this.txFromJSON<Result<void>>,
        is_dead_mans_switch_expired: this.txFromJSON<boolean>,
        remove_rate_limit_whitelist: this.txFromJSON<Result<void>>,
        route_payment_with_swap_raw: this.txFromJSON<Result<void>>,
        route_split_payment_with_swap: this.txFromJSON<Result<i128>>
  }
}