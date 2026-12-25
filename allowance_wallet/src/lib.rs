#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
};
#[cfg(test)]
mod test;

const WINDOW: u64 = 86_400;
const TTL_THRESHOLD: u32 = 518_400;
const TTL_EXTEND_TO: u32 = 2_073_600;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    InvalidLimit = 1,
    NotFound = 2,
    Unauthorized = 3,
    Paused = 4,
    LimitExceeded = 5,
    InvalidAmount = 6,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Counter,
    Wallet(u64),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Wallet {
    pub owner: Address,
    pub spender: Address,
    pub token: Address,
    pub daily_limit: i128,
    pub spent: i128,
    pub window_start: u64,
    pub paused: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WalletCreated {
    #[topic]
    pub id: u64,
    #[topic]
    pub owner: Address,
    #[topic]
    pub spender: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Spent {
    #[topic]
    pub id: u64,
    pub amount: i128,
    pub remaining: i128,
}

fn save(env: &Env, id: u64, wallet: &Wallet) {
    let key = DataKey::Wallet(id);
    env.storage().persistent().set(&key, wallet);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[contract]
pub struct AllowanceWallet;

#[contractimpl]
impl AllowanceWallet {
    pub fn create(
        env: Env,
        owner: Address,
        spender: Address,
        token: Address,
        daily_limit: i128,
    ) -> Result<u64, Error> {
        owner.require_auth();
        if daily_limit <= 0 {
            return Err(Error::InvalidLimit);
        }
        let id = env
            .storage()
            .instance()
            .get(&DataKey::Counter)
            .unwrap_or(0u64)
            .checked_add(1)
            .ok_or(Error::InvalidLimit)?;
        env.storage().instance().set(&DataKey::Counter, &id);
        let wallet = Wallet {
            owner: owner.clone(),
            spender: spender.clone(),
            token: token.clone(),
            daily_limit,
            spent: 0,
            window_start: env.ledger().timestamp(),
            paused: false,
        };
        save(&env, id, &wallet);
        token::Client::new(&env, &token).transfer(
            &owner,
            &env.current_contract_address(),
            &daily_limit,
        );
        WalletCreated { id, owner, spender }.publish(&env);
        Ok(id)
    }

    pub fn spend(env: Env, id: u64, to: Address, amount: i128) -> Result<(), Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let mut wallet = env
            .storage()
            .persistent()
            .get(&DataKey::Wallet(id))
            .ok_or(Error::NotFound)?;
        wallet.spender.require_auth();
        if wallet.paused {
            return Err(Error::Paused);
        }
        let now = env.ledger().timestamp();
        if now.saturating_sub(wallet.window_start) >= WINDOW {
            wallet.spent = 0;
            wallet.window_start = now;
        }
        let remaining = wallet
            .daily_limit
            .checked_sub(wallet.spent)
            .ok_or(Error::LimitExceeded)?;
        if amount > remaining {
            return Err(Error::LimitExceeded);
        }
        wallet.spent = wallet
            .spent
            .checked_add(amount)
            .ok_or(Error::LimitExceeded)?;
        token::Client::new(&env, &wallet.token).transfer(
            &env.current_contract_address(),
            &to,
            &amount,
        );
        save(&env, id, &wallet);
        Spent {
            id,
            amount,
            remaining: wallet.daily_limit - wallet.spent,
        }
        .publish(&env);
        Ok(())
    }

    pub fn set_limit(env: Env, id: u64, daily_limit: i128) -> Result<(), Error> {
        let mut wallet = env
            .storage()
            .persistent()
            .get(&DataKey::Wallet(id))
            .ok_or(Error::NotFound)?;
        wallet.owner.require_auth();
        if daily_limit <= 0 {
            return Err(Error::InvalidLimit);
        }
        wallet.daily_limit = daily_limit;
        if wallet.spent > daily_limit {
            wallet.spent = daily_limit;
        }
        save(&env, id, &wallet);
        Ok(())
    }

    pub fn pause(env: Env, id: u64) -> Result<(), Error> {
        let mut wallet = env
            .storage()
            .persistent()
            .get(&DataKey::Wallet(id))
            .ok_or(Error::NotFound)?;
        wallet.owner.require_auth();
        wallet.paused = true;
        save(&env, id, &wallet);
        Ok(())
    }

    pub fn unpause(env: Env, id: u64) -> Result<(), Error> {
        let mut wallet = env
            .storage()
            .persistent()
            .get(&DataKey::Wallet(id))
            .ok_or(Error::NotFound)?;
        wallet.owner.require_auth();
        wallet.paused = false;
        save(&env, id, &wallet);
        Ok(())
    }

    pub fn owner_withdraw(env: Env, id: u64, to: Address, amount: i128) -> Result<(), Error> {
        let mut wallet = env
            .storage()
            .persistent()
            .get(&DataKey::Wallet(id))
            .ok_or(Error::NotFound)?;
        wallet.owner.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        token::Client::new(&env, &wallet.token).transfer(
            &env.current_contract_address(),
            &to,
            &amount,
        );
        save(&env, id, &wallet);
        Ok(())
    }
}
