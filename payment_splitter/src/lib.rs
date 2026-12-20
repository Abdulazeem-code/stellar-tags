#![no_std]

//! Payment splitter: fixed shares to several recipients.
//!
//! An admin creates a splitter with a fixed list of recipients and their
//! shares. Anyone can deposit any token into it. Each recipient pulls their
//! own part with `release`.
//!
//! Accounting is cumulative, per token: a recipient is owed
//! `floor(total_received * shares / total_shares) - already_released`.
//! Because the floor is taken over the running total instead of per deposit,
//! rounding remainders are never lost: they stay in the contract and become
//! payable as soon as later deposits make them add up to a whole stroop.
//! Nobody can ever be paid more than their exact share, and at any time at
//! most `recipient_count - 1` stroops of a token are waiting to be assigned.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env, Vec,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;

/// Upper bound on recipients per splitter, to keep share lookups cheap.
pub const MAX_RECIPIENTS: u32 = 20;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// `recipients` is empty or longer than `MAX_RECIPIENTS`.
    InvalidRecipients = 1,
    /// A recipient has zero shares.
    InvalidShares = 2,
    /// The same address appears twice in `recipients`.
    DuplicateRecipient = 3,
    /// The sum of the shares overflows `u32`.
    SharesOverflow = 4,
    /// A deposit amount is zero or negative.
    InvalidAmount = 5,
    /// The running total received for a token would overflow `i128`.
    AmountOverflow = 6,
    /// No splitter exists for the given ID.
    SplitterNotFound = 7,
    /// The address is not one of the splitter's recipients.
    NotRecipient = 8,
    /// The recipient has nothing to release for this token.
    NothingToRelease = 9,
    /// The splitter ID counter reached `u64::MAX`.
    CounterOverflow = 10,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Recipient {
    pub address: Address,
    pub shares: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Splitter {
    pub id: u64,
    /// The account that created the splitter. Shares are fixed, so the admin
    /// has no further powers.
    pub admin: Address,
    pub recipients: Vec<Recipient>,
    pub total_shares: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
enum DataKey {
    Counter,
    Splitter(u64),
    /// Total of `token` ever deposited into splitter `id`.
    Received(u64, Address),
    /// Total of `token` released to `recipient` from splitter `id`.
    Released(u64, Address, Address),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SplitterCreated {
    #[topic]
    pub id: u64,
    #[topic]
    pub admin: Address,
    pub recipients: Vec<Recipient>,
    pub total_shares: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentDeposited {
    #[topic]
    pub id: u64,
    #[topic]
    pub from: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
    pub total_received: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentReleased {
    #[topic]
    pub id: u64,
    #[topic]
    pub recipient: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
    pub total_released: i128,
}

/// `floor(total * shares / total_shares)` without overflow.
///
/// With `total = q * total_shares + r`, the result is
/// `q * shares + r * shares / total_shares`. Since `shares <= total_shares`,
/// `q * shares <= total`, and `r * shares < total_shares^2 <= u32::MAX^2`, so
/// neither product can overflow `i128`.
pub fn share_of(total: i128, shares: u32, total_shares: u32) -> i128 {
    let s = i128::from(shares);
    let t = i128::from(total_shares);
    let q = total / t;
    let r = total % t;
    q * s + r * s / t
}

fn extend(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn extend_splitter_and_instance(env: &Env, id: u64) {
    extend(env, &DataKey::Splitter(id));
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn load(env: &Env, id: u64) -> Result<Splitter, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Splitter(id))
        .ok_or(Error::SplitterNotFound)
}

fn shares_of(splitter: &Splitter, who: &Address) -> Result<u32, Error> {
    splitter
        .recipients
        .iter()
        .find(|r| r.address == *who)
        .map(|r| r.shares)
        .ok_or(Error::NotRecipient)
}

fn get_i128(env: &Env, key: &DataKey) -> i128 {
    env.storage().persistent().get(key).unwrap_or(0)
}

/// Returns `(pending, already_released)` for `recipient`.
fn pending_of(
    env: &Env,
    splitter: &Splitter,
    recipient: &Address,
    token: &Address,
) -> Result<(i128, i128), Error> {
    let shares = shares_of(splitter, recipient)?;
    let received = get_i128(env, &DataKey::Received(splitter.id, token.clone()));
    let released = get_i128(
        env,
        &DataKey::Released(splitter.id, token.clone(), recipient.clone()),
    );
    let due = share_of(received, shares, splitter.total_shares);
    Ok((due - released, released))
}

#[contract]
pub struct PaymentSplitter;

#[contractimpl]
impl PaymentSplitter {
    /// Create a splitter with fixed `(address, shares)` pairs.
    ///
    /// Requires `admin` authorization. Returns the new splitter ID.
    pub fn create(env: Env, admin: Address, recipients: Vec<(Address, u32)>) -> Result<u64, Error> {
        admin.require_auth();

        let count = recipients.len();
        if count == 0 || count > MAX_RECIPIENTS {
            return Err(Error::InvalidRecipients);
        }

        let mut stored: Vec<Recipient> = Vec::new(&env);
        let mut total_shares: u32 = 0;
        for (address, shares) in recipients.iter() {
            if shares == 0 {
                return Err(Error::InvalidShares);
            }
            if stored.iter().any(|r| r.address == address) {
                return Err(Error::DuplicateRecipient);
            }
            total_shares = total_shares
                .checked_add(shares)
                .ok_or(Error::SharesOverflow)?;
            stored.push_back(Recipient { address, shares });
        }

        let last: u64 = env.storage().instance().get(&DataKey::Counter).unwrap_or(0);
        let id = last.checked_add(1).ok_or(Error::CounterOverflow)?;
        env.storage().instance().set(&DataKey::Counter, &id);

        let splitter = Splitter {
            id,
            admin: admin.clone(),
            recipients: stored.clone(),
            total_shares,
        };
        env.storage()
            .persistent()
            .set(&DataKey::Splitter(id), &splitter);
        extend_splitter_and_instance(&env, id);

        SplitterCreated {
            id,
            admin,
            recipients: stored,
            total_shares,
        }
        .publish(&env);

        Ok(id)
    }

    /// Deposit `amount` of `token` from `from` into splitter `id`.
    ///
    /// Requires `from` authorization. Any token can be deposited; each one is
    /// accounted for separately. Returns the new total received for `token`.
    pub fn deposit(
        env: Env,
        id: u64,
        from: Address,
        token: Address,
        amount: i128,
    ) -> Result<i128, Error> {
        from.require_auth();
        load(&env, id)?;
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let key = DataKey::Received(id, token.clone());
        let total_received = get_i128(&env, &key)
            .checked_add(amount)
            .ok_or(Error::AmountOverflow)?;
        env.storage().persistent().set(&key, &total_received);
        extend(&env, &key);
        extend_splitter_and_instance(&env, id);

        token::Client::new(&env, &token).transfer(&from, env.current_contract_address(), &amount);

        PaymentDeposited {
            id,
            from,
            token,
            amount,
            total_received,
        }
        .publish(&env);

        Ok(total_received)
    }

    /// Pay `recipient` everything they are owed in `token` from splitter `id`.
    ///
    /// Requires the recipient's authorization; outsiders cannot release.
    /// Returns the amount paid.
    pub fn release(env: Env, id: u64, recipient: Address, token: Address) -> Result<i128, Error> {
        recipient.require_auth();
        let splitter = load(&env, id)?;

        let (amount, released) = pending_of(&env, &splitter, &recipient, &token)?;
        if amount <= 0 {
            return Err(Error::NothingToRelease);
        }

        let key = DataKey::Released(id, token.clone(), recipient.clone());
        let total_released = released + amount;
        env.storage().persistent().set(&key, &total_released);
        extend(&env, &key);
        extend(&env, &DataKey::Received(id, token.clone()));
        extend_splitter_and_instance(&env, id);

        token::Client::new(&env, &token).transfer(
            &env.current_contract_address(),
            &recipient,
            &amount,
        );

        PaymentReleased {
            id,
            recipient,
            token,
            amount,
            total_released,
        }
        .publish(&env);

        Ok(amount)
    }

    /// Return what `recipient` could release in `token` from splitter `id` now.
    pub fn pending(env: Env, id: u64, recipient: Address, token: Address) -> Result<i128, Error> {
        let splitter = load(&env, id)?;
        Ok(pending_of(&env, &splitter, &recipient, &token)?.0)
    }

    /// Return the total of `token` released to `recipient` from splitter `id`.
    pub fn released(env: Env, id: u64, recipient: Address, token: Address) -> Result<i128, Error> {
        let splitter = load(&env, id)?;
        shares_of(&splitter, &recipient)?;
        Ok(get_i128(&env, &DataKey::Released(id, token, recipient)))
    }

    /// Return the total of `token` ever deposited into splitter `id`.
    pub fn total_received(env: Env, id: u64, token: Address) -> Result<i128, Error> {
        load(&env, id)?;
        Ok(get_i128(&env, &DataKey::Received(id, token)))
    }

    /// Return splitter `id`.
    pub fn get(env: Env, id: u64) -> Result<Splitter, Error> {
        load(&env, id)
    }

    /// Return the number of splitters created so far.
    pub fn splitter_count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::Counter).unwrap_or(0)
    }
}

#[cfg(test)]
mod test;
