#![no_std]

//! Tip jar contract with short messages and per-owner, per-token totals.
//!
//! Supporters call `tip` to send tokens and an optional note (up to 140 bytes)
//! to a recipient address. The contract holds each recipient's per-token balance
//! until they call `withdraw`, tracks lifetime `total_received` per `(owner,
//! token)`, and retains the most recent 20 tips per recipient in a ring buffer.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
    IntoVal, String, Val, Vec,
};

#[cfg(test)]
mod test;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;

/// Maximum length of a tip message in UTF-8 bytes.
pub const MAX_MESSAGE_BYTES: u32 = 140;
/// Maximum number of recent tips retained per recipient before evicting the oldest.
pub const MAX_RECENT_TIPS: u32 = 20;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// Tip amount must be strictly positive.
    InvalidAmount = 1,
    /// Tip message exceeds `MAX_MESSAGE_BYTES` (140 bytes).
    MessageTooLong = 2,
    /// Owner has no withdrawable balance for the requested token.
    NothingToWithdraw = 3,
    /// Adding the tip would overflow `i128` balance or total received.
    AmountOverflow = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tip {
    pub from: Address,
    pub token: Address,
    pub amount: i128,
    pub message: String,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
struct TipBuffer {
    entries: Vec<Tip>,
    /// Slot of the oldest entry once `entries.len() == MAX_RECENT_TIPS`.
    head: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
enum DataKey {
    Balance(Address, Address),
    TotalReceived(Address, Address),
    RecentTips(Address),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TipSent {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
    pub message: String,
    pub total_received: i128,
    pub balance: i128,
    pub timestamp: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdrawn {
    #[topic]
    pub owner: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
}

impl TipBuffer {
    fn empty(env: &Env) -> Self {
        Self {
            entries: Vec::new(env),
            head: 0,
        }
    }

    fn push(&mut self, tip: Tip) {
        if self.entries.len() < MAX_RECENT_TIPS {
            self.entries.push_back(tip);
        } else {
            self.entries.set(self.head, tip);
            self.head = (self.head + 1) % MAX_RECENT_TIPS;
        }
    }

    fn recent(&self, env: &Env, limit: u32) -> Vec<Tip> {
        let len = self.entries.len();
        let take = limit.min(len);
        let mut out = Vec::new(env);
        for offset in 0..take {
            let idx = (self.head + len - 1 - offset) % len;
            if let Some(tip) = self.entries.get(idx) {
                out.push_back(tip);
            }
        }
        out
    }
}

fn extend_persistent(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn extend_persistent_if_exists(env: &Env, key: &DataKey) {
    if env.storage().persistent().has(key) {
        extend_persistent(env, key);
    }
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn write_persistent<V>(env: &Env, key: &DataKey, value: &V)
where
    V: IntoVal<Env, Val>,
{
    env.storage().persistent().set(key, value);
    extend_persistent(env, key);
}

fn read_i128(env: &Env, key: &DataKey) -> i128 {
    env.storage().persistent().get(key).unwrap_or(0)
}

#[contract]
pub struct TipJar;

#[contractimpl]
impl TipJar {
    /// Send a tip of `amount` `token` from `from` to `to` with an optional
    /// `message` (at most 140 bytes).
    ///
    /// Requires `from` authorization. Credits `to`'s withdrawable balance and
    /// cumulative total for `token`, records the tip in `to`'s 20-entry
    /// recent-tips ring buffer, extends storage TTLs, and emits `TipSent`.
    pub fn tip(
        env: Env,
        from: Address,
        to: Address,
        token: Address,
        amount: i128,
        message: String,
    ) -> Result<(), Error> {
        from.require_auth();

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if message.len() > MAX_MESSAGE_BYTES {
            return Err(Error::MessageTooLong);
        }

        let balance_key = DataKey::Balance(to.clone(), token.clone());
        let total_key = DataKey::TotalReceived(to.clone(), token.clone());
        let recent_key = DataKey::RecentTips(to.clone());

        let new_balance = read_i128(&env, &balance_key)
            .checked_add(amount)
            .ok_or(Error::AmountOverflow)?;
        let new_total = read_i128(&env, &total_key)
            .checked_add(amount)
            .ok_or(Error::AmountOverflow)?;

        let timestamp = env.ledger().timestamp();
        let mut buffer: TipBuffer = env
            .storage()
            .persistent()
            .get(&recent_key)
            .unwrap_or_else(|| TipBuffer::empty(&env));
        buffer.push(Tip {
            from: from.clone(),
            token: token.clone(),
            amount,
            message: message.clone(),
            timestamp,
        });

        write_persistent(&env, &balance_key, &new_balance);
        write_persistent(&env, &total_key, &new_total);
        write_persistent(&env, &recent_key, &buffer);
        extend_instance(&env);

        token::Client::new(&env, &token).transfer(&from, env.current_contract_address(), &amount);

        TipSent {
            from,
            to,
            token,
            amount,
            message,
            total_received: new_total,
            balance: new_balance,
            timestamp,
        }
        .publish(&env);

        Ok(())
    }

    /// Withdraw all accumulated `token` tips held in the contract for `owner`.
    ///
    /// Requires `owner` authorization. Returns the paid-out amount, extends
    /// storage TTLs, and emits `Withdrawn`.
    pub fn withdraw(env: Env, owner: Address, token: Address) -> Result<i128, Error> {
        owner.require_auth();

        let balance_key = DataKey::Balance(owner.clone(), token.clone());
        let amount = read_i128(&env, &balance_key);
        if amount <= 0 {
            return Err(Error::NothingToWithdraw);
        }

        write_persistent(&env, &balance_key, &0_i128);
        extend_persistent_if_exists(&env, &DataKey::TotalReceived(owner.clone(), token.clone()));
        extend_persistent_if_exists(&env, &DataKey::RecentTips(owner.clone()));
        extend_instance(&env);

        token::Client::new(&env, &token).transfer(&env.current_contract_address(), &owner, &amount);

        Withdrawn {
            owner,
            token,
            amount,
        }
        .publish(&env);

        Ok(amount)
    }

    /// Return the current withdrawable `token` balance held for `owner`.
    pub fn balance(env: Env, owner: Address, token: Address) -> i128 {
        read_i128(&env, &DataKey::Balance(owner, token))
    }

    /// Return the cumulative lifetime `token` amount tipped to `owner`.
    pub fn total_received(env: Env, owner: Address, token: Address) -> i128 {
        read_i128(&env, &DataKey::TotalReceived(owner, token))
    }

    /// Return up to `limit` (capped at `MAX_RECENT_TIPS`) recent tips received
    /// by `owner`, ordered newest-first.
    pub fn recent_tips(env: Env, owner: Address, limit: u32) -> Vec<Tip> {
        let key = DataKey::RecentTips(owner);
        env.storage()
            .persistent()
            .get::<_, TipBuffer>(&key)
            .map_or_else(|| Vec::new(&env), |buffer| buffer.recent(&env, limit))
    }
}
