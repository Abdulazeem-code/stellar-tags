extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, AuthorizedFunction, Events, Ledger, MockAuth, MockAuthInvoke,
    },
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, Event, IntoVal, String, Symbol,
};
use std::format;
use std::string::String as StdString;

const START_TIME: u64 = 1_700_000_000;

struct Setup<'a> {
    env: Env,
    contract: Address,
    jar: TipJarClient<'a>,
    token_a_addr: Address,
    token_a: TokenClient<'a>,
    sac_a: StellarAssetClient<'a>,
    token_b_addr: Address,
    token_b: TokenClient<'a>,
    alice: Address,
    bob: Address,
    creator: Address,
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = START_TIME);

    let contract = env.register(TipJar, ());
    let jar = TipJarClient::new(&env, &contract);

    let admin_a = Address::generate(&env);
    let token_a_addr = env.register_stellar_asset_contract_v2(admin_a).address();
    let token_a = TokenClient::new(&env, &token_a_addr);
    let sac_a = StellarAssetClient::new(&env, &token_a_addr);

    let admin_b = Address::generate(&env);
    let token_b_addr = env.register_stellar_asset_contract_v2(admin_b).address();
    let token_b = TokenClient::new(&env, &token_b_addr);
    let sac_b = StellarAssetClient::new(&env, &token_b_addr);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let creator = Address::generate(&env);

    sac_a.mint(&alice, &100_000);
    sac_a.mint(&bob, &100_000);
    sac_b.mint(&alice, &100_000);
    sac_b.mint(&bob, &100_000);

    Setup {
        env,
        contract,
        jar,
        token_a_addr,
        token_a,
        sac_a,
        token_b_addr,
        token_b,
        alice,
        bob,
        creator,
    }
}

fn set_time(s: &Setup, timestamp: u64) {
    s.env.ledger().with_mut(|l| l.timestamp = timestamp);
}

#[test]
fn multiple_tippers_credit_balance_totals_and_emit_events() {
    let s = setup();

    assert_eq!(s.jar.balance(&s.creator, &s.token_a_addr), 0);
    assert_eq!(s.jar.total_received(&s.creator, &s.token_a_addr), 0);
    assert!(s.jar.recent_tips(&s.creator, &10).is_empty());

    let msg1 = String::from_str(&s.env, "Thanks for the tutorial!");
    s.jar
        .tip(&s.alice, &s.creator, &s.token_a_addr, &250, &msg1);

    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [TipSent {
            from: s.alice.clone(),
            to: s.creator.clone(),
            token: s.token_a_addr.clone(),
            amount: 250,
            message: msg1.clone(),
            total_received: 250,
            balance: 250,
            timestamp: START_TIME,
        }
        .to_xdr(&s.env, &s.contract)]
    );

    let auths = s.env.auths();
    assert_eq!(auths[0].0, s.alice);
    assert_eq!(
        auths[0].1.function,
        AuthorizedFunction::Contract((
            s.contract.clone(),
            Symbol::new(&s.env, "tip"),
            (
                s.alice.clone(),
                s.creator.clone(),
                s.token_a_addr.clone(),
                250_i128,
                msg1.clone(),
            )
                .into_val(&s.env),
        ))
    );

    set_time(&s, START_TIME + 45);
    let msg2 = String::from_str(&s.env, "Keep building");
    s.jar.tip(&s.bob, &s.creator, &s.token_a_addr, &750, &msg2);

    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [TipSent {
            from: s.bob.clone(),
            to: s.creator.clone(),
            token: s.token_a_addr.clone(),
            amount: 750,
            message: msg2.clone(),
            total_received: 1_000,
            balance: 1_000,
            timestamp: START_TIME + 45,
        }
        .to_xdr(&s.env, &s.contract)]
    );

    assert_eq!(s.token_a.balance(&s.alice), 99_750);
    assert_eq!(s.token_a.balance(&s.bob), 99_250);
    assert_eq!(s.token_a.balance(&s.contract), 1_000);
    assert_eq!(s.jar.balance(&s.creator, &s.token_a_addr), 1_000);
    assert_eq!(s.jar.total_received(&s.creator, &s.token_a_addr), 1_000);

    let recent = s.jar.recent_tips(&s.creator, &10);
    assert_eq!(recent.len(), 2);
    assert_eq!(
        recent.get(0).unwrap(),
        Tip {
            from: s.bob.clone(),
            token: s.token_a_addr.clone(),
            amount: 750,
            message: msg2,
            timestamp: START_TIME + 45,
        }
    );
    assert_eq!(
        recent.get(1).unwrap(),
        Tip {
            from: s.alice.clone(),
            token: s.token_a_addr.clone(),
            amount: 250,
            message: msg1,
            timestamp: START_TIME,
        }
    );
}

