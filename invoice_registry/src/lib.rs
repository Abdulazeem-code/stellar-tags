#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env, String,
    Vec,
};

#[cfg(test)]
mod test;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;
const MAX_PAGE_SIZE: u32 = 50;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    InvalidLimit = 2,
    CounterOverflow = 3,
    NotFound = 4,
    WrongPayer = 5,
    AlreadyPaid = 6,
    AlreadyVoided = 7,
    Unauthorized = 8,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum InvoiceStatus {
    Unpaid = 0,
    Paid = 1,
    Voided = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Counter,
    Invoice(u64),
    IssuerIndex(Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Invoice {
    pub id: u64,
    pub issuer: Address,
    pub payer: Option<Address>,
    pub token: Address,
    pub amount: i128,
    pub due: u64,
    pub reference: String,
    pub status: InvoiceStatus,
    pub paid_at: Option<u64>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceCreated {
    #[topic]
    pub id: u64,
    #[topic]
    pub issuer: Address,
    pub payer: Option<Address>,
    pub token: Address,
    pub amount: i128,
    pub due: u64,
    pub reference: String,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoicePaid {
    #[topic]
    pub id: u64,
    #[topic]
    pub payer: Address,
    pub paid_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceVoided {
    #[topic]
    pub id: u64,
    #[topic]
    pub issuer: Address,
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

fn load(env: &Env, id: u64) -> Result<Invoice, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Invoice(id))
        .ok_or(Error::NotFound)
}

fn save(env: &Env, invoice: &Invoice) {
    let key = DataKey::Invoice(invoice.id);
    env.storage().persistent().set(&key, invoice);
    extend_persistent(env, &key);
    extend_instance(env);
}

#[contract]
pub struct InvoiceRegistry;

#[contractimpl]
impl InvoiceRegistry {
    pub fn create_invoice(
        env: Env,
        issuer: Address,
        payer: Option<Address>,
        token: Address,
        amount: i128,
        due: u64,
        reference: String,
    ) -> Result<u64, Error> {
        issuer.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let current = env.storage().instance().get(&DataKey::Counter).unwrap_or(0);
        let id = current.checked_add(1).ok_or(Error::CounterOverflow)?;
        env.storage().instance().set(&DataKey::Counter, &id);

        let invoice = Invoice {
            id,
            issuer: issuer.clone(),
            payer: payer.clone(),
            token: token.clone(),
            amount,
            due,
            reference: reference.clone(),
            status: InvoiceStatus::Unpaid,
            paid_at: None,
        };
        save(&env, &invoice);

        let index_key = DataKey::IssuerIndex(issuer.clone());
        let mut index: Vec<u64> = env
            .storage()
            .persistent()
            .get(&index_key)
            .unwrap_or(Vec::new(&env));
        index.push_back(id);
        env.storage().persistent().set(&index_key, &index);
        extend_persistent(&env, &index_key);

        InvoiceCreated {
            id,
            issuer,
            payer,
            token,
            amount,
            due,
            reference,
        }
        .publish(&env);

        Ok(id)
    }

    pub fn pay(env: Env, id: u64, from: Address) -> Result<(), Error> {
        from.require_auth();
        let mut invoice = load(&env, id)?;

        match invoice.status {
            InvoiceStatus::Paid => return Err(Error::AlreadyPaid),
            InvoiceStatus::Voided => return Err(Error::AlreadyVoided),
            InvoiceStatus::Unpaid => {}
        }
        if invoice.payer.as_ref().is_some_and(|payer| payer != &from) {
            return Err(Error::WrongPayer);
        }

        token::Client::new(&env, &invoice.token).transfer(
            &from,
            &invoice.issuer,
            &invoice.amount,
        );

        let paid_at = env.ledger().timestamp();
        invoice.status = InvoiceStatus::Paid;
        invoice.paid_at = Some(paid_at);
        save(&env, &invoice);

        InvoicePaid {
            id,
            payer: from,
            paid_at,
        }
        .publish(&env);

        Ok(())
    }

    pub fn void(env: Env, id: u64, issuer: Address) -> Result<(), Error> {
        issuer.require_auth();
        let mut invoice = load(&env, id)?;
        if issuer != invoice.issuer {
            return Err(Error::Unauthorized);
        }
        match invoice.status {
            InvoiceStatus::Paid => return Err(Error::AlreadyPaid),
            InvoiceStatus::Voided => return Err(Error::AlreadyVoided),
            InvoiceStatus::Unpaid => {}
        }

        invoice.status = InvoiceStatus::Voided;
        save(&env, &invoice);
        InvoiceVoided { id, issuer }.publish(&env);
        Ok(())
    }

    pub fn get(env: Env, id: u64) -> Option<Invoice> {
        env.storage().persistent().get(&DataKey::Invoice(id))
    }

    pub fn list_by_issuer(
        env: Env,
        issuer: Address,
        cursor: u32,
        limit: u32,
    ) -> Result<Vec<Invoice>, Error> {
        if limit == 0 || limit > MAX_PAGE_SIZE {
            return Err(Error::InvalidLimit);
        }
        let index: Vec<u64> = env
            .storage()
            .persistent()
            .get(&DataKey::IssuerIndex(issuer))
            .unwrap_or(Vec::new(&env));
        let mut result = Vec::new(&env);
        for (position, id) in index.iter().enumerate() {
            if position < cursor as usize {
                continue;
            }
            if result.len() >= limit {
                break;
            }
            if let Some(invoice) = env
                .storage()
                .persistent()
                .get(&DataKey::Invoice(id))
            {
                result.push_back(invoice);
            }
        }
        Ok(result)
    }
}
