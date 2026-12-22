extern crate std;

use super::*;
use soroban_sdk::{
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, String,
};

struct Setup<'a> {
    env: Env,
    client: InvoiceRegistryClient<'a>,
    token: Address,
    token_client: TokenClient<'a>,
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    let contract = env.register(InvoiceRegistry, ());
    let client = InvoiceRegistryClient::new(&env, &contract);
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
fn pays_and_rejects_second_payment_or_wrong_payer() {
    let s = setup();
    let env = &s.env;
    let issuer = Address::generate(env);
    let payer = Address::generate(env);
    let wrong = Address::generate(env);
    StellarAssetClient::new(env, &s.token).mint(&payer, &100);
    let id = s.client.create_invoice(
        &issuer,
        &Some(payer.clone()),
        &s.token,
        &50,
        &1_000,
        &String::from_str(env, "INV-1"),
    );

    s.client.pay(&id, &payer);
    assert_eq!(s.token_client.balance(&issuer), 50);
    assert_eq!(s.client.get(&id).unwrap().status, InvoiceStatus::Paid);
    assert_eq!(
        s.client.try_pay(&id, &payer),
        Err(Ok(Error::AlreadyPaid))
    );

    let id2 = s.client.create_invoice(
        &issuer,
        &Some(payer.clone()),
        &s.token,
        &10,
        &1_000,
        &String::from_str(env, "INV-2"),
    );
    assert_eq!(
        s.client.try_pay(&id2, &wrong),
        Err(Ok(Error::WrongPayer))
    );
}

#[test]
fn voids_before_payment_and_rejects_later_pay() {
    let s = setup();
    let env = &s.env;
    let issuer = Address::generate(env);
    let payer = Address::generate(env);
    let id = s.client.create_invoice(
        &issuer,
        &Some(payer.clone()),
        &s.token,
        &25,
        &1_000,
        &String::from_str(env, "INV-VOID"),
    );

    s.client.void(&id, &issuer);
    assert_eq!(
        s.client.try_pay(&id, &payer),
        Err(Ok(Error::AlreadyVoided))
    );
    assert_eq!(
        s.client.try_void(&id, &issuer),
        Err(Ok(Error::AlreadyVoided))
    );
}

#[test]
fn paginates_by_issuer() {
    let s = setup();
    let env = &s.env;
    let issuer = Address::generate(env);
    let payer = Address::generate(env);
    let mut ids = Vec::new(env);
    for n in 0_i128..3_i128 {
        ids.push_back(s.client.create_invoice(
            &issuer,
            &Some(payer.clone()),
            &s.token,
            &(10_i128 + n),
            &1_000,
            &String::from_str(env, "INV"),
        ));
    }

    let first = s.client.list_by_issuer(&issuer, &0, &2);
    assert_eq!(first.len(), 2);
    assert_eq!(first.get(0).unwrap().id, ids.get(0).unwrap());
    assert_eq!(first.get(1).unwrap().id, ids.get(1).unwrap());

    let second = s.client.list_by_issuer(&issuer, &2, &2);
    assert_eq!(second.len(), 1);
    assert_eq!(second.get(0).unwrap().id, ids.get(2).unwrap());
}
