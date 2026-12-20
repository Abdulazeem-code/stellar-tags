extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction, Events, Ledger, MockAuth, MockAuthInvoke},
    token::{Client as TokenClient, StellarAssetClient},
    vec, Address, Env, Event, IntoVal, Symbol,
};

struct Setup<'a> {
    env: Env,
    contract: Address,
    splitter: PaymentSplitterClient<'a>,
    token_addr: Address,
    token: TokenClient<'a>,
    sac: StellarAssetClient<'a>,
    admin: Address,
    payer: Address,
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();

    let contract = env.register(PaymentSplitter, ());
    let splitter = PaymentSplitterClient::new(&env, &contract);

    let token_admin = Address::generate(&env);
    let token_addr = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();
    let token = TokenClient::new(&env, &token_addr);
    let sac = StellarAssetClient::new(&env, &token_addr);

    let admin = Address::generate(&env);
    let payer = Address::generate(&env);
    sac.mint(&payer, &1_000_000);

    Setup {
        env,
        contract,
        splitter,
        token_addr,
        token,
        sac,
        admin,
        payer,
    }
}

/// Three recipients with shares 1, 2 and 4 (total 7, so most amounts leave
/// a remainder).
fn three_way(s: &Setup) -> (u64, [Address; 3]) {
    let a = Address::generate(&s.env);
    let b = Address::generate(&s.env);
    let c = Address::generate(&s.env);
    let id = s.splitter.create(
        &s.admin,
        &vec![
            &s.env,
            (a.clone(), 1_u32),
            (b.clone(), 2_u32),
            (c.clone(), 4_u32),
        ],
    );
    (id, [a, b, c])
}

#[test]
fn create_stores_fixed_shares_and_emits_event() {
    let s = setup();
    assert_eq!(s.splitter.splitter_count(), 0);

    let a = Address::generate(&s.env);
    let b = Address::generate(&s.env);
    let input = vec![&s.env, (a.clone(), 3_u32), (b.clone(), 7_u32)];
    let id = s.splitter.create(&s.admin, &input);

    let expected = vec![
        &s.env,
        Recipient {
            address: a.clone(),
            shares: 3,
        },
        Recipient {
            address: b.clone(),
            shares: 7,
        },
    ];
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [SplitterCreated {
            id,
            admin: s.admin.clone(),
            recipients: expected.clone(),
            total_shares: 10,
        }
        .to_xdr(&s.env, &s.contract)]
    );
    let auths = s.env.auths();
    assert_eq!(auths[0].0, s.admin);
    assert_eq!(
        auths[0].1.function,
        AuthorizedFunction::Contract((
            s.contract.clone(),
            Symbol::new(&s.env, "create"),
            (s.admin.clone(), input).into_val(&s.env),
        ))
    );

    assert_eq!(id, 1);
    assert_eq!(s.splitter.splitter_count(), 1);
    let sp = s.splitter.get(&id);
    assert_eq!(sp.admin, s.admin);
    assert_eq!(sp.recipients, expected);
    assert_eq!(sp.total_shares, 10);

    assert_eq!(three_way(&s).0, 2);
}

#[test]
fn create_validation_errors() {
    let s = setup();
    let e = &s.env;
    let a = Address::generate(e);
    let b = Address::generate(e);

    assert_eq!(
        s.splitter.try_create(&s.admin, &Vec::new(e)),
        Err(Ok(Error::InvalidRecipients))
    );
    let mut too_many = Vec::new(e);
    for _ in 0..=MAX_RECIPIENTS {
        too_many.push_back((Address::generate(e), 1_u32));
    }
    assert_eq!(
        s.splitter.try_create(&s.admin, &too_many),
        Err(Ok(Error::InvalidRecipients))
    );
    assert_eq!(
        s.splitter
            .try_create(&s.admin, &vec![e, (a.clone(), 1_u32), (b.clone(), 0_u32)]),
        Err(Ok(Error::InvalidShares))
    );
    assert_eq!(
        s.splitter
            .try_create(&s.admin, &vec![e, (a.clone(), 1_u32), (a.clone(), 2_u32)]),
        Err(Ok(Error::DuplicateRecipient))
    );
    assert_eq!(
        s.splitter.try_create(
            &s.admin,
            &vec![e, (a.clone(), u32::MAX), (b.clone(), 1_u32)]
        ),
        Err(Ok(Error::SharesOverflow))
    );
    assert_eq!(s.splitter.splitter_count(), 0);

    // Exactly MAX_RECIPIENTS is fine, and so is u32::MAX total shares.
    let mut max = Vec::new(e);
    for _ in 0..MAX_RECIPIENTS {
        max.push_back((Address::generate(e), 1_u32));
    }
    assert_eq!(s.splitter.try_create(&s.admin, &max), Ok(Ok(1)));
    assert_eq!(
        s.splitter
            .try_create(&s.admin, &vec![e, (a, u32::MAX - 1), (b, 1_u32)]),
        Ok(Ok(2))
    );
}

