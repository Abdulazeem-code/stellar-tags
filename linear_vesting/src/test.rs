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
    LinearVestingClient<'a>,
    Address,
    TokenClient<'a>,
    Address,
    Address,
) {
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_000);

    let contract_id = env.register(LinearVesting, ());
    let client = LinearVestingClient::new(env, &contract_id);

    let token_admin = Address::generate(env);
    let token_contract = env.register_stellar_asset_contract_v2(token_admin);
    let token_address = token_contract.address();
    let token = TokenClient::new(env, &token_address);
    let stellar_asset = StellarAssetClient::new(env, &token_address);

    let grantor = Address::generate(env);
    let beneficiary = Address::generate(env);
    stellar_asset.mint(&grantor, &100_000);

    (
        contract_id,
        client,
        token_address,
        token,
        grantor,
        beneficiary,
    )
}

#[test]
fn create_stores_schedule_transfers_tokens_and_emits_event() {
    let env = Env::default();
    let (contract_id, client, token_addr, token, grantor, beneficiary) = setup(&env);

    assert_eq!(client.schedule_count(), 0);

    let id = client.create(
        &grantor,
        &beneficiary,
        &token_addr,
        &1_000,
        &1_000,
        &250,
        &1_000,
        &true,
    );
    assert!(!env.events().all().events().is_empty());
    assert_eq!(id, 1);
    assert_eq!(client.schedule_count(), 1);
    assert_eq!(token.balance(&grantor), 99_000);
    assert_eq!(token.balance(&contract_id), 1_000);

    let s = client.get_schedule(&id);
    assert_eq!(s.id, 1);
    assert_eq!(s.grantor, grantor);
    assert_eq!(s.beneficiary, beneficiary);
    assert_eq!(s.total, 1_000);
    assert_eq!(s.claimed, 0);
    assert_eq!(s.start, 1_000);
    assert_eq!(s.cliff, 250);
    assert_eq!(s.duration, 1_000);
    assert!(s.revocable);
    assert!(!s.revoked);
}

#[test]
fn create_validation_errors() {
    let env = Env::default();
    let (_contract_id, client, token_addr, _token, grantor, beneficiary) = setup(&env);

    assert_eq!(
        client.try_create(
            &grantor,
            &beneficiary,
            &token_addr,
            &0,
            &1_000,
            &100,
            &500,
            &true
        ),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        client.try_create(
            &grantor,
            &beneficiary,
            &token_addr,
            &-5,
            &1_000,
            &100,
            &500,
            &true
        ),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        client.try_create(
            &grantor,
            &beneficiary,
            &token_addr,
            &100,
            &1_000,
            &0,
            &0,
            &true
        ),
        Err(Ok(Error::InvalidSchedule))
    );
    assert_eq!(
        client.try_create(
            &grantor,
            &beneficiary,
            &token_addr,
            &100,
            &1_000,
            &600,
            &500,
            &true
        ),
        Err(Ok(Error::InvalidSchedule))
    );
    assert_eq!(
        client.try_create(
            &grantor,
            &beneficiary,
            &token_addr,
            &100,
            &(u64::MAX - 10),
            &0,
            &20,
            &true
        ),
        Err(Ok(Error::InvalidSchedule))
    );
}

