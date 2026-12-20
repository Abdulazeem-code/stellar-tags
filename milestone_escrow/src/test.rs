extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction, Events, Ledger, MockAuth, MockAuthInvoke},
    token::{Client as TokenClient, StellarAssetClient},
    vec, Address, Env, Event, IntoVal, Symbol,
};

const START: u64 = 1_000;
const DEADLINE: u64 = 5_000;

struct Setup<'a> {
    env: Env,
    contract: Address,
    escrow: MilestoneEscrowClient<'a>,
    token_addr: Address,
    token: TokenClient<'a>,
    client: Address,
    freelancer: Address,
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = START);

    let contract = env.register(MilestoneEscrow, ());
    let escrow = MilestoneEscrowClient::new(&env, &contract);

    let token_admin = Address::generate(&env);
    let token_addr = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();
    let token = TokenClient::new(&env, &token_addr);

    let client = Address::generate(&env);
    let freelancer = Address::generate(&env);
    StellarAssetClient::new(&env, &token_addr).mint(&client, &10_000);

    Setup {
        env,
        contract,
        escrow,
        token_addr,
        token,
        client,
        freelancer,
    }
}

/// Create the standard three-milestone escrow (100 + 200 + 300 = 600).
fn create_default(s: &Setup) -> u64 {
    s.escrow.create(
        &s.client,
        &s.freelancer,
        &s.token_addr,
        &vec![&s.env, 100_i128, 200, 300],
        &DEADLINE,
    )
}

fn state(s: &Setup, id: u64, index: u32) -> MilestoneState {
    s.escrow.get(&id).milestones.get(index).unwrap().state
}

#[test]
fn create_deposits_total_stores_milestones_and_emits_event() {
    let s = setup();
    assert_eq!(s.escrow.escrow_count(), 0);

    let id = create_default(&s);

    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [EscrowCreated {
            id,
            client: s.client.clone(),
            freelancer: s.freelancer.clone(),
            token: s.token_addr.clone(),
            total: 600,
            milestone_count: 3,
            deadline: DEADLINE,
        }
        .to_xdr(&s.env, &s.contract)]
    );
    assert_eq!(id, 1);
    assert_eq!(s.escrow.escrow_count(), 1);
    assert_eq!(s.token.balance(&s.client), 9_400);
    assert_eq!(s.token.balance(&s.contract), 600);

    let e = s.escrow.get(&id);
    assert_eq!(e.client, s.client);
    assert_eq!(e.freelancer, s.freelancer);
    assert_eq!(e.token, s.token_addr);
    assert_eq!(e.deadline, DEADLINE);
    assert_eq!(e.total, 600);
    assert_eq!(e.released, 0);
    assert_eq!(e.refunded, 0);
    assert_eq!(e.milestones.len(), 3);
    for (i, amount) in [100_i128, 200, 300].into_iter().enumerate() {
        let m = e.milestones.get(u32::try_from(i).unwrap()).unwrap();
        assert_eq!(m.amount, amount);
        assert_eq!(m.state, MilestoneState::Pending);
    }

    // IDs increase.
    assert_eq!(create_default(&s), 2);
}

#[test]
fn create_requires_client_auth() {
    let s = setup();
    let milestones = vec![&s.env, 100_i128];
    s.escrow.create(
        &s.client,
        &s.freelancer,
        &s.token_addr,
        &milestones,
        &DEADLINE,
    );
    let auths = s.env.auths();
    assert_eq!(auths[0].0, s.client);
    assert_eq!(
        auths[0].1.function,
        AuthorizedFunction::Contract((
            s.contract.clone(),
            Symbol::new(&s.env, "create"),
            (
                s.client.clone(),
                s.freelancer.clone(),
                s.token_addr.clone(),
                milestones,
                DEADLINE,
            )
                .into_val(&s.env),
        ))
    );
}

#[test]
fn create_validation_errors() {
    let s = setup();
    let e = &s.env;
    let try_create = |m: Vec<i128>, deadline: u64| {
        s.escrow
            .try_create(&s.client, &s.freelancer, &s.token_addr, &m, &deadline)
    };

    assert_eq!(
        try_create(Vec::new(e), DEADLINE),
        Err(Ok(Error::InvalidMilestones))
    );
    let mut too_many = Vec::new(e);
    for _ in 0..=MAX_MILESTONES {
        too_many.push_back(1_i128);
    }
    assert_eq!(
        try_create(too_many, DEADLINE),
        Err(Ok(Error::InvalidMilestones))
    );
    assert_eq!(
        try_create(vec![e, 100_i128, 0], DEADLINE),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        try_create(vec![e, -1_i128], DEADLINE),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        try_create(vec![e, i128::MAX, 1], DEADLINE),
        Err(Ok(Error::AmountOverflow))
    );
    assert_eq!(
        try_create(vec![e, 100_i128], START),
        Err(Ok(Error::InvalidDeadline))
    );
    assert_eq!(
        try_create(vec![e, 100_i128], START - 1),
        Err(Ok(Error::InvalidDeadline))
    );

    // Exactly MAX_MILESTONES is accepted.
    let mut max = Vec::new(e);
    for _ in 0..MAX_MILESTONES {
        max.push_back(1_i128);
    }
    assert_eq!(try_create(max, DEADLINE), Ok(Ok(1)));
    // Nothing else was stored by the failed calls.
    assert_eq!(s.escrow.escrow_count(), 1);
}

