extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction, Events, Ledger, MockAuth, MockAuthInvoke},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, Event, IntoVal, Symbol,
};

const START: u64 = 1_000;
const EXPIRY: u64 = 2_000;

struct Setup<'a> {
    env: Env,
    contract: Address,
    deposits: RefundableDepositClient<'a>,
    token_addr: Address,
    token: TokenClient<'a>,
    payer: Address,
    holder: Address,
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = START);

    let contract = env.register(RefundableDeposit, ());
    let deposits = RefundableDepositClient::new(&env, &contract);

    let token_admin = Address::generate(&env);
    let token_addr = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();
    let token = TokenClient::new(&env, &token_addr);

    let payer = Address::generate(&env);
    let holder = Address::generate(&env);
    StellarAssetClient::new(&env, &token_addr).mint(&payer, &10_000);

    Setup {
        env,
        contract,
        deposits,
        token_addr,
        token,
        payer,
        holder,
    }
}

fn deposit_default(s: &Setup) -> u64 {
    s.deposits
        .deposit(&s.payer, &s.holder, &s.token_addr, &1_000, &EXPIRY)
}

fn set_time(s: &Setup, t: u64) {
    s.env.ledger().with_mut(|l| l.timestamp = t);
}

#[test]
fn deposit_locks_funds_stores_record_and_emits_event() {
    let s = setup();
    assert_eq!(s.deposits.deposit_count(), 0);

    let id = deposit_default(&s);
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [Deposited {
            id,
            payer: s.payer.clone(),
            holder: s.holder.clone(),
            token: s.token_addr.clone(),
            amount: 1_000,
            expiry: EXPIRY,
        }
        .to_xdr(&s.env, &s.contract)]
    );
    let auths = s.env.auths();
    assert_eq!(auths[0].0, s.payer);
    assert_eq!(
        auths[0].1.function,
        AuthorizedFunction::Contract((
            s.contract.clone(),
            Symbol::new(&s.env, "deposit"),
            (
                s.payer.clone(),
                s.holder.clone(),
                s.token_addr.clone(),
                1_000_i128,
                EXPIRY,
            )
                .into_val(&s.env),
        ))
    );

    assert_eq!(id, 1);
    assert_eq!(s.deposits.deposit_count(), 1);
    assert_eq!(s.token.balance(&s.payer), 9_000);
    assert_eq!(s.token.balance(&s.contract), 1_000);

    let d = s.deposits.get(&id);
    assert_eq!(d.payer, s.payer);
    assert_eq!(d.holder, s.holder);
    assert_eq!(d.token, s.token_addr);
    assert_eq!(d.amount, 1_000);
    assert_eq!(d.claimed, 0);
    assert_eq!(d.expiry, EXPIRY);
    assert!(!d.refunded);
    assert_eq!(s.deposits.remaining(&id), 1_000);

    assert_eq!(deposit_default(&s), 2);
}

#[test]
fn deposit_validation_errors() {
    let s = setup();
    let try_dep = |amount: i128, expiry: u64| {
        s.deposits
            .try_deposit(&s.payer, &s.holder, &s.token_addr, &amount, &expiry)
    };
    assert_eq!(try_dep(0, EXPIRY), Err(Ok(Error::InvalidAmount)));
    assert_eq!(try_dep(-1, EXPIRY), Err(Ok(Error::InvalidAmount)));
    assert_eq!(try_dep(100, START), Err(Ok(Error::InvalidExpiry)));
    assert_eq!(try_dep(100, START - 1), Err(Ok(Error::InvalidExpiry)));
    assert_eq!(s.deposits.deposit_count(), 0);
    assert_eq!(s.token.balance(&s.contract), 0);
}

#[test]
fn partial_claim_then_refund() {
    let s = setup();
    let id = deposit_default(&s);

    let remaining = s.deposits.claim(&id, &300);
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [Claimed {
            id,
            holder: s.holder.clone(),
            amount: 300,
            remaining: 700,
        }
        .to_xdr(&s.env, &s.contract)]
    );
    let auths = s.env.auths();
    assert_eq!(auths[0].0, s.holder);
    assert_eq!(remaining, 700);
    assert_eq!(s.token.balance(&s.holder), 300);

    // A second partial claim.
    assert_eq!(s.deposits.claim(&id, &200), 500);
    assert_eq!(s.token.balance(&s.holder), 500);
    assert_eq!(s.deposits.get(&id).claimed, 500);

    set_time(&s, EXPIRY);
    let refunded = s.deposits.refund(&id);
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [Refunded {
            id,
            payer: s.payer.clone(),
            amount: 500,
        }
        .to_xdr(&s.env, &s.contract)]
    );
    assert_eq!(refunded, 500);
    assert_eq!(s.token.balance(&s.payer), 9_500);
    assert_eq!(s.token.balance(&s.holder), 500);
    assert_eq!(s.token.balance(&s.contract), 0);
    assert!(s.deposits.get(&id).refunded);
    assert_eq!(s.deposits.remaining(&id), 0);
}

#[test]
fn full_claim_then_refund_returns_zero() {
    let s = setup();
    let id = deposit_default(&s);
    assert_eq!(s.deposits.claim(&id, &1_000), 0);
    assert_eq!(s.token.balance(&s.holder), 1_000);

    set_time(&s, EXPIRY);
    assert_eq!(s.deposits.refund(&id), 0);
    assert_eq!(s.token.balance(&s.payer), 9_000);
    assert_eq!(s.token.balance(&s.contract), 0);
    assert!(s.deposits.get(&id).refunded);
}

