#![no_std]

//! Donation matching pool.
//!
//! A sponsor deposits a matching budget (`cap`) for a beneficiary. Until
//! `end`, every donation is paid straight to the beneficiary together with a
//! matched amount from the pool, at `match_ratio_bps` basis points of the
//! donation (10_000 bps = 1:1). When the pool runs low, the last donation is
//! matched only partly, and later donations still go through unmatched. After
//! `end`, the sponsor reclaims whatever is left in the pool.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;

/// 100% in basis points: a ratio of `BPS_DENOMINATOR` matches 1:1.
pub const BPS_DENOMINATOR: u32 = 10_000;
/// Highest accepted ratio: 100x the donation.
pub const MAX_MATCH_RATIO_BPS: u32 = 1_000_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// A donation amount is zero or negative.
    InvalidAmount = 1,
    /// `match_ratio_bps` is zero or above `MAX_MATCH_RATIO_BPS`.
    InvalidRatio = 2,
    /// `cap` is zero or negative.
    InvalidCap = 3,
    /// `end` is not after the current ledger timestamp.
    InvalidEnd = 4,
    /// No pool exists for the given ID.
    PoolNotFound = 5,
    /// `donate` was called at or after `end`.
    PoolEnded = 6,
    /// `withdraw_unused` was called before `end`.
    PoolNotEnded = 7,
    /// The pool has no funds left to withdraw.
    NothingToWithdraw = 8,
    /// The pool ID counter reached `u64::MAX`.
    CounterOverflow = 9,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pool {
    pub id: u64,
    pub sponsor: Address,
    pub beneficiary: Address,
    pub token: Address,
    pub match_ratio_bps: u32,
    /// Matching budget deposited by the sponsor at creation.
    pub cap: i128,
    /// Matching funds still held by the contract.
    pub remaining: i128,
    pub end: u64,
    /// Sum of all donations paid through the pool.
    pub total_donated: i128,
    /// Sum of all matched amounts paid from the pool.
    pub total_matched: i128,
    /// Amount the sponsor took back with `withdraw_unused`.
    pub withdrawn: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
enum DataKey {
    Counter,
    Pool(u64),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PoolCreated {
    #[topic]
    pub id: u64,
    #[topic]
    pub sponsor: Address,
    #[topic]
    pub beneficiary: Address,
    pub token: Address,
    pub match_ratio_bps: u32,
    pub cap: i128,
    pub end: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Donated {
    #[topic]
    pub id: u64,
    #[topic]
    pub from: Address,
    pub amount: i128,
    pub matched: i128,
    pub remaining: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UnusedWithdrawn {
    #[topic]
    pub id: u64,
    #[topic]
    pub sponsor: Address,
    pub amount: i128,
}

/// The match owed for `amount` at `ratio_bps`, limited to `remaining`.
///
/// Computes `floor(amount * ratio_bps / 10_000)` without overflowing:
/// `amount = q * 10_000 + r`, so the result is `q * ratio + r * ratio / 10_000`.
/// `r * ratio` always fits, and if `q * ratio` overflows the true match is
/// above `i128::MAX >= remaining`, so saturating is exact after the cap.
pub fn compute_match(amount: i128, ratio_bps: u32, remaining: i128) -> i128 {
    if amount <= 0 || remaining <= 0 {
        return 0;
    }
    let denom = i128::from(BPS_DENOMINATOR);
    let ratio = i128::from(ratio_bps);
    let q = amount / denom;
    let r = amount % denom;
    let full = q.saturating_mul(ratio).saturating_add(r * ratio / denom);
    full.min(remaining)
}

fn load(env: &Env, id: u64) -> Result<Pool, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Pool(id))
        .ok_or(Error::PoolNotFound)
}

fn save(env: &Env, pool: &Pool) {
    let key = DataKey::Pool(pool.id);
    env.storage().persistent().set(&key, pool);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[contract]
pub struct DonationMatching;

#[contractimpl]
impl DonationMatching {
    /// Create a matching pool and deposit `cap` of `token` from `sponsor`.
    ///
    /// Requires `sponsor` authorization. Returns the new pool ID.
    pub fn create(
        env: Env,
        sponsor: Address,
        beneficiary: Address,
        token: Address,
        match_ratio_bps: u32,
        cap: i128,
        end: u64,
    ) -> Result<u64, Error> {
        sponsor.require_auth();

        if match_ratio_bps == 0 || match_ratio_bps > MAX_MATCH_RATIO_BPS {
            return Err(Error::InvalidRatio);
        }
        if cap <= 0 {
            return Err(Error::InvalidCap);
        }
        if end <= env.ledger().timestamp() {
            return Err(Error::InvalidEnd);
        }

        let last: u64 = env.storage().instance().get(&DataKey::Counter).unwrap_or(0);
        let id = last.checked_add(1).ok_or(Error::CounterOverflow)?;
        env.storage().instance().set(&DataKey::Counter, &id);

        save(
            &env,
            &Pool {
                id,
                sponsor: sponsor.clone(),
                beneficiary: beneficiary.clone(),
                token: token.clone(),
                match_ratio_bps,
                cap,
                remaining: cap,
                end,
                total_donated: 0,
                total_matched: 0,
                withdrawn: 0,
            },
        );

        token::Client::new(&env, &token).transfer(&sponsor, env.current_contract_address(), &cap);

        PoolCreated {
            id,
            sponsor,
            beneficiary,
            token,
            match_ratio_bps,
            cap,
            end,
        }
        .publish(&env);

        Ok(id)
    }

    /// Donate `amount` from `from` to the pool's beneficiary, plus the match.
    ///
    /// Requires `from` authorization and a ledger timestamp before `end`. The
    /// donation goes straight from `from` to the beneficiary; the match is
    /// paid from the pool. Returns the matched amount, which is less than
    /// the full ratio when the pool runs out, and `0` once it is empty.
    pub fn donate(env: Env, id: u64, from: Address, amount: i128) -> Result<i128, Error> {
        from.require_auth();
        let mut pool = load(&env, id)?;

        if env.ledger().timestamp() >= pool.end {
            return Err(Error::PoolEnded);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let matched = compute_match(amount, pool.match_ratio_bps, pool.remaining);
        pool.remaining -= matched;
        pool.total_donated = pool.total_donated.saturating_add(amount);
        pool.total_matched += matched;
        save(&env, &pool);

        let token = token::Client::new(&env, &pool.token);
        token.transfer(&from, &pool.beneficiary, &amount);
        if matched > 0 {
            token.transfer(&env.current_contract_address(), &pool.beneficiary, &matched);
        }

        Donated {
            id,
            from,
            amount,
            matched,
            remaining: pool.remaining,
        }
        .publish(&env);

        Ok(matched)
    }

    /// Return the unused matching funds of pool `id` to the sponsor.
    ///
    /// Requires the sponsor's authorization and a ledger timestamp at or
    /// after `end`. Returns the amount withdrawn.
    pub fn withdraw_unused(env: Env, id: u64) -> Result<i128, Error> {
        let mut pool = load(&env, id)?;
        pool.sponsor.require_auth();

        if env.ledger().timestamp() < pool.end {
            return Err(Error::PoolNotEnded);
        }
        if pool.remaining == 0 {
            return Err(Error::NothingToWithdraw);
        }

        let amount = pool.remaining;
        pool.remaining = 0;
        pool.withdrawn = amount;
        save(&env, &pool);

        token::Client::new(&env, &pool.token).transfer(
            &env.current_contract_address(),
            &pool.sponsor,
            &amount,
        );

        UnusedWithdrawn {
            id,
            sponsor: pool.sponsor,
            amount,
        }
        .publish(&env);

        Ok(amount)
    }

    /// Return the match a donation of `amount` to pool `id` would get now.
    pub fn quote_match(env: Env, id: u64, amount: i128) -> Result<i128, Error> {
        let pool = load(&env, id)?;
        if env.ledger().timestamp() >= pool.end {
            return Ok(0);
        }
        Ok(compute_match(amount, pool.match_ratio_bps, pool.remaining))
    }

    /// Return pool `id`.
    pub fn get(env: Env, id: u64) -> Result<Pool, Error> {
        load(&env, id)
    }

    /// Return the number of pools created so far.
    pub fn pool_count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::Counter).unwrap_or(0)
    }
}

#[cfg(test)]
mod test;
