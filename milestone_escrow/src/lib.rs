#![no_std]

//! Milestone escrow for freelance work.
//!
//! A client locks the full price of a job, split into milestones, for a
//! freelancer. The client releases each milestone to the freelancer when it
//! is delivered, in any order. Once `deadline` has passed, the client can
//! reclaim every milestone that has not been released yet.
//!
//! There is deliberately no dispute logic: the client alone decides when a
//! milestone is released, and the deadline alone decides when the rest can
//! be refunded.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env, Vec,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;

/// Upper bound on milestones per escrow, to keep the stored record and the
/// refund loop small.
pub const MAX_MILESTONES: u32 = 50;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// `milestones` is empty or longer than `MAX_MILESTONES`.
    InvalidMilestones = 1,
    /// A milestone amount is zero or negative.
    InvalidAmount = 2,
    /// The sum of the milestone amounts overflows `i128`.
    AmountOverflow = 3,
    /// `deadline` is not after the current ledger timestamp.
    InvalidDeadline = 4,
    /// No escrow exists for the given ID.
    EscrowNotFound = 5,
    /// The milestone index is out of range.
    InvalidIndex = 6,
    /// The milestone was already released to the freelancer.
    AlreadyReleased = 7,
    /// The milestone was already refunded to the client.
    AlreadyRefunded = 8,
    /// `refund_remaining` was called before `deadline`.
    DeadlineNotReached = 9,
    /// Every milestone is already released or refunded.
    NothingToRefund = 10,
    /// The escrow ID counter reached `u64::MAX`.
    CounterOverflow = 11,
}