#[test]
fn release_in_order_pays_freelancer_and_ends_with_zero_balance() {
    let s = setup();
    let id = create_default(&s);

    s.escrow.release(&id, &0);
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [MilestoneReleased {
            id,
            freelancer: s.freelancer.clone(),
            index: 0,
            amount: 100,
            total_released: 100,
        }
        .to_xdr(&s.env, &s.contract)]
    );
    assert_eq!(s.token.balance(&s.freelancer), 100);
    assert_eq!(state(&s, id, 0), MilestoneState::Released);
    assert_eq!(state(&s, id, 1), MilestoneState::Pending);

    s.escrow.release(&id, &1);
    s.escrow.release(&id, &2);

    assert_eq!(s.token.balance(&s.freelancer), 600);
    assert_eq!(s.token.balance(&s.contract), 0);
    assert_eq!(s.token.balance(&s.client), 9_400);
    let e = s.escrow.get(&id);
    assert_eq!(e.released, 600);
    assert_eq!(e.refunded, 0);

    // Nothing left to refund once everything is released.
    s.env.ledger().with_mut(|l| l.timestamp = DEADLINE);
    assert_eq!(
        s.escrow.try_refund_remaining(&id),
        Err(Ok(Error::NothingToRefund))
    );
}

#[test]
fn release_out_of_order() {
    let s = setup();
    let id = create_default(&s);

    s.escrow.release(&id, &2);
    assert_eq!(s.token.balance(&s.freelancer), 300);
    assert_eq!(state(&s, id, 0), MilestoneState::Pending);
    assert_eq!(state(&s, id, 1), MilestoneState::Pending);
    assert_eq!(state(&s, id, 2), MilestoneState::Released);

    s.escrow.release(&id, &0);
    assert_eq!(s.token.balance(&s.freelancer), 400);
    assert_eq!(state(&s, id, 1), MilestoneState::Pending);

    s.escrow.release(&id, &1);
    assert_eq!(s.token.balance(&s.freelancer), 600);
    assert_eq!(s.token.balance(&s.contract), 0);
}

#[test]
fn double_release_is_rejected() {
    let s = setup();
    let id = create_default(&s);

    s.escrow.release(&id, &1);
    assert_eq!(
        s.escrow.try_release(&id, &1),
        Err(Ok(Error::AlreadyReleased))
    );
    assert_eq!(s.token.balance(&s.freelancer), 200);
    assert_eq!(s.escrow.get(&id).released, 200);
}

#[test]
fn release_errors_for_unknown_escrow_and_bad_index() {
    let s = setup();
    assert_eq!(s.escrow.try_release(&7, &0), Err(Ok(Error::EscrowNotFound)));

    let id = create_default(&s);
    assert_eq!(s.escrow.try_release(&id, &3), Err(Ok(Error::InvalidIndex)));
    assert_eq!(
        s.escrow.try_release(&id, &u32::MAX),
        Err(Ok(Error::InvalidIndex))
    );
}

#[test]
fn release_requires_client_auth() {
    let s = setup();
    let id = create_default(&s);

    s.escrow.release(&id, &0);
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, s.client);
    assert_eq!(
        auths[0].1.function,
        AuthorizedFunction::Contract((
            s.contract.clone(),
            Symbol::new(&s.env, "release"),
            (id, 0_u32).into_val(&s.env),
        ))
    );
}

#[test]
fn non_client_cannot_release_or_refund() {
    let s = setup();
    let id = create_default(&s);
    let outsider = Address::generate(&s.env);

    // Only the outsider (and the freelancer) sign; the client does not.
    for signer in [&outsider, &s.freelancer] {
        s.env.mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &s.contract,
                fn_name: "release",
                args: (id, 0_u32).into_val(&s.env),
                sub_invokes: &[],
            },
        }]);
        assert!(s.escrow.try_release(&id, &0).is_err());
    }

    s.env.ledger().with_mut(|l| l.timestamp = DEADLINE);
    s.env.mock_auths(&[MockAuth {
        address: &outsider,
        invoke: &MockAuthInvoke {
            contract: &s.contract,
            fn_name: "refund_remaining",
            args: (id,).into_val(&s.env),
            sub_invokes: &[],
        },
    }]);
    assert!(s.escrow.try_refund_remaining(&id).is_err());

    // Nothing moved.
    assert_eq!(s.token.balance(&s.contract), 600);
    assert_eq!(state(&s, id, 0), MilestoneState::Pending);
}

