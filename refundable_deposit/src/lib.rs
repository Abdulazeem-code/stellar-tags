#![no_std]

//! Refundable deposit with expiry.
//!
//! A payer locks a deposit for a holder (a landlord, a venue, a rental shop).
//! Until `expiry` the holder can claim part or all of it. From `expiry`
//! onwards anyone can trigger the refund, which returns whatever the holder
//! did not claim to the payer.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The amount is zero or negative.
    InvalidAmount = 1,
    /// `expiry` is not after the current ledger timestamp.
    InvalidExpiry = 2,
    /// No deposit exists for the given ID.
    DepositNotFound = 3,
    /// `claim` was called at or after `expiry`.
    Expired = 4,
    /// `refund` was called before `expiry`.
    NotExpired = 5,
    /// The claim is larger than the unclaimed remainder.
    InsufficientRemaining = 6,
    /// The deposit was already refunded.
    AlreadyRefunded = 7,
    /// The deposit ID counter reached `u64::MAX`.
    CounterOverflow = 8,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deposit {
    pub id: u64,
    pub payer: Address,
    pub holder: Address,
    pub token: Address,
    /// Amount locked at creation.
    pub amount: i128,
    /// Total claimed by the holder so far.
    pub claimed: i128,
    pub expiry: u64,
    pub refunded: bool,
}

impl Deposit {
    /// Amount still held by the contract for this deposit.
    pub fn remaining(&self) -> i128 {
        if self.refunded {
            0
        } else {
            self.amount - self.claimed
        }
    }
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
enum DataKey {
    Counter,
    Deposit(u64),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deposited {
    #[topic]
    pub id: u64,
    #[topic]
    pub payer: Address,
    #[topic]
    pub holder: Address,
    pub token: Address,
    pub amount: i128,
    pub expiry: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Claimed {
    #[topic]
    pub id: u64,
    #[topic]
    pub holder: Address,
    pub amount: i128,
    pub remaining: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Refunded {
    #[topic]
    pub id: u64,
    #[topic]
    pub payer: Address,
    pub amount: i128,
}

fn load(env: &Env, id: u64) -> Result<Deposit, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Deposit(id))
        .ok_or(Error::DepositNotFound)
}

fn save(env: &Env, deposit: &Deposit) {
    let key = DataKey::Deposit(deposit.id);
    env.storage().persistent().set(&key, deposit);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[contract]
pub struct RefundableDeposit;

#[contractimpl]
impl RefundableDeposit {
    /// Lock `amount` of `token` from `payer` for `holder` until `expiry`.
    ///
    /// Requires `payer` authorization. Returns the new deposit ID.
    pub fn deposit(
        env: Env,
        payer: Address,
        holder: Address,
        token: Address,
        amount: i128,
        expiry: u64,
    ) -> Result<u64, Error> {
        payer.require_auth();

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if expiry <= env.ledger().timestamp() {
            return Err(Error::InvalidExpiry);
        }

        let last: u64 = env.storage().instance().get(&DataKey::Counter).unwrap_or(0);
        let id = last.checked_add(1).ok_or(Error::CounterOverflow)?;
        env.storage().instance().set(&DataKey::Counter, &id);

        save(
            &env,
            &Deposit {
                id,
                payer: payer.clone(),
                holder: holder.clone(),
                token: token.clone(),
                amount,
                claimed: 0,
                expiry,
                refunded: false,
            },
        );

        token::Client::new(&env, &token).transfer(&payer, env.current_contract_address(), &amount);

        Deposited {
            id,
            payer,
            holder,
            token,
            amount,
            expiry,
        }
        .publish(&env);

        Ok(id)
    }

    /// Claim `amount` of deposit `id` for the holder, before `expiry`.
    ///
    /// Requires the holder's authorization. Can be called several times, each
    /// for part of the deposit. Returns the remainder still held.
    pub fn claim(env: Env, id: u64, amount: i128) -> Result<i128, Error> {
        let mut deposit = load(&env, id)?;
        deposit.holder.require_auth();

        if env.ledger().timestamp() >= deposit.expiry {
            return Err(Error::Expired);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if amount > deposit.remaining() {
            return Err(Error::InsufficientRemaining);
        }

        deposit.claimed += amount;
        save(&env, &deposit);

        token::Client::new(&env, &deposit.token).transfer(
            &env.current_contract_address(),
            &deposit.holder,
            &amount,
        );

        let remaining = deposit.remaining();
        Claimed {
            id,
            holder: deposit.holder,
            amount,
            remaining,
        }
        .publish(&env);

        Ok(remaining)
    }

    /// Return the unclaimed remainder of deposit `id` to the payer.
    ///
    /// Anyone can call this once the ledger timestamp is at or after
    /// `expiry`; it needs no authorization because the funds can only go back
    /// to the payer. It can succeed only once per deposit. Returns the amount
    /// refunded, which is `0` if the holder claimed everything.
    pub fn refund(env: Env, id: u64) -> Result<i128, Error> {
        let mut deposit = load(&env, id)?;

        if deposit.refunded {
            return Err(Error::AlreadyRefunded);
        }
        if env.ledger().timestamp() < deposit.expiry {
            return Err(Error::NotExpired);
        }

        let amount = deposit.remaining();
        deposit.refunded = true;
        save(&env, &deposit);

        if amount > 0 {
            token::Client::new(&env, &deposit.token).transfer(
                &env.current_contract_address(),
                &deposit.payer,
                &amount,
            );
        }

        Refunded {
            id,
            payer: deposit.payer,
            amount,
        }
        .publish(&env);

        Ok(amount)
    }

    /// Return deposit `id`.
    pub fn get(env: Env, id: u64) -> Result<Deposit, Error> {
        load(&env, id)
    }

    /// Return the amount of deposit `id` still held by the contract.
    pub fn remaining(env: Env, id: u64) -> Result<i128, Error> {
        Ok(load(&env, id)?.remaining())
    }

    /// Return the number of deposits created so far.
    pub fn deposit_count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::Counter).unwrap_or(0)
    }
}

#[cfg(test)]
mod test;