/// The state of a single milestone.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum MilestoneState {
    /// Funds are held by the contract.
    Pending,
    /// Funds were paid to the freelancer.
    Released,
    /// Funds were returned to the client.
    Refunded,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Milestone {
    pub amount: i128,
    pub state: MilestoneState,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Escrow {
    pub id: u64,
    pub client: Address,
    pub freelancer: Address,
    pub token: Address,
    pub deadline: u64,
    /// Sum of all milestone amounts deposited at creation.
    pub total: i128,
    /// Sum of the milestones released to the freelancer so far.
    pub released: i128,
    /// Sum of the milestones refunded to the client so far.
    pub refunded: i128,
    pub milestones: Vec<Milestone>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
enum DataKey {
    Counter,
    Escrow(u64),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowCreated {
    #[topic]
    pub id: u64,
    #[topic]
    pub client: Address,
    #[topic]
    pub freelancer: Address,
    pub token: Address,
    pub total: i128,
    pub milestone_count: u32,
    pub deadline: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MilestoneReleased {
    #[topic]
    pub id: u64,
    #[topic]
    pub freelancer: Address,
    pub index: u32,
    pub amount: i128,
    pub total_released: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RemainingRefunded {
    #[topic]
    pub id: u64,
    #[topic]
    pub client: Address,
    pub amount: i128,
    pub milestones_refunded: u32,
}

fn load(env: &Env, id: u64) -> Result<Escrow, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Escrow(id))
        .ok_or(Error::EscrowNotFound)
}

fn save(env: &Env, escrow: &Escrow) {
    let key = DataKey::Escrow(escrow.id);
    env.storage().persistent().set(&key, escrow);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[contract]
pub struct MilestoneEscrow;

#[contractimpl]
impl MilestoneEscrow {
    /// Create an escrow and deposit the sum of `milestones` from `client`.
    ///
    /// Requires `client` authorization. Returns the new escrow ID.
    pub fn create(
        env: Env,
        client: Address,
        freelancer: Address,
        token: Address,
        milestones: Vec<i128>,
        deadline: u64,
    ) -> Result<u64, Error> {
        client.require_auth();

        let count = milestones.len();
        if count == 0 || count > MAX_MILESTONES {
            return Err(Error::InvalidMilestones);
        }
        if deadline <= env.ledger().timestamp() {
            return Err(Error::InvalidDeadline);
        }

        let mut total: i128 = 0;
        let mut stored = Vec::new(&env);
        for amount in milestones.iter() {
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }
            total = total.checked_add(amount).ok_or(Error::AmountOverflow)?;
            stored.push_back(Milestone {
                amount,
                state: MilestoneState::Pending,
            });
        }

        let last: u64 = env.storage().instance().get(&DataKey::Counter).unwrap_or(0);
        let id = last.checked_add(1).ok_or(Error::CounterOverflow)?;
        env.storage().instance().set(&DataKey::Counter, &id);

        let escrow = Escrow {
            id,
            client: client.clone(),
            freelancer: freelancer.clone(),
            token: token.clone(),
            deadline,
            total,
            released: 0,
            refunded: 0,
            milestones: stored,
        };
        save(&env, &escrow);

        token::Client::new(&env, &token).transfer(&client, env.current_contract_address(), &total);

        EscrowCreated {
            id,
            client,
            freelancer,
            token,
            total,
            milestone_count: count,
            deadline,
        }
        .publish(&env);

        Ok(id)
    }

    /// Release milestone `index` of escrow `id` to the freelancer.
    ///
    /// Requires the escrow client's authorization. Milestones can be released
    /// in any order, until they are refunded.
    pub fn release(env: Env, id: u64, index: u32) -> Result<(), Error> {
        let mut escrow = load(&env, id)?;
        escrow.client.require_auth();

        let mut milestone = escrow.milestones.get(index).ok_or(Error::InvalidIndex)?;
        match milestone.state {
            MilestoneState::Released => return Err(Error::AlreadyReleased),
            MilestoneState::Refunded => return Err(Error::AlreadyRefunded),
            MilestoneState::Pending => {}
        }

        milestone.state = MilestoneState::Released;
        let amount = milestone.amount;
        escrow.milestones.set(index, milestone);
        escrow.released += amount;
        save(&env, &escrow);

        token::Client::new(&env, &escrow.token).transfer(
            &env.current_contract_address(),
            &escrow.freelancer,
            &amount,
        );

        MilestoneReleased {
            id,
            freelancer: escrow.freelancer,
            index,
            amount,
            total_released: escrow.released,
        }
        .publish(&env);

        Ok(())
    }

    /// Return every unreleased milestone of escrow `id` to the client.
    ///
    /// Requires the escrow client's authorization and a ledger timestamp at
    /// or after `deadline`. Returns the amount refunded.
    pub fn refund_remaining(env: Env, id: u64) -> Result<i128, Error> {
        let mut escrow = load(&env, id)?;
        escrow.client.require_auth();

        if env.ledger().timestamp() < escrow.deadline {
            return Err(Error::DeadlineNotReached);
        }

        let mut amount: i128 = 0;
        let mut refunded_count: u32 = 0;
        for i in 0..escrow.milestones.len() {
            let mut milestone = escrow.milestones.get_unchecked(i);
            if milestone.state == MilestoneState::Pending {
                amount += milestone.amount;
                refunded_count += 1;
                milestone.state = MilestoneState::Refunded;
                escrow.milestones.set(i, milestone);
            }
        }
        if refunded_count == 0 {
            return Err(Error::NothingToRefund);
        }

        escrow.refunded += amount;
        save(&env, &escrow);

        token::Client::new(&env, &escrow.token).transfer(
            &env.current_contract_address(),
            &escrow.client,
            &amount,
        );

        RemainingRefunded {
            id,
            client: escrow.client,
            amount,
            milestones_refunded: refunded_count,
        }
        .publish(&env);

        Ok(amount)
    }

    /// Return escrow `id`, including the state of each milestone.
    pub fn get(env: Env, id: u64) -> Result<Escrow, Error> {
        load(&env, id)
    }

    /// Return the number of escrows created so far.
    pub fn escrow_count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::Counter).unwrap_or(0)
    }
}

#[cfg(test)]
mod test;
