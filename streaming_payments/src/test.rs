#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token, Address, Env,
};

fn setup() -> (Env, Address, Address, Address, Address) {
    let env = Env::default();
    let sender = Address::generate(&env);
    let recipient = Address::generate(&env);
    let admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(admin).address();
    token::StellarAssetClient::new(&env, &token).mint(&sender, &1_000);
    (env, sender, recipient, token, admin)
}

#[test]
fn streaming_before_mid_and_after_stop() {
    let (env, sender, recipient, token, _) = setup();
    let contract = env.register(StreamingPayments, ());
    let client = StreamingPaymentsClient::new(&env, &contract);
    env.mock_all_auths();
    env.ledger().set_timestamp(100);
    let id = client.create_stream(&sender, &recipient, &token, &10, &100, &200);
    assert_eq!(client.balance_of(&id), (0, 0, 0, 1000));
    env.ledger().set_timestamp(150);
    assert_eq!(client.balance_of(&id), (500, 0, 500, 500));
    env.ledger().set_timestamp(250);
    assert_eq!(client.balance_of(&id), (1000, 0, 1000, 0));
    client.withdraw(&id, &100);
    assert_eq!(token::Client::new(&env, &token).balance(&recipient), 100);
}

#[test]
fn cancel_before_start_midstream_and_after_stop() {
    let (env, sender, recipient, token, _) = setup();
    let contract = env.register(StreamingPayments, ());
    let client = StreamingPaymentsClient::new(&env, &contract);
    env.mock_all_auths();
    env.ledger().set_timestamp(100);
    let id = client.create_stream(&sender, &recipient, &token, &10, &100, &200);
    assert_eq!(client.cancel(&id, &sender), (0, 1000));
    let id2 = client.create_stream(&sender, &recipient, &token, &10, &100, &200);
    env.ledger().set_timestamp(150);
    assert_eq!(client.cancel(&id2, &recipient), (500, 500));
    let id3 = client.create_stream(&sender, &recipient, &token, &10, &100, &200);
    env.ledger().set_timestamp(250);
    assert_eq!(client.cancel(&id3, &sender), (1000, 0));
}