#[test]
fn message_length_limit_enforces_140_bytes() {
    let s = setup();

    // Empty note (0 bytes) is accepted.
    let empty = String::from_str(&s.env, "");
    s.jar
        .tip(&s.alice, &s.creator, &s.token_a_addr, &10, &empty);

    // Exactly 140 ASCII bytes is accepted.
    let exact_ascii = StdString::from_utf8(std::vec![b'a'; 140]).unwrap();
    let exact_msg = String::from_str(&s.env, &exact_ascii);
    s.jar
        .tip(&s.alice, &s.creator, &s.token_a_addr, &20, &exact_msg);

    // Exactly 140 UTF-8 bytes using 2-byte characters (70 chars = 140 bytes) is accepted.
    let exact_utf8 = "\u{00E9}".repeat(70);
    assert_eq!(exact_utf8.len(), 140);
    let exact_utf8_msg = String::from_str(&s.env, &exact_utf8);
    s.jar
        .tip(&s.alice, &s.creator, &s.token_a_addr, &30, &exact_utf8_msg);

    // 141 ASCII bytes is rejected.
    let too_long_ascii = StdString::from_utf8(std::vec![b'b'; 141]).unwrap();
    let too_long_msg = String::from_str(&s.env, &too_long_ascii);
    assert_eq!(
        s.jar
            .try_tip(&s.alice, &s.creator, &s.token_a_addr, &40, &too_long_msg),
        Err(Ok(Error::MessageTooLong))
    );

    // 71 two-byte UTF-8 chars (71 chars < 140, but 142 bytes > 140) is rejected.
    let too_long_utf8 = "\u{00E9}".repeat(71);
    assert_eq!(too_long_utf8.len(), 142);
    let too_long_utf8_msg = String::from_str(&s.env, &too_long_utf8);
    assert_eq!(
        s.jar.try_tip(
            &s.alice,
            &s.creator,
            &s.token_a_addr,
            &50,
            &too_long_utf8_msg
        ),
        Err(Ok(Error::MessageTooLong))
    );

    // Only the three valid tips were recorded.
    assert_eq!(s.jar.balance(&s.creator, &s.token_a_addr), 60);
    assert_eq!(s.jar.total_received(&s.creator, &s.token_a_addr), 60);
    assert_eq!(s.jar.recent_tips(&s.creator, &10).len(), 3);
}

#[test]
fn invalid_tip_amounts_are_rejected() {
    let s = setup();
    let msg = String::from_str(&s.env, "hi");

    assert_eq!(
        s.jar
            .try_tip(&s.alice, &s.creator, &s.token_a_addr, &0, &msg),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        s.jar
            .try_tip(&s.alice, &s.creator, &s.token_a_addr, &-100, &msg),
        Err(Ok(Error::InvalidAmount))
    );

    assert_eq!(s.token_a.balance(&s.alice), 100_000);
    assert_eq!(s.jar.balance(&s.creator, &s.token_a_addr), 0);
    assert_eq!(s.jar.total_received(&s.creator, &s.token_a_addr), 0);
    assert!(s.jar.recent_tips(&s.creator, &10).is_empty());
}

