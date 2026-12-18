use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env,
};

fn setup<'a>(
    env: &'a Env,
) -> (
    Address,
    TimelockedGiftClient<'a>,
    Address,
    TokenClient<'a>,
    Address,
    Address,
) {
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_000);

    let contract_id = env.register(TimelockedGift, ());
    let client = TimelockedGiftClient::new(env, &contract_id);

    let token_admin = Address::generate(env);
    let token_contract = env.register_stellar_asset_contract_v2(token_admin);
    let token_address = token_contract.address();
    let token = TokenClient::new(env, &token_address);
    let stellar_asset = StellarAssetClient::new(env, &token_address);

    let sender = Address::generate(env);
    let recipient = Address::generate(env);
    stellar_asset.mint(&sender, &10_000);

    (contract_id, client, token_address, token, sender, recipient)
}

#[test]
fn send_creates_gift_transfers_tokens_and_emits_event() {
    let env = Env::default();
    let (contract_id, client, token_addr, token, sender, recipient) = setup(&env);

    assert_eq!(client.gift_count(), 0);

    let id = client.send(&sender, &recipient, &token_addr, &500, &2_000, &5_000);
    assert!(!env.events().all().events().is_empty());
    assert_eq!(id, 1);
    assert_eq!(client.gift_count(), 1);
    assert_eq!(token.balance(&sender), 9_500);
    assert_eq!(token.balance(&contract_id), 500);
    assert_eq!(token.balance(&recipient), 0);

    let gift = client.get_gift(&id);
    assert_eq!(gift.id, 1);
    assert_eq!(gift.from, sender);
    assert_eq!(gift.to, recipient);
    assert_eq!(gift.token, token_addr);
    assert_eq!(gift.amount, 500);
    assert_eq!(gift.unlock_at, 2_000);
    assert_eq!(gift.reclaim_after, 5_000);
    assert_eq!(gift.status, GiftStatus::Pending);

    let id2 = client.send(&sender, &recipient, &token_addr, &250, &3_000, &6_000);
    assert_eq!(id2, 2);
    assert_eq!(client.gift_count(), 2);
    assert_eq!(token.balance(&contract_id), 750);
}

#[test]
fn send_rejects_invalid_amount() {
    let env = Env::default();
    let (_contract_id, client, token_addr, _token, sender, recipient) = setup(&env);

    assert_eq!(
        client.try_send(&sender, &recipient, &token_addr, &0, &2_000, &5_000),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        client.try_send(&sender, &recipient, &token_addr, &-10, &2_000, &5_000),
        Err(Ok(Error::InvalidAmount))
    );
}

#[test]
fn send_rejects_invalid_schedule() {
    let env = Env::default();
    let (_contract_id, client, token_addr, _token, sender, recipient) = setup(&env);

    assert_eq!(
        client.try_send(&sender, &recipient, &token_addr, &100, &2_000, &2_000),
        Err(Ok(Error::InvalidSchedule))
    );
    assert_eq!(
        client.try_send(&sender, &recipient, &token_addr, &100, &3_000, &2_000),
        Err(Ok(Error::InvalidSchedule))
    );
}

#[test]
fn claim_before_unlock_is_rejected() {
    let env = Env::default();
    let (_contract_id, client, token_addr, _token, sender, recipient) = setup(&env);

    let id = client.send(&sender, &recipient, &token_addr, &500, &2_000, &5_000);

    env.ledger().with_mut(|l| l.timestamp = 1_999);
    assert_eq!(client.try_claim(&id), Err(Ok(Error::NotUnlockedYet)));
}

#[test]
fn claim_after_unlock_transfers_funds_and_marks_claimed() {
    let env = Env::default();
    let (contract_id, client, token_addr, token, sender, recipient) = setup(&env);

    let id = client.send(&sender, &recipient, &token_addr, &500, &2_000, &5_000);

    env.ledger().with_mut(|l| l.timestamp = 2_000);
    client.claim(&id);
    assert!(!env.events().all().events().is_empty());

    assert_eq!(token.balance(&recipient), 500);
    assert_eq!(token.balance(&contract_id), 0);
    assert_eq!(client.get_gift(&id).status, GiftStatus::Claimed);

    // Claiming a second time is rejected.
    assert_eq!(client.try_claim(&id), Err(Ok(Error::AlreadyClaimed)));
    // Reclaiming after claim is also rejected even past reclaim_after.
    env.ledger().with_mut(|l| l.timestamp = 6_000);
    assert_eq!(client.try_reclaim(&id), Err(Ok(Error::AlreadyClaimed)));
}

#[test]
fn reclaim_before_expiry_is_rejected() {
    let env = Env::default();
    let (_contract_id, client, token_addr, _token, sender, recipient) = setup(&env);

    let id = client.send(&sender, &recipient, &token_addr, &500, &2_000, &5_000);

    env.ledger().with_mut(|l| l.timestamp = 4_999);
    assert_eq!(client.try_reclaim(&id), Err(Ok(Error::ReclaimNotReady)));
}

#[test]
fn reclaim_after_expiry_returns_funds_and_blocks_claim() {
    let env = Env::default();
    let (contract_id, client, token_addr, token, sender, recipient) = setup(&env);

    let id = client.send(&sender, &recipient, &token_addr, &500, &2_000, &5_000);

    env.ledger().with_mut(|l| l.timestamp = 5_000);
    client.reclaim(&id);
    assert!(!env.events().all().events().is_empty());

    assert_eq!(token.balance(&sender), 10_000);
    assert_eq!(token.balance(&contract_id), 0);
    assert_eq!(token.balance(&recipient), 0);
    assert_eq!(client.get_gift(&id).status, GiftStatus::Reclaimed);

    // Claiming after reclaim is rejected.
    assert_eq!(client.try_claim(&id), Err(Ok(Error::AlreadyReclaimed)));
    // Reclaiming a second time is rejected.
    assert_eq!(client.try_reclaim(&id), Err(Ok(Error::AlreadyReclaimed)));
}

#[test]
fn missing_gift_errors() {
    let env = Env::default();
    let (_contract_id, client, _token_addr, _token, _sender, _recipient) = setup(&env);

    assert_eq!(client.try_get_gift(&99), Err(Ok(Error::GiftNotFound)));
    assert_eq!(client.try_claim(&99), Err(Ok(Error::GiftNotFound)));
    assert_eq!(client.try_reclaim(&99), Err(Ok(Error::GiftNotFound)));
}

#[test]
fn requires_expected_authorization() {
    let env = Env::default();
    let (_contract_id, client, token_addr, _token, sender, recipient) = setup(&env);

    let id = client.send(&sender, &recipient, &token_addr, &500, &2_000, &5_000);
    assert!(env.auths().iter().any(|(addr, _)| addr == &sender));

    env.ledger().with_mut(|l| l.timestamp = 2_000);
    client.claim(&id);
    assert!(env.auths().iter().any(|(addr, _)| addr == &recipient));

    let id2 = client.send(&sender, &recipient, &token_addr, &300, &2_500, &5_500);
    env.ledger().with_mut(|l| l.timestamp = 5_500);
    client.reclaim(&id2);
    assert!(env.auths().iter().any(|(addr, _)| addr == &sender));
}
