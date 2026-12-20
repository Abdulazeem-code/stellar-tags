extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction, Events, Ledger, MockAuth, MockAuthInvoke},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, Event, IntoVal, Symbol,
};

const START: u64 = 1_000;
const END: u64 = 10_000;

struct Setup<'a> {
    env: Env,
    contract: Address,
    pools: DonationMatchingClient<'a>,
    token_addr: Address,
    token: TokenClient<'a>,
    sponsor: Address,
    beneficiary: Address,
    donor: Address,
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = START);

    let contract = env.register(DonationMatching, ());
    let pools = DonationMatchingClient::new(&env, &contract);

    let token_admin = Address::generate(&env);
    let token_addr = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();
    let token = TokenClient::new(&env, &token_addr);
    let sac = StellarAssetClient::new(&env, &token_addr);

    let sponsor = Address::generate(&env);
    let beneficiary = Address::generate(&env);
    let donor = Address::generate(&env);
    sac.mint(&sponsor, &100_000);
    sac.mint(&donor, &100_000);

    Setup {
        env,
        contract,
        pools,
        token_addr,
        token,
        sponsor,
        beneficiary,
        donor,
    }
}

fn create(s: &Setup, ratio_bps: u32, cap: i128) -> u64 {
    s.pools.create(
        &s.sponsor,
        &s.beneficiary,
        &s.token_addr,
        &ratio_bps,
        &cap,
        &END,
    )
}

fn set_time(s: &Setup, t: u64) {
    s.env.ledger().with_mut(|l| l.timestamp = t);
}

#[test]
fn create_deposits_cap_stores_pool_and_emits_event() {
    let s = setup();
    assert_eq!(s.pools.pool_count(), 0);

    let id = create(&s, 10_000, 1_000);
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [PoolCreated {
            id,
            sponsor: s.sponsor.clone(),
            beneficiary: s.beneficiary.clone(),
            token: s.token_addr.clone(),
            match_ratio_bps: 10_000,
            cap: 1_000,
            end: END,
        }
        .to_xdr(&s.env, &s.contract)]
    );
    let auths = s.env.auths();
    assert_eq!(auths[0].0, s.sponsor);
    assert_eq!(
        auths[0].1.function,
        AuthorizedFunction::Contract((
            s.contract.clone(),
            Symbol::new(&s.env, "create"),
            (
                s.sponsor.clone(),
                s.beneficiary.clone(),
                s.token_addr.clone(),
                10_000_u32,
                1_000_i128,
                END,
            )
                .into_val(&s.env),
        ))
    );

    assert_eq!(id, 1);
    assert_eq!(s.pools.pool_count(), 1);
    assert_eq!(s.token.balance(&s.sponsor), 99_000);
    assert_eq!(s.token.balance(&s.contract), 1_000);

    let p = s.pools.get(&id);
    assert_eq!(p.sponsor, s.sponsor);
    assert_eq!(p.beneficiary, s.beneficiary);
    assert_eq!(p.token, s.token_addr);
    assert_eq!(p.match_ratio_bps, 10_000);
    assert_eq!(p.cap, 1_000);
    assert_eq!(p.remaining, 1_000);
    assert_eq!(p.end, END);
    assert_eq!(p.total_donated, 0);
    assert_eq!(p.total_matched, 0);
    assert_eq!(p.withdrawn, 0);

    assert_eq!(create(&s, 5_000, 10), 2);
}

#[test]
fn create_validation_errors() {
    let s = setup();
    let try_create = |ratio: u32, cap: i128, end: u64| {
        s.pools.try_create(
            &s.sponsor,
            &s.beneficiary,
            &s.token_addr,
            &ratio,
            &cap,
            &end,
        )
    };
    assert_eq!(try_create(0, 1_000, END), Err(Ok(Error::InvalidRatio)));
    assert_eq!(
        try_create(MAX_MATCH_RATIO_BPS + 1, 1_000, END),
        Err(Ok(Error::InvalidRatio))
    );
    assert_eq!(try_create(10_000, 0, END), Err(Ok(Error::InvalidCap)));
    assert_eq!(try_create(10_000, -1, END), Err(Ok(Error::InvalidCap)));
    assert_eq!(try_create(10_000, 1_000, START), Err(Ok(Error::InvalidEnd)));
    assert_eq!(
        try_create(10_000, 1_000, START - 1),
        Err(Ok(Error::InvalidEnd))
    );
    assert_eq!(s.pools.pool_count(), 0);

    // The maximum ratio is accepted.
    assert_eq!(try_create(MAX_MATCH_RATIO_BPS, 1_000, END), Ok(Ok(1)));
}

