#![no_std]

//! Linear token vesting contract with cliff and optional revocation.
//!
//! A grantor deposits `total` tokens for a beneficiary under a schedule with
//! start timestamp `start`, cliff offset `cliff` (seconds after `start`), and
//! total vesting `duration` (seconds after `start`).
//!
//! Nothing vests strictly before `start + cliff`. At and after `start + cliff`
//! tokens vest linearly with exact integer floor arithmetic until
//! `start + duration`, at which point 100% of `total` is vested with zero dust.
//!
//! If `revocable` is true, the grantor may call `revoke(id)` to stop further
//! vesting: any already-vested unclaimed tokens remain claimable by the
//! beneficiary, and the unvested remainder returns to the grantor.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;
const PERSISTENT_TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const PERSISTENT_TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// Vesting total must be strictly positive.
    InvalidAmount = 1,
    /// Duration must be > 0, cliff must be <= duration, and start + duration must fit in u64.
    InvalidSchedule = 2,
    /// No vesting schedule exists for the supplied ID.
    ScheduleNotFound = 3,
    /// No vested tokens are currently available to claim.
    NothingToClaim = 4,
    /// The schedule was created as non-revocable.
    NotRevocable = 5,
    /// The schedule has already been revoked.
    AlreadyRevoked = 6,
    /// Schedule ID counter overflowed u64.
    CounterOverflow = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VestingSchedule {
    pub id: u64,
    pub grantor: Address,
    pub beneficiary: Address,
    pub token: Address,
    pub total: i128,
    pub claimed: i128,
    pub start: u64,
    pub cliff: u64,
    pub duration: u64,
    pub revocable: bool,
    pub revoked: bool,
    pub revoked_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
enum DataKey {
    Counter,
    Schedule(u64),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScheduleCreated {
    #[topic]
    pub id: u64,
    #[topic]
    pub grantor: Address,
    #[topic]
    pub beneficiary: Address,
    pub token: Address,
    pub total: i128,
    pub start: u64,
    pub cliff: u64,
    pub duration: u64,
    pub revocable: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TokensClaimed {
    #[topic]
    pub id: u64,
    #[topic]
    pub beneficiary: Address,
    pub token: Address,
    pub amount: i128,
    pub total_claimed: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScheduleRevoked {
    #[topic]
    pub id: u64,
    #[topic]
    pub grantor: Address,
    pub token: Address,
    pub vested_at_revoke: i128,
    pub refunded: i128,
}

fn extend_instance_ttl(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

fn extend_persistent_ttl(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);
}

/// Computes `floor(total * elapsed / duration)` with exact integer math.
///
/// Splits `total = q * duration + r` so intermediate multiplication only ever
/// operates on `r * elapsed` (bounded by `u64::MAX * u64::MAX`, which fits in
/// `u128`), avoiding overflow for large `i128` totals while guaranteeing exact
/// full vesting at `timestamp >= start + duration`.
pub fn compute_vested(total: i128, start: u64, cliff: u64, duration: u64, timestamp: u64) -> i128 {
    let cliff_end = start.saturating_add(cliff);
    if timestamp < cliff_end {
        return 0;
    }
    let end = start.saturating_add(duration);
    if timestamp >= end {
        return total;
    }
    let elapsed = u128::from(timestamp - start);
    let dur = u128::from(duration);
    let total_u = total.cast_unsigned();
    let q = total_u / dur;
    let r = total_u % dur;
    (q * elapsed + (r * elapsed) / dur).cast_signed()
}

#[contract]
pub struct LinearVesting;

#[contractimpl]
impl LinearVesting {
    /// Create a new linear vesting schedule and lock `total` of `token`.
    ///
    /// `cliff` and `duration` are offsets in seconds relative to `start`.
    /// Returns the newly assigned schedule ID.
    #[allow(clippy::too_many_arguments)]
    pub fn create(
        env: Env,
        grantor: Address,
        beneficiary: Address,
        token: Address,
        total: i128,
        start: u64,
        cliff: u64,
        duration: u64,
        revocable: bool,
    ) -> Result<u64, Error> {
        grantor.require_auth();

        if total <= 0 {
            return Err(Error::InvalidAmount);
        }
        if duration == 0 || cliff > duration || start.checked_add(duration).is_none() {
            return Err(Error::InvalidSchedule);
        }

        let current_id: u64 = env.storage().instance().get(&DataKey::Counter).unwrap_or(0);
        let id = current_id.checked_add(1).ok_or(Error::CounterOverflow)?;

        let schedule = VestingSchedule {
            id,
            grantor: grantor.clone(),
            beneficiary: beneficiary.clone(),
            token: token.clone(),
            total,
            claimed: 0,
            start,
            cliff,
            duration,
            revocable,
            revoked: false,
            revoked_at: 0,
        };

        let key = DataKey::Schedule(id);
        env.storage().instance().set(&DataKey::Counter, &id);
        env.storage().persistent().set(&key, &schedule);
        extend_instance_ttl(&env);
        extend_persistent_ttl(&env, &key);

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&grantor, env.current_contract_address(), &total);

        ScheduleCreated {
            id,
            grantor,
            beneficiary,
            token,
            total,
            start,
            cliff,
            duration,
            revocable,
        }
        .publish(&env);

        Ok(id)
    }

    /// Claim all currently vested, unclaimed tokens as the beneficiary.
    /// Returns the amount transferred.
    pub fn claim(env: Env, id: u64) -> Result<i128, Error> {
        let key = DataKey::Schedule(id);
        let mut schedule: VestingSchedule = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::ScheduleNotFound)?;

        schedule.beneficiary.require_auth();

        let effective_time = if schedule.revoked {
            schedule.revoked_at
        } else {
            env.ledger().timestamp()
        };
        let vested = compute_vested(
            schedule.total,
            schedule.start,
            schedule.cliff,
            schedule.duration,
            effective_time,
        );
        let claimable = vested - schedule.claimed;
        if claimable <= 0 {
            return Err(Error::NothingToClaim);
        }

        schedule.claimed += claimable;
        env.storage().persistent().set(&key, &schedule);
        extend_instance_ttl(&env);
        extend_persistent_ttl(&env, &key);

        let token_client = token::Client::new(&env, &schedule.token);
        token_client.transfer(
            &env.current_contract_address(),
            &schedule.beneficiary,
            &claimable,
        );

        TokensClaimed {
            id,
            beneficiary: schedule.beneficiary,
            token: schedule.token,
            amount: claimable,
            total_claimed: schedule.claimed,
        }
        .publish(&env);

        Ok(claimable)
    }

    /// Revoke a revocable schedule as the grantor.
    ///
    /// Tokens vested up to the current ledger timestamp remain claimable by
    /// the beneficiary; the unvested remainder is returned to the grantor.
    /// Returns the refunded amount.
    pub fn revoke(env: Env, id: u64) -> Result<i128, Error> {
        let key = DataKey::Schedule(id);
        let mut schedule: VestingSchedule = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::ScheduleNotFound)?;

        if !schedule.revocable {
            return Err(Error::NotRevocable);
        }
        if schedule.revoked {
            return Err(Error::AlreadyRevoked);
        }

        schedule.grantor.require_auth();

        let now = env.ledger().timestamp();
        let vested = compute_vested(
            schedule.total,
            schedule.start,
            schedule.cliff,
            schedule.duration,
            now,
        );
        let refund = schedule.total - vested;

        schedule.revoked = true;
        schedule.revoked_at = now;
        env.storage().persistent().set(&key, &schedule);
        extend_instance_ttl(&env);
        extend_persistent_ttl(&env, &key);

        if refund > 0 {
            let token_client = token::Client::new(&env, &schedule.token);
            token_client.transfer(&env.current_contract_address(), &schedule.grantor, &refund);
        }

        ScheduleRevoked {
            id,
            grantor: schedule.grantor,
            token: schedule.token,
            vested_at_revoke: vested,
            refunded: refund,
        }
        .publish(&env);

        Ok(refund)
    }

    /// Return the total vested amount for `id` at the current time (or `revoked_at`).
    pub fn vested_amount(env: Env, id: u64) -> Result<i128, Error> {
        let schedule: VestingSchedule = env
            .storage()
            .persistent()
            .get(&DataKey::Schedule(id))
            .ok_or(Error::ScheduleNotFound)?;
        let effective_time = if schedule.revoked {
            schedule.revoked_at
        } else {
            env.ledger().timestamp()
        };
        Ok(compute_vested(
            schedule.total,
            schedule.start,
            schedule.cliff,
            schedule.duration,
            effective_time,
        ))
    }

    /// Return the amount currently claimable by the beneficiary for `id`.
    pub fn claimable_amount(env: Env, id: u64) -> Result<i128, Error> {
        let schedule: VestingSchedule = env
            .storage()
            .persistent()
            .get(&DataKey::Schedule(id))
            .ok_or(Error::ScheduleNotFound)?;
        let effective_time = if schedule.revoked {
            schedule.revoked_at
        } else {
            env.ledger().timestamp()
        };
        let vested = compute_vested(
            schedule.total,
            schedule.start,
            schedule.cliff,
            schedule.duration,
            effective_time,
        );
        Ok(vested - schedule.claimed)
    }

    /// Fetch stored details for a vesting schedule by ID.
    pub fn get_schedule(env: Env, id: u64) -> Result<VestingSchedule, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Schedule(id))
            .ok_or(Error::ScheduleNotFound)
    }

    /// Return the total number of vesting schedules created so far.
    pub fn schedule_count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::Counter).unwrap_or(0)
    }
}

#[cfg(test)]
mod test;