#[test]
fn withdraw_pays_balance_preserves_total_received_and_emits_event() {
    let s = setup();
    let msg = String::from_str(&s.env, "coffee");

    // Nothing to withdraw before any tips.
    assert_eq!(
        s.jar.try_withdraw(&s.creator, &s.token_a_addr),
        Err(Ok(Error::NothingToWithdraw))
    );

    s.jar.tip(&s.alice, &s.creator, &s.token_a_addr, &400, &msg);
    s.jar.tip(&s.bob, &s.creator, &s.token_a_addr, &600, &msg);

    let paid = s.jar.withdraw(&s.creator, &s.token_a_addr);
    assert_eq!(paid, 1_000);
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract),
        [Withdrawn {
            owner: s.creator.clone(),
            token: s.token_a_addr.clone(),
            amount: 1_000,
        }
        .to_xdr(&s.env, &s.contract)]
    );

    let auths = s.env.auths();
    assert_eq!(auths[0].0, s.creator);
    assert_eq!(
        auths[0].1.function,
        AuthorizedFunction::Contract((
            s.contract.clone(),
            Symbol::new(&s.env, "withdraw"),
            (s.creator.clone(), s.token_a_addr.clone()).into_val(&s.env),
        ))
    );

    assert_eq!(s.token_a.balance(&s.creator), 1_000);
    assert_eq!(s.token_a.balance(&s.contract), 0);
    assert_eq!(s.jar.balance(&s.creator, &s.token_a_addr), 0);
    // Cumulative received remains intact after withdrawal.
    assert_eq!(s.jar.total_received(&s.creator, &s.token_a_addr), 1_000);

    // Second withdrawal has nothing left.
    assert_eq!(
        s.jar.try_withdraw(&s.creator, &s.token_a_addr),
        Err(Ok(Error::NothingToWithdraw))
    );

    // Subsequent tip accumulates into a fresh balance and adds to total_received.
    s.jar.tip(&s.alice, &s.creator, &s.token_a_addr, &250, &msg);
    assert_eq!(s.jar.balance(&s.creator, &s.token_a_addr), 250);
    assert_eq!(s.jar.total_received(&s.creator, &s.token_a_addr), 1_250);
    assert_eq!(s.jar.withdraw(&s.creator, &s.token_a_addr), 250);
    assert_eq!(s.token_a.balance(&s.creator), 1_250);
    assert_eq!(s.jar.total_received(&s.creator, &s.token_a_addr), 1_250);
}

#[test]
fn totals_and_balances_are_isolated_per_token_and_owner() {
    let s = setup();
    let creator_two = Address::generate(&s.env);

    let note_a = String::from_str(&s.env, "XLM tip");
    let note_b = String::from_str(&s.env, "USDC tip");
    let note_two = String::from_str(&s.env, "For creator two");

    s.jar
        .tip(&s.alice, &s.creator, &s.token_a_addr, &300, &note_a);
    s.jar
        .tip(&s.bob, &s.creator, &s.token_b_addr, &900, &note_b);
    s.jar
        .tip(&s.alice, &creator_two, &s.token_a_addr, &50, &note_two);

    assert_eq!(s.jar.balance(&s.creator, &s.token_a_addr), 300);
    assert_eq!(s.jar.total_received(&s.creator, &s.token_a_addr), 300);
    assert_eq!(s.jar.balance(&s.creator, &s.token_b_addr), 900);
    assert_eq!(s.jar.total_received(&s.creator, &s.token_b_addr), 900);

    assert_eq!(s.jar.balance(&creator_two, &s.token_a_addr), 50);
    assert_eq!(s.jar.total_received(&creator_two, &s.token_a_addr), 50);
    assert_eq!(s.jar.balance(&creator_two, &s.token_b_addr), 0);
    assert_eq!(s.jar.total_received(&creator_two, &s.token_b_addr), 0);

    // Withdrawing token_a for creator leaves token_b and creator_two untouched.
    assert_eq!(s.jar.withdraw(&s.creator, &s.token_a_addr), 300);
    assert_eq!(s.token_a.balance(&s.creator), 300);
    assert_eq!(s.token_b.balance(&s.creator), 0);
    assert_eq!(s.jar.balance(&s.creator, &s.token_a_addr), 0);
    assert_eq!(s.jar.balance(&s.creator, &s.token_b_addr), 900);
    assert_eq!(s.jar.balance(&creator_two, &s.token_a_addr), 50);

    // Withdrawing token_b pays out token_b while preserving token_b total_received.
    assert_eq!(s.jar.withdraw(&s.creator, &s.token_b_addr), 900);
    assert_eq!(s.token_b.balance(&s.creator), 900);
    assert_eq!(s.jar.balance(&s.creator, &s.token_b_addr), 0);
    assert_eq!(s.jar.total_received(&s.creator, &s.token_b_addr), 900);

    // Recent tips are recorded per owner across all tokens.
    let recent_one = s.jar.recent_tips(&s.creator, &10);
    assert_eq!(recent_one.len(), 2);
    assert_eq!(recent_one.get(0).unwrap().token, s.token_b_addr);
    assert_eq!(recent_one.get(1).unwrap().token, s.token_a_addr);

    let recent_two = s.jar.recent_tips(&creator_two, &10);
    assert_eq!(recent_two.len(), 1);
    assert_eq!(recent_two.get(0).unwrap().message, note_two);
}

