#![no_std]

//! Time-locked gift contract for Soroban.
//!
//! A sender locks a token amount for a recipient until `unlock_at`. Once the
//! ledger timestamp reaches `unlock_at`, the recipient may call `claim(id)`.
//! If the gift remains unclaimed at or after `reclaim_after`, the sender may
//! call `reclaim(id)` to recover the funds.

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
    /// Gift amount must be strictly positive.
    InvalidAmount = 1,
    /// reclaim_after must be strictly greater than unlock_at.
    InvalidSchedule = 2,
    /// No gift exists for the supplied ID.
    GiftNotFound = 3,
    /// The gift cannot be claimed before unlock_at.
    NotUnlockedYet = 4,
    /// The gift cannot be reclaimed before reclaim_after.
    ReclaimNotReady = 5,
    /// The gift has already been claimed by the recipient.
    AlreadyClaimed = 6,
    /// The gift has already been reclaimed by the sender.
    AlreadyReclaimed = 7,
    /// Gift ID counter overflowed u64.
    CounterOverflow = 8,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum GiftStatus {
    Pending,
    Claimed,
    Reclaimed,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Gift {
    pub id: u64,
    pub from: Address,
    pub to: Address,
    pub token: Address,
    pub amount: i128,
    pub unlock_at: u64,
    pub reclaim_after: u64,
    pub status: GiftStatus,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
enum DataKey {
    Counter,
    Gift(u64),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GiftSent {
    #[topic]
    pub id: u64,
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub token: Address,
    pub amount: i128,
    pub unlock_at: u64,
    pub reclaim_after: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GiftClaimed {
    #[topic]
    pub id: u64,
    #[topic]
    pub to: Address,
    pub token: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GiftReclaimed {
    #[topic]
    pub id: u64,
    #[topic]
    pub from: Address,
    pub token: Address,
    pub amount: i128,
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

#[contract]
pub struct TimelockedGift;

#[contractimpl]
impl TimelockedGift {
    /// Lock `amount` of `token` from `from` as a gift for `to`.
    ///
    /// The recipient can claim at or after `unlock_at` (Unix timestamp, seconds).
    /// If unclaimed, the sender can reclaim at or after `reclaim_after`.
    /// Returns the newly assigned gift ID.
    pub fn send(
        env: Env,
        from: Address,
        to: Address,
        token: Address,
        amount: i128,
        unlock_at: u64,
        reclaim_after: u64,
    ) -> Result<u64, Error> {
        from.require_auth();

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if reclaim_after <= unlock_at {
            return Err(Error::InvalidSchedule);
        }

        let current_id: u64 = env.storage().instance().get(&DataKey::Counter).unwrap_or(0);
        let id = current_id.checked_add(1).ok_or(Error::CounterOverflow)?;

        let gift = Gift {
            id,
            from: from.clone(),
            to: to.clone(),
            token: token.clone(),
            amount,
            unlock_at,
            reclaim_after,
            status: GiftStatus::Pending,
        };

        let key = DataKey::Gift(id);
        env.storage().instance().set(&DataKey::Counter, &id);
        env.storage().persistent().set(&key, &gift);
        extend_instance_ttl(&env);
        extend_persistent_ttl(&env, &key);

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&from, env.current_contract_address(), &amount);

        GiftSent {
            id,
            from,
            to,
            token,
            amount,
            unlock_at,
            reclaim_after,
        }
        .publish(&env);

        Ok(id)
    }

    /// Claim a gift as its recipient once the ledger timestamp reaches `unlock_at`.
    pub fn claim(env: Env, id: u64) -> Result<(), Error> {
        let key = DataKey::Gift(id);
        let mut gift: Gift = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::GiftNotFound)?;

        match gift.status {
            GiftStatus::Claimed => return Err(Error::AlreadyClaimed),
            GiftStatus::Reclaimed => return Err(Error::AlreadyReclaimed),
            GiftStatus::Pending => {}
        }

        if env.ledger().timestamp() < gift.unlock_at {
            return Err(Error::NotUnlockedYet);
        }

        gift.to.require_auth();

        gift.status = GiftStatus::Claimed;
        env.storage().persistent().set(&key, &gift);
        extend_instance_ttl(&env);
        extend_persistent_ttl(&env, &key);

        let token_client = token::Client::new(&env, &gift.token);
        token_client.transfer(&env.current_contract_address(), &gift.to, &gift.amount);

        GiftClaimed {
            id,
            to: gift.to,
            token: gift.token,
            amount: gift.amount,
        }
        .publish(&env);

        Ok(())
    }

    /// Reclaim an unclaimed gift as its sender once the ledger timestamp reaches `reclaim_after`.
    pub fn reclaim(env: Env, id: u64) -> Result<(), Error> {
        let key = DataKey::Gift(id);
        let mut gift: Gift = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::GiftNotFound)?;

        match gift.status {
            GiftStatus::Claimed => return Err(Error::AlreadyClaimed),
            GiftStatus::Reclaimed => return Err(Error::AlreadyReclaimed),
            GiftStatus::Pending => {}
        }

        if env.ledger().timestamp() < gift.reclaim_after {
            return Err(Error::ReclaimNotReady);
        }

        gift.from.require_auth();

        gift.status = GiftStatus::Reclaimed;
        env.storage().persistent().set(&key, &gift);
        extend_instance_ttl(&env);
        extend_persistent_ttl(&env, &key);

        let token_client = token::Client::new(&env, &gift.token);
        token_client.transfer(&env.current_contract_address(), &gift.from, &gift.amount);

        GiftReclaimed {
            id,
            from: gift.from,
            token: gift.token,
            amount: gift.amount,
        }
        .publish(&env);

        Ok(())
    }

    /// Fetch stored details for a gift by ID.
    pub fn get_gift(env: Env, id: u64) -> Result<Gift, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Gift(id))
            .ok_or(Error::GiftNotFound)
    }

    /// Return the total number of gifts created so far.
    pub fn gift_count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::Counter).unwrap_or(0)
    }
}

#[cfg(test)]
mod test;