#[test]
fn matching_ratio_maths() {
    // 1:1
    assert_eq!(compute_match(100, 10_000, i128::MAX), 100);
    // 50%
    assert_eq!(compute_match(100, 5_000, i128::MAX), 50);
    // 2.5x
    assert_eq!(compute_match(100, 25_000, i128::MAX), 250);
    // Rounds down: 33.33% of 10 = 3.333 -> 3
    assert_eq!(compute_match(10, 3_333, i128::MAX), 3);
    // 1 bps of 9_999 = 0.9999 -> 0
    assert_eq!(compute_match(9_999, 1, i128::MAX), 0);
    assert_eq!(compute_match(10_000, 1, i128::MAX), 1);
    // Mixed quotient and remainder: 12_345 at 1.5x = 18_517.5 -> 18_517
    assert_eq!(compute_match(12_345, 15_000, i128::MAX), 18_517);
    // Capped by what is left.
    assert_eq!(compute_match(100, 10_000, 40), 40);
    // Nothing left, or nothing donated.
    assert_eq!(compute_match(100, 10_000, 0), 0);
    assert_eq!(compute_match(0, 10_000, 100), 0);
    // Huge amounts do not overflow: exact when representable...
    assert_eq!(compute_match(i128::MAX, 10_000, i128::MAX), i128::MAX);
    assert_eq!(compute_match(i128::MAX, 5_000, i128::MAX), i128::MAX / 2);
    // ...and saturate to the cap when the true match exceeds i128.
    assert_eq!(compute_match(i128::MAX, MAX_MATCH_RATIO_BPS, 777), 777);
}

#[test]
fn donate_pays_donation_plus_match_to_beneficiary() {
    let s = setup();
    let id = create(&s, 15_000, 10_000); // 1.5x

    let matched = s.pools.donate(&id, &s.donor, &1_000);
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [Donated {
            id,
            from: s.donor.clone(),
            amount: 1_000,
            matched: 1_500,
            remaining: 8_500,
        }
        .to_xdr(&s.env, &s.contract)]
    );
    let auths = s.env.auths();
    assert_eq!(auths[0].0, s.donor);

    assert_eq!(matched, 1_500);
    assert_eq!(s.token.balance(&s.beneficiary), 2_500);
    assert_eq!(s.token.balance(&s.donor), 99_000);
    assert_eq!(s.token.balance(&s.contract), 8_500);

    assert_eq!(s.pools.donate(&id, &s.donor, &333), 499);
    let p = s.pools.get(&id);
    assert_eq!(p.total_donated, 1_333);
    assert_eq!(p.total_matched, 1_999);
    assert_eq!(p.remaining, 8_001);
    assert_eq!(s.token.balance(&s.beneficiary), 1_333 + 1_999);
}

#[test]
fn cap_exhaustion_mid_donation_gives_partial_match() {
    let s = setup();
    let id = create(&s, 10_000, 1_000); // 1:1, 1_000 budget

    assert_eq!(s.pools.donate(&id, &s.donor, &700), 700);
    assert_eq!(s.pools.quote_match(&id, &700), 300);

    // Only 300 of the 700 match is left.
    let matched = s.pools.donate(&id, &s.donor, &700);
    assert_eq!(matched, 300);
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [Donated {
            id,
            from: s.donor.clone(),
            amount: 700,
            matched: 300,
            remaining: 0,
        }
        .to_xdr(&s.env, &s.contract)]
    );
    assert_eq!(s.token.balance(&s.contract), 0);
    assert_eq!(s.token.balance(&s.beneficiary), 1_400 + 1_000);

    // An exhausted pool still forwards donations, unmatched.
    assert_eq!(s.pools.quote_match(&id, &500), 0);
    assert_eq!(s.pools.donate(&id, &s.donor, &500), 0);
    assert_eq!(s.token.balance(&s.beneficiary), 1_900 + 1_000);
    let p = s.pools.get(&id);
    assert_eq!(p.total_donated, 1_900);
    assert_eq!(p.total_matched, 1_000);
    assert_eq!(p.remaining, 0);
}

#[test]
fn donations_after_end_are_rejected() {
    let s = setup();
    let id = create(&s, 10_000, 1_000);

    set_time(&s, END - 1);
    assert_eq!(s.pools.donate(&id, &s.donor, &10), 10);

    set_time(&s, END);
    assert_eq!(
        s.pools.try_donate(&id, &s.donor, &10),
        Err(Ok(Error::PoolEnded))
    );
    assert_eq!(s.pools.quote_match(&id, &10), 0);
    set_time(&s, END + 1_000);
    assert_eq!(
        s.pools.try_donate(&id, &s.donor, &10),
        Err(Ok(Error::PoolEnded))
    );
    assert_eq!(s.token.balance(&s.beneficiary), 20);
}