#[test]
fn ring_buffer_keeps_last_20_and_evicts_oldest() {
    let s = setup();
    let total_tips: u32 = 45;
    let mut expected_total: i128 = 0;

    for i in 1..=total_tips {
        let ts = START_TIME + u64::from(i) * 10;
        set_time(&s, ts);
        let amount = i128::from(i) * 10;
        expected_total += amount;
        let text = format!("tip #{i}");
        let message = String::from_str(&s.env, &text);
        let tipper = if i % 2 == 0 { &s.bob } else { &s.alice };
        s.jar
            .tip(tipper, &s.creator, &s.token_a_addr, &amount, &message);
    }

    // Zero limit yields an empty vector.
    assert!(s.jar.recent_tips(&s.creator, &0).is_empty());

    // Limit larger than 20 caps at the 20 retained tips, newest-first.
    let all_recent = s.jar.recent_tips(&s.creator, &50);
    assert_eq!(all_recent.len(), MAX_RECENT_TIPS);
    for idx in 0..MAX_RECENT_TIPS {
        let tip_num = total_tips - idx;
        let tip = all_recent.get(idx).unwrap();
        let expected_msg = String::from_str(&s.env, &format!("tip #{tip_num}"));
        assert_eq!(tip.amount, i128::from(tip_num) * 10);
        assert_eq!(tip.message, expected_msg);
        assert_eq!(tip.timestamp, START_TIME + u64::from(tip_num) * 10);
    }

    // Small limit returns only the requested newest slice.
    let top_three = s.jar.recent_tips(&s.creator, &3);
    assert_eq!(top_three.len(), 3);
    assert_eq!(top_three.get(0).unwrap().amount, 450);
    assert_eq!(top_three.get(1).unwrap().amount, 440);
    assert_eq!(top_three.get(2).unwrap().amount, 430);

    // Total received and balance reflect all 45 tips, not just the retained 20.
    assert_eq!(
        s.jar.total_received(&s.creator, &s.token_a_addr),
        expected_total
    );
    assert_eq!(s.jar.balance(&s.creator, &s.token_a_addr), expected_total);
}

