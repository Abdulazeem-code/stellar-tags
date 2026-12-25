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
    InvalidDuration = 2,
    StreamNotFound = 3,
    Unauthorized = 4,
    NothingAvailable = 5,
    AlreadySettled = 6,
    AmountOverflow = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Counter,
    Stream(u64),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stream {
    pub sender: Address,
    pub recipient: Address,
    pub token: Address,
    pub rate_per_second: i128,
    pub start: u64,
    pub stop: u64,
    pub withdrawn: i128,
    pub cancelled: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StreamCreated {
    #[topic]
    pub id: u64,
    #[topic]
    pub recipient: Address,
    pub total: i128,
}
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StreamWithdrawn {
    #[topic]
    pub id: u64,
    pub amount: i128,
    pub withdrawn: i128,
}
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StreamCancelled {
    #[topic]
    pub id: u64,
    pub recipient_amount: i128,
    pub refunded: i128,
}

fn save(env: &Env, id: u64, stream: &Stream) {
    let key = DataKey::Stream(id);
    env.storage().persistent().set(&key, stream);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[contract]
pub struct StreamingPayments;

#[contractimpl]
impl StreamingPayments {
    pub fn create_stream(
        env: Env,
        sender: Address,
        recipient: Address,
        token: Address,
        rate_per_second: i128,
        start: u64,
        stop: u64,
    ) -> Result<u64, Error> {
        sender.require_auth();
        if rate_per_second <= 0 {
            return Err(Error::InvalidAmount);
        }
        if stop <= start {
            return Err(Error::InvalidDuration);
        }
        let duration = stop - start;
        let total = rate_per_second
            .checked_mul(duration as i128)
            .ok_or(Error::AmountOverflow)?;
        let id = env
            .storage()
            .instance()
            .get(&DataKey::Counter)
            .unwrap_or(0u64)
            .checked_add(1)
            .ok_or(Error::AmountOverflow)?;
        env.storage().instance().set(&DataKey::Counter, &id);
        let stream = Stream {
            sender: sender.clone(),
            recipient: recipient.clone(),
            token: token.clone(),
            rate_per_second,
            start,
            stop,
            withdrawn: 0,
            cancelled: false,
        };
        save(&env, id, &stream);
        token::Client::new(&env, &token).transfer(&sender, &env.current_contract_address(), &total);
        StreamCreated {
            id,
            recipient,
            total,
        }
        .publish(&env);
        Ok(id)
    }

    pub fn withdraw(env: Env, id: u64, amount: i128) -> Result<i128, Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let mut stream = env
            .storage()
            .persistent()
            .get(&DataKey::Stream(id))
            .ok_or(Error::StreamNotFound)?;
        stream.recipient.require_auth();
        if stream.cancelled {
            return Err(Error::AlreadySettled);
        }
        let now = env.ledger().timestamp();
        let streamed = stream_amount(&stream, now);
        let available = streamed.saturating_sub(stream.withdrawn);
        if amount > available {
            return Err(Error::NothingAvailable);
        }
        stream.withdrawn = stream
            .withdrawn
            .checked_add(amount)
            .ok_or(Error::AmountOverflow)?;
        token::Client::new(&env, &stream.token).transfer(
            &env.current_contract_address(),
            &stream.recipient,
            &amount,
        );
        save(&env, id, &stream);
        StreamWithdrawn {
            id,
            amount,
            withdrawn: stream.withdrawn,
        }
        .publish(&env);
        Ok(amount)
    }

    pub fn cancel(env: Env, id: u64, caller: Address) -> Result<(i128, i128), Error> {
        caller.require_auth();
        let mut stream = env
            .storage()
            .persistent()
            .get(&DataKey::Stream(id))
            .ok_or(Error::StreamNotFound)?;
        if caller != stream.sender && caller != stream.recipient {
            return Err(Error::Unauthorized);
        }
        if stream.cancelled {
            return Err(Error::AlreadySettled);
        }
        let now = env.ledger().timestamp();
        let streamed = stream_amount(&stream, now);
        let recipient_amount = streamed.saturating_sub(stream.withdrawn);
        let total = stream
            .rate_per_second
            .checked_mul((stream.stop - stream.start) as i128)
            .ok_or(Error::AmountOverflow)?;
        let refund = total.saturating_sub(streamed);
        stream.cancelled = true;
        if recipient_amount > 0 {
            token::Client::new(&env, &stream.token).transfer(
                &env.current_contract_address(),
                &stream.recipient,
                &recipient_amount,
            );
        }
        if refund > 0 {
            token::Client::new(&env, &stream.token).transfer(
                &env.current_contract_address(),
                &stream.sender,
                &refund,
            );
        }
        save(&env, id, &stream);
        StreamCancelled {
            id,
            recipient_amount,
            refunded: refund,
        }
        .publish(&env);
        Ok((recipient_amount, refund))
    }

    pub fn balance_of(env: Env, id: u64) -> Result<(i128, i128, i128, i128), Error> {
        let stream = env
            .storage()
            .persistent()
            .get(&DataKey::Stream(id))
            .ok_or(Error::StreamNotFound)?;
        let streamed = stream_amount(&stream, env.ledger().timestamp());
        let available = streamed.saturating_sub(stream.withdrawn);
        let total = stream
            .rate_per_second
            .checked_mul((stream.stop - stream.start) as i128)
            .ok_or(Error::AmountOverflow)?;
        let refundable = total.saturating_sub(streamed).saturating_sub(0);
        Ok((streamed, stream.withdrawn, available, refundable))
    }
}

fn stream_amount(stream: &Stream, now: u64) -> i128 {
    if now <= stream.start {
        return 0;
    }
    if now >= stream.stop {
        return stream
            .rate_per_second
            .saturating_mul((stream.stop - stream.start) as i128);
    }
    stream
        .rate_per_second
        .saturating_mul((now - stream.start) as i128)
}