#[test]
fn deposit_and_release_basic_flow() {
    let s = setup();
    let (id, [a, b, c]) = three_way(&s);

    let total = s.splitter.deposit(&id, &s.payer, &s.token_addr, &700);
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [PaymentDeposited {
            id,
            from: s.payer.clone(),
            token: s.token_addr.clone(),
            amount: 700,
            total_received: 700,
        }
        .to_xdr(&s.env, &s.contract)]
    );
    let auths = s.env.auths();
    assert_eq!(auths[0].0, s.payer);
    assert_eq!(total, 700);
    assert_eq!(s.token.balance(&s.contract), 700);
    assert_eq!(s.splitter.total_received(&id, &s.token_addr), 700);

    assert_eq!(s.splitter.pending(&id, &a, &s.token_addr), 100);
    assert_eq!(s.splitter.pending(&id, &b, &s.token_addr), 200);
    assert_eq!(s.splitter.pending(&id, &c, &s.token_addr), 400);

    let paid = s.splitter.release(&id, &c, &s.token_addr);
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [PaymentReleased {
            id,
            recipient: c.clone(),
            token: s.token_addr.clone(),
            amount: 400,
            total_released: 400,
        }
        .to_xdr(&s.env, &s.contract)]
    );
    let auths = s.env.auths();
    assert_eq!(auths[0].0, c);
    assert_eq!(paid, 400);
    assert_eq!(s.token.balance(&c), 400);
    assert_eq!(s.splitter.pending(&id, &c, &s.token_addr), 0);
    assert_eq!(s.splitter.released(&id, &c, &s.token_addr), 400);

    // Nothing more for c until the next deposit.
    assert_eq!(
        s.splitter.try_release(&id, &c, &s.token_addr),
        Err(Ok(Error::NothingToRelease))
    );

    s.splitter.deposit(&id, &s.payer, &s.token_addr, &70);
    assert_eq!(s.splitter.release(&id, &c, &s.token_addr), 40);
    assert_eq!(s.splitter.release(&id, &a, &s.token_addr), 110);
    assert_eq!(s.splitter.release(&id, &b, &s.token_addr), 220);
    assert_eq!(s.token.balance(&s.contract), 0);
}

/// Invariants after any sequence of deposits and releases:
/// - nobody has received more than their exact (real-valued) share,
/// - released + held by the contract == everything deposited,
/// - fewer than `recipients` stroops are left unassigned.
fn assert_invariants(s: &Setup, id: u64, who: &[Address], shares: &[u32], deposited: i128) {
    let total_shares: i128 = shares.iter().map(|x| i128::from(*x)).sum();
    let mut released_sum = 0;
    let mut assigned = 0;
    for (r, sh) in who.iter().zip(shares) {
        let released = s.splitter.released(&id, r, &s.token_addr);
        let pending = s.splitter.pending(&id, r, &s.token_addr);
        assert_eq!(s.token.balance(r), released);
        // released * T <= deposited * share  <=>  released <= exact share
        assert!(released * total_shares <= deposited * i128::from(*sh));
        assert!((released + pending) * total_shares <= deposited * i128::from(*sh));
        released_sum += released;
        assigned += released + pending;
    }
    assert_eq!(
        released_sum + s.token.balance(&s.contract),
        deposited,
        "a stroop was lost or created"
    );
    let unassigned = deposited - assigned;
    assert!(unassigned >= 0);
    assert!(unassigned < i128::try_from(who.len()).unwrap());
}

#[test]
fn many_small_deposits_with_uneven_shares_lose_and_overpay_nothing() {
    let s = setup();
    let e = &s.env;
    let shares = [3_u32, 5, 11];
    let who: std::vec::Vec<Address> = (0..3).map(|_| Address::generate(e)).collect();
    let mut input = Vec::new(e);
    for (r, sh) in who.iter().zip(shares) {
        input.push_back((r.clone(), sh));
    }
    let id = s.splitter.create(&s.admin, &input);

    // 300 tiny deposits of 1..=7 stroops, with releases sprinkled in between.
    let mut deposited: i128 = 0;
    for i in 0..300_u32 {
        let amount = i128::from(i % 7 + 1);
        s.splitter.deposit(&id, &s.payer, &s.token_addr, &amount);
        deposited += amount;

        let r = &who[(i % 3) as usize];
        if i % 4 == 0 && s.splitter.pending(&id, r, &s.token_addr) > 0 {
            s.splitter.release(&id, r, &s.token_addr);
        }
        assert_invariants(&s, id, &who, &shares, deposited);
    }

    // Top up to a multiple of the total shares (19): then every remainder
    // has been carried forward and each recipient gets exactly their share.
    let top_up = (19 - deposited % 19) % 19;
    if top_up > 0 {
        s.splitter.deposit(&id, &s.payer, &s.token_addr, &top_up);
        deposited += top_up;
    }
    for r in &who {
        if s.splitter.pending(&id, r, &s.token_addr) > 0 {
            s.splitter.release(&id, r, &s.token_addr);
        }
    }
    assert_invariants(&s, id, &who, &shares, deposited);
    for (r, sh) in who.iter().zip(shares) {
        assert_eq!(s.token.balance(r), deposited / 19 * i128::from(sh));
    }
    assert_eq!(s.token.balance(&s.contract), 0);
}

