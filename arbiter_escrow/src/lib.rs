#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
};
#[cfg(test)]
mod test;

const TTL_THRESHOLD: u32 = 518_400;
const TTL_EXTEND_TO: u32 = 2_073_600;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    InvalidTimeout = 2,
    NotFound = 3,
    Unauthorized = 4,
    AlreadyVoted = 5,
    AlreadySettled = 6,
    TimeoutNotReached = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Vote {
    None,
    Release,
    Refund,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Counter,
    Escrow(u64),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Escrow {
    pub buyer: Address,
    pub seller: Address,
    pub arbiter: Address,
    pub token: Address,
    pub amount: i128,
    pub timeout: u64,
    pub buyer_vote: Vote,
    pub seller_vote: Vote,
    pub arbiter_vote: Vote,
    pub settled: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowCreated {
    #[topic]
    pub id: u64,
    #[topic]
    pub buyer: Address,
    #[topic]
    pub seller: Address,
}
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VoteRecorded {
    #[topic]
    pub id: u64,
    pub voter: Address,
}
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowReleased {
    #[topic]
    pub id: u64,
    pub amount: i128,
}
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowRefunded {
    #[topic]
    pub id: u64,
    pub amount: i128,
}

fn save(env: &Env, id: u64, escrow: &Escrow) {
    let key = DataKey::Escrow(id);
    env.storage().persistent().set(&key, escrow);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn vote_count(votes: [&Vote; 3], wanted: &Vote) -> u32 {
    votes.iter().filter(|vote| **vote == wanted).count() as u32
}

#[contract]
pub struct ArbiterEscrow;

#[contractimpl]
impl ArbiterEscrow {
    pub fn create(
        env: Env,
        buyer: Address,
        seller: Address,
        arbiter: Address,
        token: Address,
        amount: i128,
        timeout: u64,
    ) -> Result<u64, Error> {
        buyer.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if timeout <= env.ledger().timestamp() {
            return Err(Error::InvalidTimeout);
        }
        let id = env
            .storage()
            .instance()
            .get(&DataKey::Counter)
            .unwrap_or(0u64)
            .checked_add(1)
            .ok_or(Error::InvalidTimeout)?;
        env.storage().instance().set(&DataKey::Counter, &id);
        let escrow = Escrow {
            buyer: buyer.clone(),
            seller,
            arbiter,
            token: token.clone(),
            amount,
            timeout,
            buyer_vote: Vote::None,
            seller_vote: Vote::None,
            arbiter_vote: Vote::None,
            settled: false,
        };
        save(&env, id, &escrow);
        token::Client::new(&env, &token).transfer(&buyer, &env.current_contract_address(), &amount);
        EscrowCreated {
            id,
            buyer,
            seller: escrow.seller.clone(),
        }
        .publish(&env);
        Ok(id)
    }

    pub fn approve_release(env: Env, id: u64, who: Address) -> Result<bool, Error> {
        Self::vote(env, id, who, Vote::Release)
    }

    pub fn approve_refund(env: Env, id: u64, who: Address) -> Result<bool, Error> {
        Self::vote(env, id, who, Vote::Refund)
    }

    fn vote(env: Env, id: u64, who: Address, wanted: Vote) -> Result<bool, Error> {
        who.require_auth();
        let mut escrow = env
            .storage()
            .persistent()
            .get(&DataKey::Escrow(id))
            .ok_or(Error::NotFound)?;
        if escrow.settled {
            return Err(Error::AlreadySettled);
        }
        if who != escrow.buyer && who != escrow.seller && who != escrow.arbiter {
            return Err(Error::Unauthorized);
        }
        if who == escrow.buyer {
            if escrow.buyer_vote != Vote::None {
                return Err(Error::AlreadyVoted);
            }
            escrow.buyer_vote = wanted.clone();
        } else if who == escrow.seller {
            if escrow.seller_vote != Vote::None {
                return Err(Error::AlreadyVoted);
            }
            escrow.seller_vote = wanted.clone();
        } else {
            if escrow.arbiter_vote != Vote::None {
                return Err(Error::AlreadyVoted);
            }
            escrow.arbiter_vote = wanted.clone();
        }
        save(&env, id, &escrow);
        VoteRecorded { id, voter: who }.publish(&env);
        let votes = [
            &escrow.buyer_vote,
            &escrow.seller_vote,
            &escrow.arbiter_vote,
        ];
        if vote_count(votes, &wanted) >= 2 {
            escrow.settled = true;
            if wanted == Vote::Release {
                token::Client::new(&env, &escrow.token).transfer(
                    &env.current_contract_address(),
                    &escrow.seller,
                    &escrow.amount,
                );
                save(&env, id, &escrow);
                EscrowReleased {
                    id,
                    amount: escrow.amount,
                }
                .publish(&env);
            } else {
                token::Client::new(&env, &escrow.token).transfer(
                    &env.current_contract_address(),
                    &escrow.buyer,
                    &escrow.amount,
                );
                save(&env, id, &escrow);
                EscrowRefunded {
                    id,
                    amount: escrow.amount,
                }
                .publish(&env);
            }
            Ok(true)
        } else {
            Ok(false)
        }
    }

    pub fn reclaim(env: Env, id: u64) -> Result<(), Error> {
        let mut escrow = env
            .storage()
            .persistent()
            .get(&DataKey::Escrow(id))
            .ok_or(Error::NotFound)?;
        escrow.buyer.require_auth();
        if escrow.settled {
            return Err(Error::AlreadySettled);
        }
        if env.ledger().timestamp() < escrow.timeout {
            return Err(Error::TimeoutNotReached);
        }
        escrow.settled = true;
        token::Client::new(&env, &escrow.token).transfer(
            &env.current_contract_address(),
            &escrow.buyer,
            &escrow.amount,
        );
        save(&env, id, &escrow);
        EscrowRefunded {
            id,
            amount: escrow.amount,
        }
        .publish(&env);
        Ok(())
    }
}
