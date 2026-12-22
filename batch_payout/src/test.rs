extern crate std;

use super::*;
use soroban_sdk::{
    contract, contractimpl,
    symbol_short,
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
    vec, Address, Env,
};

#[contract]
pub struct FailingToken;

#[contractimpl]
impl FailingToken {
    pub fn init(env: Env, fail_to: Address) {
        env.storage()
            .instance()
            .set(&symbol_short!("fail"), &fail_to);
    }

    pub fn balance(_env: Env, _id: Address) -> i128 {
        1_000
    }

    pub fn transfer(env: Env, _from: Address, to: Address, _amount: i128) {
        let fail_to: Address = env
            .storage()
            .instance()
            .get(&symbol_short!("fail"))
            .unwrap();
        if to == fail_to {
            panic!("rejected recipient");
        }
    }
}

struct Setup<'a> {
    env: Env,
    client: BatchPayoutClient<'a>,
    token: Address,
    token_client: TokenClient<'a>,
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    let contract = env.register(BatchPayout, ());
    let client = BatchPayoutClient::new(&env, &contract);
    let token_admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(token_admin).address();
    let token_client = TokenClient::new(&env, &token);
    Setup {
        env,
        client,
        token,
        token_client,
    }
}

#[test]
fn pays_all_entries_and_reports_success() {
    let s = setup();
    let env = &s.env;
    let from = Address::generate(env);
    let to_a = Address::generate(env);
    let to_b = Address::generate(env);
    StellarAssetClient::new(env, &s.token).mint(&from, &100);

    let result = s.client.pay_all(
        &from,
        &s.token,
        &vec![env, (to_a.clone(), 40_i128), (to_b.clone(), 60_i128)],
    );

    assert_eq!(result, vec![&env, true, true]);
    assert_eq!(s.token_client.balance(&to_a), 40);
    assert_eq!(s.token_client.balance(&to_b), 60);
}

#[test]
fn rejects_over_limit_and_insufficient_balance_before_transfer() {
    let s = setup();
    let env = &s.env;
    let from = Address::generate(env);
    let to = Address::generate(env);
    let mut too_many = Vec::new(&env);
    for _ in 0..=MAX_PAYMENTS {
        too_many.push_back((to.clone(), 1_i128));
    }
    assert_eq!(
        s.client.try_pay_all(&from, &s.token, &too_many),
        Err(Ok(Error::TooManyPayments))
    );

    StellarAssetClient::new(env, &s.token).mint(&from, &5);
    assert_eq!(
        s.client.try_pay_all(
            &from,
            &s.token,
            &vec![env, (to.clone(), 6_i128)]
        ),
        Err(Ok(Error::InsufficientBalance))
    );
    assert_eq!(s.token_client.balance(&from), 5);
}

#[test]
fn reports_a_failed_transfer_and_keeps_other_payments() {
    let env = Env::default();
    env.mock_all_auths();
    let contract = env.register(BatchPayout, ());
    let client = BatchPayoutClient::new(&env, &contract);
    let token = env.register(FailingToken, ());
    let failing_token = FailingTokenClient::new(&env, &token);
    let from = Address::generate(&env);
    let good = Address::generate(&env);
    let bad = Address::generate(&env);
    failing_token.init(&bad);

    let result = client.pay_all(
        &from,
        &token,
        &vec![&env, (good, 10_i128), (bad, 10_i128)],
    );
    assert_eq!(result, vec![&env, true, false]);
}
