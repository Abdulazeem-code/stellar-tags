extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
    vec, Address, Env,
};

struct Setup<'a> {
    env: Env,
    contract: Address,
    client: MultisigTreasuryClient<'a>,
    token: Address,
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000);
    let contract = env.register(MultisigTreasury, ());
    let client = MultisigTreasuryClient::new(&env, &contract);
    let token_admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(token_admin).address();
    Setup {
        env,
        contract,
        client,
        token,
    }
}

#[test]
fn reaches_threshold_and_executes_transfer() {
    let s = setup();
    let a = Address::generate(&s.env);
    let b = Address::generate(&s.env);
    let c = Address::generate(&s.env);
    let recipient = Address::generate(&s.env);
    s.client.init(&vec![&s.env, a.clone(), b.clone(), c.clone()], &2);
    StellarAssetClient::new(&s.env, &s.token).mint(&s.contract, &100);

    let id = s.client.propose(
        &a,
        &s.token,
        &recipient,
        &50,
        &2_000,
    );
    s.client.approve(&id, &a);
    assert_eq!(
        s.client.try_execute(&id),
        Err(Ok(Error::ThresholdNotReached))
    );
    s.client.approve(&id, &b);
    s.client.execute(&id);
    assert_eq!(
        soroban_sdk::token::Client::new(&s.env, &s.token).balance(&recipient),
        50
    );
}

#[test]
fn rejects_duplicate_approval_expiry_and_non_signer() {
    let s = setup();
    let a = Address::generate(&s.env);
    let b = Address::generate(&s.env);
    let outsider = Address::generate(&s.env);
    s.client.init(&vec![&s.env, a.clone(), b.clone()], &2);
    let id = s.client.propose(
        &a,
        &s.token,
        &Address::generate(&s.env),
        &10,
        &2_000,
    );
    s.client.approve(&id, &a);
    assert_eq!(
        s.client.try_approve(&id, &a),
        Err(Ok(Error::DuplicateApproval))
    );
    assert_eq!(
        s.client.try_propose(
            &outsider,
            &s.token,
            &Address::generate(&s.env),
            &10,
            &2_000,
        ),
        Err(Ok(Error::Unauthorized))
    );

    s.env.ledger().set_timestamp(2_000);
    assert_eq!(
        s.client.try_approve(&id, &b),
        Err(Ok(Error::Expired))
    );
}

#[test]
fn executes_signer_set_change_with_threshold() {
    let s = setup();
    let a = Address::generate(&s.env);
    let b = Address::generate(&s.env);
    let c = Address::generate(&s.env);
    s.client.init(&vec![&s.env, a.clone(), b.clone()], &2);
    let id = s.client.propose_change(
        &a,
        &vec![&s.env, b.clone(), c.clone()],
        &1,
        &2_000,
    );
    s.client.approve(&id, &a);
    s.client.approve(&id, &b);
    s.client.execute(&id);

    assert_eq!(
        s.client.get_signers(),
        vec![&s.env, b.clone(), c.clone()]
    );
    assert_eq!(s.client.get_threshold(), 1);
}
