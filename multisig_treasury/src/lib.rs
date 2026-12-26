#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env, Vec,
};

#[cfg(test)]
mod test;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    InvalidSigners = 2,
    InvalidThreshold = 3,
    DuplicateSigner = 4,
    Unauthorized = 5,
    InvalidAmount = 6,
    InvalidExpiry = 7,
    CounterOverflow = 8,
    NotFound = 9,
    AlreadyExecuted = 10,
    Expired = 11,
    DuplicateApproval = 12,
    ThresholdNotReached = 13,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Signers,
    Threshold,
    Counter,
    Proposal(u64),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ProposalKind {
    Transfer {
        token: Address,
        to: Address,
        amount: i128,
    },
    SignerChange {
        signers: Vec<Address>,
        threshold: u32,
    },
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proposal {
    pub id: u64,
    pub proposer: Address,
    pub kind: ProposalKind,
    pub expires: u64,
    pub approved: Vec<Address>,
    pub executed: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TreasuryInitialized {
    pub signers: Vec<Address>,
    pub threshold: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalCreated {
    #[topic]
    pub id: u64,
    #[topic]
    pub proposer: Address,
    pub kind: ProposalKind,
    pub expires: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalApproved {
    #[topic]
    pub id: u64,
    #[topic]
    pub signer: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalExecuted {
    #[topic]
    pub id: u64,
    pub kind: ProposalKind,
}

fn extend_persistent(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn validate_signers(signers: &Vec<Address>, threshold: u32) -> Result<(), Error> {
    if signers.is_empty() {
        return Err(Error::InvalidSigners);
    }
    if threshold == 0 || threshold > signers.len() {
        return Err(Error::InvalidThreshold);
    }
    for signer in signers.iter() {
        if signers.iter().filter(|other| *other == signer).count() > 1 {
            return Err(Error::DuplicateSigner);
        }
    }
    Ok(())
}

fn current_signers(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&DataKey::Signers)
        .unwrap_or(Vec::new(env))
}

fn current_threshold(env: &Env) -> u32 {
    env.storage()
        .instance()
        .get(&DataKey::Threshold)
        .unwrap_or(0)
}

fn require_signer(env: &Env, signer: &Address) -> Result<(), Error> {
    if current_signers(env)
        .iter()
        .any(|current| current == *signer)
    {
        Ok(())
    } else {
        Err(Error::Unauthorized)
    }
}

fn load(env: &Env, id: u64) -> Result<Proposal, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Proposal(id))
        .ok_or(Error::NotFound)
}

fn save(env: &Env, proposal: &Proposal) {
    let key = DataKey::Proposal(proposal.id);
    env.storage().persistent().set(&key, proposal);
    extend_persistent(env, &key);
    extend_instance(env);
}

fn next_id(env: &Env) -> Result<u64, Error> {
    let current = env.storage().instance().get(&DataKey::Counter).unwrap_or(0);
    let id = current.checked_add(1).ok_or(Error::CounterOverflow)?;
    env.storage().instance().set(&DataKey::Counter, &id);
    Ok(id)
}

fn create_proposal(
    env: &Env,
    proposer: Address,
    kind: ProposalKind,
    expires: u64,
) -> Result<u64, Error> {
    if expires <= env.ledger().timestamp() {
        return Err(Error::InvalidExpiry);
    }
    let id = next_id(env)?;
    let proposal = Proposal {
        id,
        proposer: proposer.clone(),
        kind: kind.clone(),
        expires,
        approved: Vec::new(env),
        executed: false,
    };
    save(env, &proposal);
    ProposalCreated {
        id,
        proposer,
        kind,
        expires,
    }
    .publish(env);
    Ok(id)
}

#[contract]
pub struct MultisigTreasury;

#[contractimpl]
impl MultisigTreasury {
    pub fn init(env: Env, signers: Vec<Address>, threshold: u32) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Signers) {
            return Err(Error::AlreadyInitialized);
        }
        validate_signers(&signers, threshold)?;
        env.storage().instance().set(&DataKey::Signers, &signers);
        env.storage()
            .instance()
            .set(&DataKey::Threshold, &threshold);
        extend_instance(&env);
        TreasuryInitialized { signers, threshold }.publish(&env);
        Ok(())
    }

    pub fn propose(
        env: Env,
        proposer: Address,
        token: Address,
        to: Address,
        amount: i128,
        expires: u64,
    ) -> Result<u64, Error> {
        proposer.require_auth();
        require_signer(&env, &proposer)?;
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        create_proposal(
            &env,
            proposer,
            ProposalKind::Transfer {
                token,
                to,
                amount,
            },
            expires,
        )
    }

    pub fn propose_change(
        env: Env,
        proposer: Address,
        signers: Vec<Address>,
        threshold: u32,
        expires: u64,
    ) -> Result<u64, Error> {
        proposer.require_auth();
        require_signer(&env, &proposer)?;
        validate_signers(&signers, threshold)?;
        create_proposal(
            &env,
            proposer,
            ProposalKind::SignerChange { signers, threshold },
            expires,
        )
    }

    pub fn approve(env: Env, id: u64, signer: Address) -> Result<(), Error> {
        signer.require_auth();
        require_signer(&env, &signer)?;
        let mut proposal = load(&env, id)?;
        if proposal.executed {
            return Err(Error::AlreadyExecuted);
        }
        if env.ledger().timestamp() >= proposal.expires {
            return Err(Error::Expired);
        }
        if proposal.approved.iter().any(|approved| approved == signer) {
            return Err(Error::DuplicateApproval);
        }
        proposal.approved.push_back(signer.clone());
        save(&env, &proposal);
        ProposalApproved { id, signer }.publish(&env);
        Ok(())
    }

    pub fn execute(env: Env, id: u64) -> Result<(), Error> {
        let mut proposal = load(&env, id)?;
        if proposal.executed {
            return Err(Error::AlreadyExecuted);
        }
        if env.ledger().timestamp() >= proposal.expires {
            return Err(Error::Expired);
        }
        if proposal.approved.len() < current_threshold(&env) {
            return Err(Error::ThresholdNotReached);
        }

        match proposal.kind.clone() {
            ProposalKind::Transfer {
                token,
                to,
                amount,
            } => {
                token::Client::new(&env, &token).transfer(
                    &env.current_contract_address(),
                    &to,
                    &amount,
                );
            }
            ProposalKind::SignerChange { signers, threshold } => {
                validate_signers(&signers, threshold)?;
                env.storage().instance().set(&DataKey::Signers, &signers);
                env.storage()
                    .instance()
                    .set(&DataKey::Threshold, &threshold);
                extend_instance(&env);
            }
        }

        proposal.executed = true;
        save(&env, &proposal);
        ProposalExecuted {
            id,
            kind: proposal.kind,
        }
        .publish(&env);
        Ok(())
    }

    pub fn get(env: Env, id: u64) -> Option<Proposal> {
        env.storage().persistent().get(&DataKey::Proposal(id))
    }

    pub fn get_signers(env: Env) -> Vec<Address> {
        current_signers(&env)
    }

    pub fn get_threshold(env: Env) -> u32 {
        current_threshold(&env)
    }
}