#[test]
fn arithmetic_overflow_on_balance_and_total_received_is_rejected() {
    let s = setup();
    let whale = Address::generate(&s.env);
    let msg = String::from_str(&s.env, "big tip");

    // Balance overflow: two tippers attempt to push balance past i128::MAX.
    let large = i128::MAX - 5;
    s.sac_a.mint(&whale, &large);
    s.jar.tip(&whale, &s.creator, &s.token_a_addr, &large, &msg);
    assert_eq!(
        s.jar
            .try_tip(&s.alice, &s.creator, &s.token_a_addr, &10, &msg),
        Err(Ok(Error::AmountOverflow))
    );

    // Withdraw so balance resets to 0 while total_received stays at i128::MAX - 5,
    // then verify total_received overflow is also caught cleanly.
    assert_eq!(s.jar.withdraw(&s.creator, &s.token_a_addr), large);
    assert_eq!(
        s.jar
            .try_tip(&s.alice, &s.creator, &s.token_a_addr, &10, &msg),
        Err(Ok(Error::AmountOverflow))
    );
    assert_eq!(s.jar.balance(&s.creator, &s.token_a_addr), 0);
    assert_eq!(s.jar.total_received(&s.creator, &s.token_a_addr), large);
}

#[test]
fn tip_and_withdraw_require_proper_authorization() {
    let s = setup();
    let outsider = Address::generate(&s.env);
    let msg = String::from_str(&s.env, "auth test");

    s.jar.tip(&s.alice, &s.creator, &s.token_a_addr, &100, &msg);

    // Outsider cannot sign a tip on Alice's behalf.
    s.env.mock_auths(&[MockAuth {
        address: &outsider,
        invoke: &MockAuthInvoke {
            contract: &s.contract,
            fn_name: "tip",
            args: (
                s.alice.clone(),
                s.creator.clone(),
                s.token_a_addr.clone(),
                50_i128,
                msg.clone(),
            )
                .into_val(&s.env),
            sub_invokes: &[],
        },
    }]);
    assert!(s
        .jar
        .try_tip(&s.alice, &s.creator, &s.token_a_addr, &50, &msg)
        .is_err());
    assert_eq!(s.jar.balance(&s.creator, &s.token_a_addr), 100);

    // Outsider and tipper cannot withdraw creator's balance.
    for signer in [&outsider, &s.alice] {
        s.env.mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &s.contract,
                fn_name: "withdraw",
                args: (s.creator.clone(), s.token_a_addr.clone()).into_val(&s.env),
                sub_invokes: &[],
            },
        }]);
        assert!(s.jar.try_withdraw(&s.creator, &s.token_a_addr).is_err());
    }
    assert_eq!(s.jar.balance(&s.creator, &s.token_a_addr), 100);
}

#[test]
fn writes_extend_storage_ttl() {
    let s = setup();
    let msg = String::from_str(&s.env, "ttl check");
    let bal_key = DataKey::Balance(s.creator.clone(), s.token_a_addr.clone());
    let tot_key = DataKey::TotalReceived(s.creator.clone(), s.token_a_addr.clone());
    let rec_key = DataKey::RecentTips(s.creator.clone());

    let assert_all_ttls = |s: &Setup| {
        s.env.as_contract(&s.contract, || {
            assert_eq!(s.env.storage().instance().get_ttl(), TTL_EXTEND_TO);
            assert_eq!(
                s.env.storage().persistent().get_ttl(&bal_key),
                TTL_EXTEND_TO
            );
            assert_eq!(
                s.env.storage().persistent().get_ttl(&tot_key),
                TTL_EXTEND_TO
            );
            assert_eq!(
                s.env.storage().persistent().get_ttl(&rec_key),
                TTL_EXTEND_TO
            );
        });
    };

    s.jar.tip(&s.alice, &s.creator, &s.token_a_addr, &100, &msg);
    assert_all_ttls(&s);

    s.env.ledger().with_mut(|l| {
        l.sequence_number += TTL_EXTEND_TO - TTL_THRESHOLD + 1;
    });
    s.jar.tip(&s.bob, &s.creator, &s.token_a_addr, &50, &msg);
    assert_all_ttls(&s);

    s.env.ledger().with_mut(|l| {
        l.sequence_number += TTL_EXTEND_TO - TTL_THRESHOLD + 1;
    });
    assert_eq!(s.jar.withdraw(&s.creator, &s.token_a_addr), 150);
    assert_all_ttls(&s);
}
