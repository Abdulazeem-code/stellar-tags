#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
};

#[cfg(test)]
mod test;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;
const ANTI_SNIPE_SECONDS: u64 = 300;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidEnd = 1,
    InvalidIncrement = 2,
    CounterOverflow = 3,
    NotFound = 4,
    InvalidAmount = 5,
    AuctionEnded = 6,
    AlreadySettled = 7,
    TooLow = 8,
    ArithmeticOverflow = 9,
    TooEarly = 10,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Counter,
    Auction(u64),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Auction {
    pub id: u64,
    pub seller: Address,
    pub token: Address,
    pub reserve: i128,
    pub min_increment_bps: u32,
    pub end: u64,
    pub top_bidder: Option<Address>,
    pub top_bid: i128,
    pub settled: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AuctionCreated {
    #[topic]
    pub id: u64,
    #[topic]
    pub seller: Address,
    pub token: Address,
    pub reserve: i128,
    pub min_increment_bps: u32,
    pub end: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BidPlaced {
    #[topic]
    pub id: u64,
    #[topic]
    pub bidder: Address,
    pub amount: i128,
    pub end: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AuctionSettled {
    #[topic]
    pub id: u64,
    pub paid_seller: bool,
    pub amount: i128,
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

fn load(env: &Env, id: u64) -> Result<Auction, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Auction(id))
        .ok_or(Error::NotFound)
}

fn save(env: &Env, auction: &Auction) {
    let key = DataKey::Auction(auction.id);
    env.storage().persistent().set(&key, auction);
    extend_persistent(env, &key);
    extend_instance(env);
}

fn minimum_increment(top_bid: i128, bps: u32) -> Result<i128, Error> {
    let product = top_bid
        .checked_mul(i128::from(bps))
        .ok_or(Error::ArithmeticOverflow)?;
    let whole = product / 10_000;
    let remainder = product % 10_000;
    Ok(whole + if remainder > 0 { 1 } else { 0 })
}

#[contract]
pub struct EnglishAuction;

#[contractimpl]
impl EnglishAuction {
    pub fn create(
        env: Env,
        seller: Address,
        token: Address,
        reserve: i128,
        min_increment_bps: u32,
        end: u64,
    ) -> Result<u64, Error> {
        seller.require_auth();
        if end <= env.ledger().timestamp() {
            return Err(Error::InvalidEnd);
        }
        if min_increment_bps > 10_000 {
            return Err(Error::InvalidIncrement);
        }

        let current = env.storage().instance().get(&DataKey::Counter).unwrap_or(0);
        let id = current.checked_add(1).ok_or(Error::CounterOverflow)?;
        env.storage().instance().set(&DataKey::Counter, &id);

        let auction = Auction {
            id,
            seller: seller.clone(),
            token: token.clone(),
            reserve,
            min_increment_bps,
            end,
            top_bidder: None,
            top_bid: 0,
            settled: false,
        };
        save(&env, &auction);

        AuctionCreated {
            id,
            seller,
            token,
            reserve,
            min_increment_bps,
            end,
        }
        .publish(&env);

        Ok(id)
    }

    pub fn bid(env: Env, id: u64, bidder: Address, amount: i128) -> Result<(), Error> {
        bidder.require_auth();
        let mut auction = load(&env, id)?;
        if auction.settled {
            return Err(Error::AlreadySettled);
        }
        let now = env.ledger().timestamp();
        if now >= auction.end {
            return Err(Error::AuctionEnded);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        if let Some(previous) = auction.top_bidder.as_ref() {
            let increment = minimum_increment(auction.top_bid, auction.min_increment_bps)?;
            let required = auction
                .top_bid
                .checked_add(increment)
                .ok_or(Error::ArithmeticOverflow)?;
            if amount < required {
                return Err(Error::TooLow);
            }

            let token_client = token::Client::new(&env, &auction.token);
            token_client.transfer(
                &env.current_contract_address(),
                previous,
                &auction.top_bid,
            );
            token_client.transfer(&bidder, env.current_contract_address(), &amount);
        } else {
            token::Client::new(&env, &auction.token).transfer(
                &bidder,
                env.current_contract_address(),
                &amount,
            );
        }

        if auction.end - now <= ANTI_SNIPE_SECONDS {
            auction.end = auction
                .end
                .checked_add(ANTI_SNIPE_SECONDS)
                .ok_or(Error::ArithmeticOverflow)?;
        }
        auction.top_bidder = Some(bidder.clone());
        auction.top_bid = amount;
        save(&env, &auction);

        BidPlaced {
            id,
            bidder,
            amount,
            end: auction.end,
        }
        .publish(&env);

        Ok(())
    }

    pub fn settle(env: Env, id: u64) -> Result<(), Error> {
        let mut auction = load(&env, id)?;
        if auction.settled {
            return Err(Error::AlreadySettled);
        }
        if env.ledger().timestamp() < auction.end {
            return Err(Error::TooEarly);
        }

        let mut paid_seller = false;
        if let Some(top_bidder) = auction.top_bidder.as_ref() {
            let token_client = token::Client::new(&env, &auction.token);
            if auction.top_bid >= auction.reserve {
                token_client.transfer(
                    &env.current_contract_address(),
                    &auction.seller,
                    &auction.top_bid,
                );
                paid_seller = true;
            } else {
                token_client.transfer(
                    &env.current_contract_address(),
                    top_bidder,
                    &auction.top_bid,
                );
            }
        }

        auction.settled = true;
        save(&env, &auction);
        AuctionSettled {
            id,
            paid_seller,
            amount: auction.top_bid,
        }
        .publish(&env);
        Ok(())
    }

    pub fn get(env: Env, id: u64) -> Option<Auction> {
        env.storage().persistent().get(&DataKey::Auction(id))
    }
}