#[test]
fn refund_before_deadline_is_rejected() {
    let s = setup();
    let id = create_default(&s);

    assert_eq!(
        s.escrow.try_refund_remaining(&id),
        Err(Ok(Error::DeadlineNotReached))
    );
    s.env.ledger().with_mut(|l| l.timestamp = DEADLINE - 1);
    assert_eq!(
        s.escrow.try_refund_remaining(&id),
        Err(Ok(Error::DeadlineNotReached))
    );
    assert_eq!(s.token.balance(&s.contract), 600);
}

#[test]
fn refund_after_deadline_returns_only_unreleased_milestones() {
    let s = setup();
    let id = create_default(&s);
    s.escrow.release(&id, &1);

    s.env.ledger().with_mut(|l| l.timestamp = DEADLINE);
    let refunded = s.escrow.refund_remaining(&id);
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [RemainingRefunded {
            id,
            client: s.client.clone(),
            amount: 400,
            milestones_refunded: 2,
        }
        .to_xdr(&s.env, &s.contract)]
    );
    let auths = s.env.auths();
    assert_eq!(auths[0].0, s.client);

    assert_eq!(refunded, 400);
    assert_eq!(s.token.balance(&s.client), 9_800);
    assert_eq!(s.token.balance(&s.freelancer), 200);
    assert_eq!(s.token.balance(&s.contract), 0);

    let e = s.escrow.get(&id);
    assert_eq!(e.released, 200);
    assert_eq!(e.refunded, 400);
    assert_eq!(state(&s, id, 0), MilestoneState::Refunded);
    assert_eq!(state(&s, id, 1), MilestoneState::Released);
    assert_eq!(state(&s, id, 2), MilestoneState::Refunded);

    // A refunded milestone can no longer be released, and a second refund
    // finds nothing.
    assert_eq!(
        s.escrow.try_release(&id, &0),
        Err(Ok(Error::AlreadyRefunded))
    );
    assert_eq!(
        s.escrow.try_refund_remaining(&id),
        Err(Ok(Error::NothingToRefund))
    );
}

#[test]
fn release_still_allowed_after_deadline_until_refunded() {
    let s = setup();
    let id = create_default(&s);

    s.env.ledger().with_mut(|l| l.timestamp = DEADLINE + 100);
    s.escrow.release(&id, &0);
    assert_eq!(s.escrow.refund_remaining(&id), 500);
    assert_eq!(s.token.balance(&s.freelancer), 100);
    assert_eq!(s.token.balance(&s.contract), 0);
}

#[test]
fn refund_unknown_escrow() {
    let s = setup();
    assert_eq!(
        s.escrow.try_refund_remaining(&1),
        Err(Ok(Error::EscrowNotFound))
    );
}

#[test]
fn get_unknown_escrow() {
    let s = setup();
    assert_eq!(s.escrow.try_get(&1), Err(Ok(Error::EscrowNotFound)));
}

#[test]
fn escrows_are_independent() {
    let s = setup();
    let a = create_default(&s);
    let b = s.escrow.create(
        &s.client,
        &s.freelancer,
        &s.token_addr,
        &vec![&s.env, 50_i128],
        &(DEADLINE * 2),
    );
    s.escrow.release(&b, &0);
    assert_eq!(state(&s, a, 0), MilestoneState::Pending);
    assert_eq!(s.token.balance(&s.contract), 600);

    s.env.ledger().with_mut(|l| l.timestamp = DEADLINE);
    assert_eq!(s.escrow.refund_remaining(&a), 600);
    assert_eq!(s.token.balance(&s.contract), 0);
}

#[test]
fn writes_extend_storage_ttl() {
    use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};

    let s = setup();
    let id = create_default(&s);

    let check = |s: &Setup| {
        s.env.as_contract(&s.contract, || {
            assert_eq!(s.env.storage().instance().get_ttl(), TTL_EXTEND_TO);
            assert_eq!(
                s.env.storage().persistent().get_ttl(&DataKey::Escrow(id)),
                TTL_EXTEND_TO
            );
        });
    };
    check(&s);

    // Let the TTL fall below the threshold, then write again.
    s.env.ledger().with_mut(|l| {
        l.sequence_number += TTL_EXTEND_TO - TTL_THRESHOLD + 1;
    });
    s.escrow.release(&id, &0);
    check(&s);
}
