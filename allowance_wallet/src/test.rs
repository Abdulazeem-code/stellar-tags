#![cfg(test)]

extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token, Address, Env,
};

fn setup() -> (Env, Address, Address, Address, Address) {
    let env = Env::default();
    let owner = Address::generate(&env);
    let spender = Address::generate(&env);
    let recipient = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(token_admin.clone())
        .address();
    let asset = token::StellarAssetClient::new(&env, &token);
    asset.mint(&owner, &1_000);
    (env, owner, spender, recipient, token)
}

#[test]
fn spend_within_limit_and_reject_over_limit() {
    let (env, owner, spender, recipient, token) = setup();
    let contract = env.register(AllowanceWallet, ());
    let client = AllowanceWalletClient::new(&env, &contract);
    env.mock_all_auths();
    let id = client.create(&owner, &spender, &token, &100);
    client.spend(&id, &recipient, &60);
    assert_eq!(token::Client::new(&env, &token).balance(&recipient), 60);
    assert!(client.try_spend(&id, &recipient, &41).is_err());
}

#[test]
fn window_reset_paused_and_owner_withdraw() {
    let (env, owner, spender, recipient, token) = setup();
    let contract = env.register(AllowanceWallet, ());
    let client = AllowanceWalletClient::new(&env, &contract);
    env.mock_all_auths();
    let id = client.create(&owner, &spender, &token, &100);
    client.spend(&id, &recipient, &100);
    env.ledger()
        .set_timestamp(env.ledger().timestamp() + WINDOW);
    client.spend(&id, &recipient, &100);
    client.pause(&id);
    assert!(client.try_spend(&id, &recipient, &1).is_err());
    client.unpause(&id);
    client.owner_withdraw(&id, &recipient, &1);
}
