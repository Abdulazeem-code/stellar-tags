#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, token, Address, Env, Vec,
};

#[cfg(test)]
mod test;

pub const MAX_PAYMENTS: u32 = 50;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    EmptyPayments = 1,
    TooManyPayments = 2,
    InvalidAmount = 3,
    AmountOverflow = 4,
    InsufficientBalance = 5,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentAttempt {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    #[topic]
    pub token: Address,
    pub amount: i128,
    pub success: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PayoutSummary {
    #[topic]
    pub from: Address,
    #[topic]
    pub token: Address,
    pub count: u32,
    pub succeeded: u32,
}

#[contract]
pub struct BatchPayout;

#[contractimpl]
impl BatchPayout {
    pub fn pay_all(
        env: Env,
        from: Address,
        token: Address,
        payments: Vec<(Address, i128)>,
    ) -> Result<Vec<bool>, Error> {
        from.require_auth();

        let count = payments.len();
        if count == 0 {
            return Err(Error::EmptyPayments);
        }
        if count > MAX_PAYMENTS {
            return Err(Error::TooManyPayments);
        }

        let mut total = 0_i128;
        for (_, amount) in payments.iter() {
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }
            total = total.checked_add(amount).ok_or(Error::AmountOverflow)?;
        }

        let token_client = token::Client::new(&env, &token);
        if token_client.balance(&from) < total {
            return Err(Error::InsufficientBalance);
        }

        let mut results = Vec::new(&env);
        let mut succeeded = 0_u32;
        for (to, amount) in payments.iter() {
            let success = matches!(
                token_client.try_transfer(&from, &to, &amount),
                Ok(Ok(()))
            );
            if success {
                succeeded += 1;
            }
            results.push_back(success);
            PaymentAttempt {
                from: from.clone(),
                to,
                token: token.clone(),
                amount,
                success,
            }
            .publish(&env);
        }

        PayoutSummary {
            from,
            token,
            count,
            succeeded,
        }
        .publish(&env);

        Ok(results)
    }
}