#[test]
fn vesting_timeline_before_cliff_at_cliff_mid_and_after_end() {
    let env = Env::default();
    let (contract_id, client, token_addr, token, grantor, beneficiary) = setup(&env);

    // start=1000, cliff=250 (1250), duration=1000 (end=2000), total=1000 (1 token/sec)
    let id = client.create(
        &grantor,
        &beneficiary,
        &token_addr,
        &1_000,
        &1_000,
        &250,
        &1_000,
        &false,
    );

    // Before cliff: 0 vested, claim rejected.
    env.ledger().with_mut(|l| l.timestamp = 1_249);
    assert_eq!(client.vested_amount(&id), 0);
    assert_eq!(client.claimable_amount(&id), 0);
    assert_eq!(client.try_claim(&id), Err(Ok(Error::NothingToClaim)));

    // At cliff: 250 vested and claimable.
    env.ledger().with_mut(|l| l.timestamp = 1_250);
    assert_eq!(client.vested_amount(&id), 250);
    assert_eq!(client.claimable_amount(&id), 250);
    let claimed = client.claim(&id);
    assert!(!env.events().all().events().is_empty());
    assert_eq!(claimed, 250);
    assert_eq!(token.balance(&beneficiary), 250);
    assert_eq!(client.try_claim(&id), Err(Ok(Error::NothingToClaim)));

    // Mid-vesting: timestamp=1500 => 500 vested, 250 more claimable.
    env.ledger().with_mut(|l| l.timestamp = 1_500);
    assert_eq!(client.vested_amount(&id), 500);
    assert_eq!(client.claimable_amount(&id), 250);
    assert_eq!(client.claim(&id), 250);
    assert_eq!(token.balance(&beneficiary), 500);

    // After end: timestamp=5000 => capped at 1000, remaining 500 claimable.
    env.ledger().with_mut(|l| l.timestamp = 5_000);
    assert_eq!(client.vested_amount(&id), 1_000);
    assert_eq!(client.claimable_amount(&id), 500);
    assert_eq!(client.claim(&id), 500);
    assert_eq!(token.balance(&beneficiary), 1_000);
    assert_eq!(token.balance(&contract_id), 0);
    assert_eq!(client.try_claim(&id), Err(Ok(Error::NothingToClaim)));
}

#[test]
fn integer_math_has_no_loss_at_end_or_overflow_on_large_totals() {
    // Odd total divided over 3 seconds: floor at 1s and 2s, exact total at 3s.
    assert_eq!(compute_vested(10, 0, 0, 3, 1), 3);
    assert_eq!(compute_vested(10, 0, 0, 3, 2), 6);
    assert_eq!(compute_vested(10, 0, 0, 3, 3), 10);

    // Huge total near i128::MAX must not overflow intermediate multiplication.
    let huge = i128::MAX - 1;
    assert_eq!(compute_vested(huge, 0, 0, 2, 1), huge / 2);
    assert_eq!(compute_vested(huge, 0, 0, 2, 2), huge);
}

#[test]
fn revoke_before_cliff_refunds_all_and_blocks_claim() {
    let env = Env::default();
    let (contract_id, client, token_addr, token, grantor, beneficiary) = setup(&env);

    let id = client.create(
        &grantor,
        &beneficiary,
        &token_addr,
        &1_000,
        &1_000,
        &300,
        &1_000,
        &true,
    );

    env.ledger().with_mut(|l| l.timestamp = 1_200);
    let refund = client.revoke(&id);
    assert!(!env.events().all().events().is_empty());
    assert_eq!(refund, 1_000);
    assert_eq!(token.balance(&grantor), 100_000);
    assert_eq!(token.balance(&contract_id), 0);

    // Even after end time, beneficiary can claim nothing.
    env.ledger().with_mut(|l| l.timestamp = 3_000);
    assert_eq!(client.vested_amount(&id), 0);
    assert_eq!(client.try_claim(&id), Err(Ok(Error::NothingToClaim)));
    assert_eq!(client.try_revoke(&id), Err(Ok(Error::AlreadyRevoked)));
}

#[test]
fn revoke_at_cliff_keeps_cliff_amount_claimable() {
    let env = Env::default();
    let (contract_id, client, token_addr, token, grantor, beneficiary) = setup(&env);

    let id = client.create(
        &grantor,
        &beneficiary,
        &token_addr,
        &1_000,
        &1_000,
        &250,
        &1_000,
        &true,
    );

    env.ledger().with_mut(|l| l.timestamp = 1_250);
    let refund = client.revoke(&id);
    assert_eq!(refund, 750);
    assert_eq!(token.balance(&grantor), 99_750);
    assert_eq!(token.balance(&contract_id), 250);

    // Even later, only the 250 vested at revoke remains claimable.
    env.ledger().with_mut(|l| l.timestamp = 2_500);
    assert_eq!(client.vested_amount(&id), 250);
    assert_eq!(client.claim(&id), 250);
    assert_eq!(token.balance(&beneficiary), 250);
    assert_eq!(token.balance(&contract_id), 0);
}