#[test]
fn donate_amount_and_pool_errors() {
    let s = setup();
    assert_eq!(
        s.pools.try_donate(&1, &s.donor, &10),
        Err(Ok(Error::PoolNotFound))
    );
    let id = create(&s, 10_000, 1_000);
    assert_eq!(
        s.pools.try_donate(&id, &s.donor, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        s.pools.try_donate(&id, &s.donor, &-1),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(s.pools.get(&id).remaining, 1_000);
}

#[test]
fn donate_requires_donor_auth() {
    let s = setup();
    let id = create(&s, 10_000, 1_000);
    let outsider = Address::generate(&s.env);

    // The outsider tries to donate the donor's tokens.
    s.env.mock_auths(&[MockAuth {
        address: &outsider,
        invoke: &MockAuthInvoke {
            contract: &s.contract,
            fn_name: "donate",
            args: (id, s.donor.clone(), 100_i128).into_val(&s.env),
            sub_invokes: &[],
        },
    }]);
    assert!(s.pools.try_donate(&id, &s.donor, &100).is_err());
    assert_eq!(s.token.balance(&s.donor), 100_000);
    assert_eq!(s.token.balance(&s.contract), 1_000);
}

#[test]
fn leftover_withdrawal_after_end() {
    let s = setup();
    let id = create(&s, 5_000, 1_000); // 50%
    s.pools.donate(&id, &s.donor, &600); // 300 matched

    assert_eq!(
        s.pools.try_withdraw_unused(&id),
        Err(Ok(Error::PoolNotEnded))
    );
    set_time(&s, END - 1);
    assert_eq!(
        s.pools.try_withdraw_unused(&id),
        Err(Ok(Error::PoolNotEnded))
    );

    set_time(&s, END);
    let amount = s.pools.withdraw_unused(&id);
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [UnusedWithdrawn {
            id,
            sponsor: s.sponsor.clone(),
            amount: 700,
        }
        .to_xdr(&s.env, &s.contract)]
    );
    let auths = s.env.auths();
    assert_eq!(auths[0].0, s.sponsor);

    assert_eq!(amount, 700);
    assert_eq!(s.token.balance(&s.sponsor), 99_700);
    assert_eq!(s.token.balance(&s.contract), 0);
    let p = s.pools.get(&id);
    assert_eq!(p.remaining, 0);
    assert_eq!(p.withdrawn, 700);

    // Second withdrawal finds nothing.
    assert_eq!(
        s.pools.try_withdraw_unused(&id),
        Err(Ok(Error::NothingToWithdraw))
    );
}

#[test]
fn withdraw_from_exhausted_pool_finds_nothing() {
    let s = setup();
    let id = create(&s, 10_000, 100);
    s.pools.donate(&id, &s.donor, &100);
    set_time(&s, END);
    assert_eq!(
        s.pools.try_withdraw_unused(&id),
        Err(Ok(Error::NothingToWithdraw))
    );
}

#[test]
fn only_sponsor_can_withdraw() {
    let s = setup();
    let id = create(&s, 10_000, 1_000);
    set_time(&s, END);

    for signer in [&s.beneficiary, &s.donor] {
        s.env.mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &s.contract,
                fn_name: "withdraw_unused",
                args: (id,).into_val(&s.env),
                sub_invokes: &[],
            },
        }]);
        assert!(s.pools.try_withdraw_unused(&id).is_err());
    }
    assert_eq!(s.token.balance(&s.contract), 1_000);
}

#[test]
fn unknown_pool_errors() {
    let s = setup();
    assert_eq!(
        s.pools.try_withdraw_unused(&3),
        Err(Ok(Error::PoolNotFound))
    );
    assert_eq!(s.pools.try_get(&3), Err(Ok(Error::PoolNotFound)));
    assert_eq!(
        s.pools.try_quote_match(&3, &1),
        Err(Ok(Error::PoolNotFound))
    );
}

#[test]
fn pools_are_independent() {
    let s = setup();
    let a = create(&s, 10_000, 1_000);
    let b = create(&s, 20_000, 500);

    assert_eq!(s.pools.donate(&b, &s.donor, &300), 500);
    assert_eq!(s.pools.get(&a).remaining, 1_000);
    assert_eq!(s.pools.donate(&a, &s.donor, &300), 300);

    set_time(&s, END);
    assert_eq!(s.pools.withdraw_unused(&a), 700);
    assert_eq!(s.token.balance(&s.contract), 0);
}

#[test]
fn writes_extend_storage_ttl() {
    use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};

    let s = setup();
    let id = create(&s, 10_000, 1_000);
    let check = |s: &Setup| {
        s.env.as_contract(&s.contract, || {
            assert_eq!(s.env.storage().instance().get_ttl(), TTL_EXTEND_TO);
            assert_eq!(
                s.env.storage().persistent().get_ttl(&DataKey::Pool(id)),
                TTL_EXTEND_TO
            );
        });
    };
    check(&s);

    s.env.ledger().with_mut(|l| {
        l.sequence_number += TTL_EXTEND_TO - TTL_THRESHOLD + 1;
    });
    s.pools.donate(&id, &s.donor, &10);
    check(&s);

    s.env.ledger().with_mut(|l| {
        l.sequence_number += TTL_EXTEND_TO - TTL_THRESHOLD + 1;
    });
    set_time(&s, END);
    s.pools.withdraw_unused(&id);
    check(&s);
}