#[test]
fn remainder_is_kept_for_the_next_release() {
    let s = setup();
    let (id, [a, b, c]) = three_way(&s);

    // 1 stroop: a is owed 1/7, b 2/7, c 4/7 -> nobody can take it yet.
    s.splitter.deposit(&id, &s.payer, &s.token_addr, &1);
    for r in [&a, &b, &c] {
        assert_eq!(s.splitter.pending(&id, r, &s.token_addr), 0);
        assert_eq!(
            s.splitter.try_release(&id, r, &s.token_addr),
            Err(Ok(Error::NothingToRelease))
        );
    }
    // 2 stroops: c's 8/7 floor is 1.
    s.splitter.deposit(&id, &s.payer, &s.token_addr, &1);
    assert_eq!(s.splitter.release(&id, &c, &s.token_addr), 1);
    // Up to 7: everyone's part is whole again, nothing was dropped.
    s.splitter.deposit(&id, &s.payer, &s.token_addr, &5);
    assert_eq!(s.splitter.release(&id, &a, &s.token_addr), 1);
    assert_eq!(s.splitter.release(&id, &b, &s.token_addr), 2);
    assert_eq!(s.splitter.release(&id, &c, &s.token_addr), 3);
    assert_eq!(s.token.balance(&s.contract), 0);
}

#[test]
fn tokens_are_accounted_separately() {
    let s = setup();
    let (id, [a, _b, c]) = three_way(&s);

    let other_addr = s
        .env
        .register_stellar_asset_contract_v2(Address::generate(&s.env))
        .address();
    let other = TokenClient::new(&s.env, &other_addr);
    StellarAssetClient::new(&s.env, &other_addr).mint(&s.payer, &1_000);

    s.splitter.deposit(&id, &s.payer, &s.token_addr, &70);
    s.splitter.deposit(&id, &s.payer, &other_addr, &700);

    assert_eq!(s.splitter.pending(&id, &a, &s.token_addr), 10);
    assert_eq!(s.splitter.pending(&id, &a, &other_addr), 100);
    assert_eq!(s.splitter.release(&id, &c, &other_addr), 400);
    assert_eq!(other.balance(&c), 400);
    assert_eq!(s.token.balance(&c), 0);
    assert_eq!(s.splitter.pending(&id, &c, &s.token_addr), 40);
    assert_eq!(s.splitter.total_received(&id, &other_addr), 700);
    assert_eq!(s.splitter.total_received(&id, &s.token_addr), 70);
}

#[test]
fn outsiders_cannot_release() {
    let s = setup();
    let (id, [a, _b, _c]) = three_way(&s);
    s.splitter.deposit(&id, &s.payer, &s.token_addr, &700);
    let outsider = Address::generate(&s.env);

    // An address that is not a recipient has no share.
    assert_eq!(
        s.splitter.try_release(&id, &outsider, &s.token_addr),
        Err(Ok(Error::NotRecipient))
    );
    assert_eq!(
        s.splitter.try_pending(&id, &outsider, &s.token_addr),
        Err(Ok(Error::NotRecipient))
    );
    assert_eq!(
        s.splitter.try_released(&id, &outsider, &s.token_addr),
        Err(Ok(Error::NotRecipient))
    );

    // Nobody else (not even the admin) can release on a recipient's behalf.
    for signer in [&outsider, &s.admin] {
        s.env.mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &s.contract,
                fn_name: "release",
                args: (id, a.clone(), s.token_addr.clone()).into_val(&s.env),
                sub_invokes: &[],
            },
        }]);
        assert!(s.splitter.try_release(&id, &a, &s.token_addr).is_err());
    }
    assert_eq!(s.token.balance(&s.contract), 700);
    assert_eq!(s.token.balance(&a), 0);
}