#[test]
fn revoke_mid_vesting_respects_prior_claims() {
    let env = Env::default();
    let (contract_id, client, token_addr, token, grantor, beneficiary) = setup(&env);

    let id = client.create(
        &grantor,
        &beneficiary,
        &token_addr,
        &1_000,
        &1_000,
        &200,
        &1_000,
        &true,
    );

    // Claim 300 at t=1300
    env.ledger().with_mut(|l| l.timestamp = 1_300);
    assert_eq!(client.claim(&id), 300);

    // Revoke at t=1600 (600 vested, 400 unvested refunded, 300 still claimable)
    env.ledger().with_mut(|l| l.timestamp = 1_600);
    let refund = client.revoke(&id);
    assert_eq!(refund, 400);
    assert_eq!(token.balance(&grantor), 99_400);
    assert_eq!(token.balance(&contract_id), 300);

    // Beneficiary claims the remaining 300 vested before revocation.
    env.ledger().with_mut(|l| l.timestamp = 3_000);
    assert_eq!(client.claimable_amount(&id), 300);
    assert_eq!(client.claim(&id), 300);
    assert_eq!(token.balance(&beneficiary), 600);
    assert_eq!(token.balance(&contract_id), 0);
}

#[test]
fn revoke_after_end_refunds_zero_and_beneficiary_claims_all() {
    let env = Env::default();
    let (contract_id, client, token_addr, token, grantor, beneficiary) = setup(&env);

    let id = client.create(
        &grantor,
        &beneficiary,
        &token_addr,
        &1_000,
        &1_000,
        &200,
        &1_000,
        &true,
    );

    env.ledger().with_mut(|l| l.timestamp = 2_500);
    let refund = client.revoke(&id);
    assert_eq!(refund, 0);
    assert_eq!(token.balance(&grantor), 99_000);
    assert_eq!(token.balance(&contract_id), 1_000);

    assert_eq!(client.claim(&id), 1_000);
    assert_eq!(token.balance(&beneficiary), 1_000);
    assert_eq!(token.balance(&contract_id), 0);
}

#[test]
fn non_revocable_and_missing_schedule_errors() {
    let env = Env::default();
    let (_contract_id, client, token_addr, _token, grantor, beneficiary) = setup(&env);

    let id = client.create(
        &grantor,
        &beneficiary,
        &token_addr,
        &1_000,
        &1_000,
        &0,
        &1_000,
        &false,
    );
    assert_eq!(client.try_revoke(&id), Err(Ok(Error::NotRevocable)));

    assert_eq!(
        client.try_get_schedule(&99),
        Err(Ok(Error::ScheduleNotFound))
    );
    assert_eq!(
        client.try_vested_amount(&99),
        Err(Ok(Error::ScheduleNotFound))
    );
    assert_eq!(
        client.try_claimable_amount(&99),
        Err(Ok(Error::ScheduleNotFound))
    );
    assert_eq!(client.try_claim(&99), Err(Ok(Error::ScheduleNotFound)));
    assert_eq!(client.try_revoke(&99), Err(Ok(Error::ScheduleNotFound)));
}

#[test]
fn requires_expected_authorization() {
    let env = Env::default();
    let (_contract_id, client, token_addr, _token, grantor, beneficiary) = setup(&env);

    let id = client.create(
        &grantor,
        &beneficiary,
        &token_addr,
        &1_000,
        &1_000,
        &0,
        &1_000,
        &true,
    );
    assert!(env.auths().iter().any(|(addr, _)| addr == &grantor));

    env.ledger().with_mut(|l| l.timestamp = 1_500);
    client.claim(&id);
    assert!(env.auths().iter().any(|(addr, _)| addr == &beneficiary));

    client.revoke(&id);
    assert!(env.auths().iter().any(|(addr, _)| addr == &grantor));
}
