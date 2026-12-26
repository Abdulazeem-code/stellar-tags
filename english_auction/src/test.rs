extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env,
};

struct Setup<'a> {
    env: Env,
    client: EnglishAuctionClient<'a>,
    token: Address,
    token_client: TokenClient<'a>,
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000);
    let contract = env.register(EnglishAuction, ());
    let client = EnglishAuctionClient::new(&env, &contract);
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

fn create(s: &Setup, reserve: i128, increment: u32, end: u64) -> (u64, Address) {
    let seller = Address::generate(&s.env);
    let id = s.client.create(
        &seller,
        &s.token,
        &reserve,
        &increment,
        &end,
    );
    (id, seller)
}

#[test]
fn outbid_refunds_previous_bidder_and_enforces_increment() {
    let s = setup();
    let (id, _) = create(&s, 0, 1_000, 2_000);
    let first = Address::generate(&s.env);
    let second = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &s.token).mint(&first, &200);
    StellarAssetClient::new(&s.env, &s.token).mint(&second, &200);

    s.client.bid(&id, &first, &100);
    assert_eq!(
        s.client.try_bid(&id, &second, &105),
        Err(Ok(Error::TooLow))
    );
    s.client.bid(&id, &second, &110);
    assert_eq!(s.token_client.balance(&first), 200);
    assert_eq!(s.token_client.balance(&second), 90);
}

#[test]
fn anti_sniping_extends_the_end() {
    let s = setup();
    let (id, _) = create(&s, 0, 0, 2_000);
    let bidder = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &s.token).mint(&bidder, &100);
    s.env.ledger().set_timestamp(1_800);
    s.client.bid(&id, &bidder, &100);
    assert_eq!(s.client.get(&id).unwrap().end, 2_300);
}

#[test]
fn reserve_not_met_refunds_top_bidder() {
    let s = setup();
    let (id, seller) = create(&s, 200, 0, 2_000);
    let bidder = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &s.token).mint(&bidder, &100);
    s.client.bid(&id, &bidder, &100);
    s.env.ledger().set_timestamp(2_000);
    s.client.settle(&id);
    assert_eq!(s.token_client.balance(&bidder), 100);
    assert_eq!(s.token_client.balance(&seller), 0);
}

#[test]
fn settle_twice_is_rejected() {
    let s = setup();
    let (id, _) = create(&s, 0, 0, 2_000);
    let bidder = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &s.token).mint(&bidder, &100);
    s.client.bid(&id, &bidder, &100);
    s.env.ledger().set_timestamp(2_000);
    s.client.settle(&id);
    assert_eq!(
        s.client.try_settle(&id),
        Err(Ok(Error::AlreadySettled))
    );
}