#[test]
fn deposit_requires_payer_auth() {
    let s = setup();
    let (id, _) = three_way(&s);
    let outsider = Address::generate(&s.env);
    s.env.mock_auths(&[MockAuth {
        address: &outsider,
        invoke: &MockAuthInvoke {
            contract: &s.contract,
            fn_name: "deposit",
            args: (id, s.payer.clone(), s.token_addr.clone(), 100_i128).into_val(&s.env),
            sub_invokes: &[],
        },
    }]);
    assert!(s
        .splitter
        .try_deposit(&id, &s.payer, &s.token_addr, &100)
        .is_err());
    assert_eq!(s.token.balance(&s.payer), 1_000_000);
}

#[test]
fn deposit_errors() {
    let s = setup();
    assert_eq!(
        s.splitter.try_deposit(&1, &s.payer, &s.token_addr, &10),
        Err(Ok(Error::SplitterNotFound))
    );
    let (id, _) = three_way(&s);
    assert_eq!(
        s.splitter.try_deposit(&id, &s.payer, &s.token_addr, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        s.splitter.try_deposit(&id, &s.payer, &s.token_addr, &-3),
        Err(Ok(Error::InvalidAmount))
    );

    // Running total overflow.
    let whale = Address::generate(&s.env);
    s.sac.mint(&whale, &i128::MAX);
    s.splitter.deposit(&id, &whale, &s.token_addr, &i128::MAX);
    assert_eq!(
        s.splitter.try_deposit(&id, &s.payer, &s.token_addr, &1),
        Err(Ok(Error::AmountOverflow))
    );
}

#[test]
fn huge_totals_do_not_overflow_share_maths() {
    assert_eq!(share_of(i128::MAX, 1, 1), i128::MAX);
    assert_eq!(share_of(i128::MAX, 1, 2), i128::MAX / 2);
    // Extreme shares on the largest total: the two parts never exceed the
    // total and leave less than one stroop per recipient unassigned.
    let big = share_of(i128::MAX, u32::MAX - 1, u32::MAX);
    let small = share_of(i128::MAX, 1, u32::MAX);
    assert_eq!(small, i128::MAX / i128::from(u32::MAX));
    let unassigned = i128::MAX - big - small;
    assert!((0..2).contains(&unassigned));
    assert_eq!(share_of(0, 3, 7), 0);
    assert_eq!(share_of(6, 3, 7), 2);
}

#[test]
fn unknown_splitter_errors() {
    let s = setup();
    let r = Address::generate(&s.env);
    assert_eq!(
        s.splitter.try_release(&5, &r, &s.token_addr),
        Err(Ok(Error::SplitterNotFound))
    );
    assert_eq!(
        s.splitter.try_pending(&5, &r, &s.token_addr),
        Err(Ok(Error::SplitterNotFound))
    );
    assert_eq!(
        s.splitter.try_released(&5, &r, &s.token_addr),
        Err(Ok(Error::SplitterNotFound))
    );
    assert_eq!(
        s.splitter.try_total_received(&5, &s.token_addr),
        Err(Ok(Error::SplitterNotFound))
    );
    assert_eq!(s.splitter.try_get(&5), Err(Ok(Error::SplitterNotFound)));
}

#[test]
fn writes_extend_storage_ttl() {
    use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};

    let s = setup();
    let (id, [a, _b, _c]) = three_way(&s);
    let ttl = |key: &DataKey| {
        s.env
            .as_contract(&s.contract, || s.env.storage().persistent().get_ttl(key))
    };
    let instance_ttl = || {
        s.env
            .as_contract(&s.contract, || s.env.storage().instance().get_ttl())
    };
    let bump = || {
        s.env.ledger().with_mut(|l| {
            l.sequence_number += TTL_EXTEND_TO - TTL_THRESHOLD + 1;
        });
    };
    let splitter_key = DataKey::Splitter(id);
    let received_key = DataKey::Received(id, s.token_addr.clone());
    let released_key = DataKey::Released(id, s.token_addr.clone(), a.clone());

    assert_eq!(ttl(&splitter_key), TTL_EXTEND_TO);
    assert_eq!(instance_ttl(), TTL_EXTEND_TO);

    bump();
    s.splitter.deposit(&id, &s.payer, &s.token_addr, &700);
    assert_eq!(ttl(&splitter_key), TTL_EXTEND_TO);
    assert_eq!(ttl(&received_key), TTL_EXTEND_TO);
    assert_eq!(instance_ttl(), TTL_EXTEND_TO);

    bump();
    s.splitter.release(&id, &a, &s.token_addr);
    assert_eq!(ttl(&splitter_key), TTL_EXTEND_TO);
    assert_eq!(ttl(&received_key), TTL_EXTEND_TO);
    assert_eq!(ttl(&released_key), TTL_EXTEND_TO);
    assert_eq!(instance_ttl(), TTL_EXTEND_TO);
}