#[test]
fn unclaimed_deposit_is_refunded_in_full() {
    let s = setup();
    let id = deposit_default(&s);
    set_time(&s, EXPIRY + 1_000);
    assert_eq!(s.deposits.refund(&id), 1_000);
    assert_eq!(s.token.balance(&s.payer), 10_000);
    assert_eq!(s.token.balance(&s.contract), 0);
}

#[test]
fn claim_after_expiry_is_rejected() {
    let s = setup();
    let id = deposit_default(&s);

    set_time(&s, EXPIRY - 1);
    assert_eq!(s.deposits.claim(&id, &1), 999);

    set_time(&s, EXPIRY);
    assert_eq!(s.deposits.try_claim(&id, &1), Err(Ok(Error::Expired)));
    set_time(&s, EXPIRY + 50);
    assert_eq!(s.deposits.try_claim(&id, &1), Err(Ok(Error::Expired)));

    // Also after a refund.
    s.deposits.refund(&id);
    assert_eq!(s.deposits.try_claim(&id, &1), Err(Ok(Error::Expired)));
    assert_eq!(s.token.balance(&s.holder), 1);
}

#[test]
fn claim_amount_errors() {
    let s = setup();
    let id = deposit_default(&s);

    assert_eq!(s.deposits.try_claim(&id, &0), Err(Ok(Error::InvalidAmount)));
    assert_eq!(
        s.deposits.try_claim(&id, &-5),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        s.deposits.try_claim(&id, &1_001),
        Err(Ok(Error::InsufficientRemaining))
    );
    s.deposits.claim(&id, &600);
    assert_eq!(
        s.deposits.try_claim(&id, &401),
        Err(Ok(Error::InsufficientRemaining))
    );
    assert_eq!(s.deposits.claim(&id, &400), 0);
    assert_eq!(
        s.deposits.try_claim(&id, &1),
        Err(Ok(Error::InsufficientRemaining))
    );
}

#[test]
fn only_holder_can_claim() {
    let s = setup();
    let id = deposit_default(&s);
    let outsider = Address::generate(&s.env);

    for signer in [&outsider, &s.payer] {
        s.env.mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &s.contract,
                fn_name: "claim",
                args: (id, 100_i128).into_val(&s.env),
                sub_invokes: &[],
            },
        }]);
        assert!(s.deposits.try_claim(&id, &100).is_err());
    }
    assert_eq!(s.token.balance(&s.contract), 1_000);
}

#[test]
fn refund_before_expiry_is_rejected() {
    let s = setup();
    let id = deposit_default(&s);
    assert_eq!(s.deposits.try_refund(&id), Err(Ok(Error::NotExpired)));
    set_time(&s, EXPIRY - 1);
    assert_eq!(s.deposits.try_refund(&id), Err(Ok(Error::NotExpired)));
    assert_eq!(s.token.balance(&s.contract), 1_000);
}

#[test]
fn double_refund_is_rejected() {
    let s = setup();
    let id = deposit_default(&s);
    s.deposits.claim(&id, &250);
    set_time(&s, EXPIRY);

    assert_eq!(s.deposits.refund(&id), 750);
    assert_eq!(s.deposits.try_refund(&id), Err(Ok(Error::AlreadyRefunded)));
    assert_eq!(s.token.balance(&s.payer), 9_750);
    assert_eq!(s.token.balance(&s.contract), 0);
}

#[test]
fn anyone_can_refund_without_auth() {
    let s = setup();
    let id = deposit_default(&s);
    set_time(&s, EXPIRY);

    // No signatures at all.
    s.env.mock_auths(&[]);
    assert_eq!(s.deposits.refund(&id), 1_000);
    assert!(s.env.auths().is_empty());
    assert_eq!(s.token.balance(&s.payer), 10_000);
}

#[test]
fn unknown_deposit_errors() {
    let s = setup();
    assert_eq!(
        s.deposits.try_claim(&9, &1),
        Err(Ok(Error::DepositNotFound))
    );
    assert_eq!(s.deposits.try_refund(&9), Err(Ok(Error::DepositNotFound)));
    assert_eq!(s.deposits.try_get(&9), Err(Ok(Error::DepositNotFound)));
    assert_eq!(
        s.deposits.try_remaining(&9),
        Err(Ok(Error::DepositNotFound))
    );
}

#[test]
fn deposits_are_independent() {
    let s = setup();
    let a = deposit_default(&s);
    let b = s
        .deposits
        .deposit(&s.payer, &s.holder, &s.token_addr, &500, &(EXPIRY * 2));
    s.deposits.claim(&b, &500);
    assert_eq!(s.deposits.remaining(&a), 1_000);

    set_time(&s, EXPIRY);
    assert_eq!(s.deposits.refund(&a), 1_000);
    assert_eq!(s.deposits.try_refund(&b), Err(Ok(Error::NotExpired)));
    assert_eq!(s.token.balance(&s.contract), 0);
}

#[test]
fn writes_extend_storage_ttl() {
    use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};

    let s = setup();
    let id = deposit_default(&s);
    let check = |s: &Setup| {
        s.env.as_contract(&s.contract, || {
            assert_eq!(s.env.storage().instance().get_ttl(), TTL_EXTEND_TO);
            assert_eq!(
                s.env.storage().persistent().get_ttl(&DataKey::Deposit(id)),
                TTL_EXTEND_TO
            );
        });
    };
    check(&s);

    s.env.ledger().with_mut(|l| {
        l.sequence_number += TTL_EXTEND_TO - TTL_THRESHOLD + 1;
    });
    s.deposits.claim(&id, &1);
    check(&s);

    s.env.ledger().with_mut(|l| {
        l.sequence_number += TTL_EXTEND_TO - TTL_THRESHOLD + 1;
    });
    set_time(&s, EXPIRY);
    s.deposits.refund(&id);
    check(&s);
}
