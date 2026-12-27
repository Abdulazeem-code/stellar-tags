#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token, Address, Env,
};

fn setup() -> (Env, Address, Address, Address, Address) {
    let env = Env::default();
    let buyer = Address::generate(&env);
    let seller = Address::generate(&env);
    let arbiter = Address::generate(&env);
    let admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(admin).address();
    token::StellarAssetClient::new(&env, &token).mint(&buyer, &1_000);
    (env, buyer, seller, arbiter, token)
}

#[test]
fn every_two_of_three_release_combination() {
    let pairs = [(0, 1), (0, 2), (1, 2)];
    for pair in pairs {
        let (env, buyer, seller, arbiter, token) = setup();
        let contract = env.register(ArbiterEscrow, ());
        let client = ArbiterEscrowClient::new(&env, &contract);
        env.mock_all_auths();
        env.ledger().set_timestamp(100);
        let id = client.create(&buyer, &seller, &arbiter, &token, &100, &200);
        let voters = [&buyer, &seller, &arbiter];
        assert!(!client.approve_release(&id, voters[pair.0]));
        assert!(client.approve_release(&id, voters[pair.1]));
        assert_eq!(token::Client::new(&env, &token).balance(&seller), 100);
    }
}

#[test]
fn conflicting_votes_voting_twice_and_outsider() {
    let (env, buyer, seller, arbiter, token) = setup();
    let contract = env.register(ArbiterEscrow, ());
    let client = ArbiterEscrowClient::new(&env, &contract);
    env.mock_all_auths();
    env.ledger().set_timestamp(100);
    let id = client.create(&buyer, &seller, &arbiter, &token, &100, &200);
    assert!(!client.approve_release(&id, &buyer));
    assert!(!client.approve_refund(&id, &seller));
    assert!(client.try_approve_release(&id, &buyer).is_err());
    let outsider = Address::generate(&env);
    assert!(client.try_approve_release(&id, &outsider).is_err());
}

#[test]
fn timeout_reclaim() {
    let (env, buyer, seller, arbiter, token) = setup();
    let contract = env.register(ArbiterEscrow, ());
    let client = ArbiterEscrowClient::new(&env, &contract);
    env.mock_all_auths();
    env.ledger().set_timestamp(100);
    let id = client.create(&buyer, &seller, &arbiter, &token, &100, &200);
    env.ledger().set_timestamp(199);
    assert!(client.try_reclaim(&id).is_err());
    env.ledger().set_timestamp(200);
    client.reclaim(&id);
    assert_eq!(token::Client::new(&env, &token).balance(&buyer), 1000);
}
