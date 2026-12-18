#![cfg(test)]

extern crate std;

use super::*;
use soroban_sdk::testutils::{
    Address as _, Events as _, Ledger as _, LedgerInfo, MockAuth, MockAuthInvoke,
};
use soroban_sdk::{symbol_short, Address, Env, IntoVal, String, Symbol, TryIntoVal};

struct Fixture {
    env: Env,
    alice: Address,
    bob: Address,
    id: Address,
    client: TagRegistryClient<'static>,
}

impl Fixture {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let alice = Address::generate(&env);
        let bob = Address::generate(&env);
        let id = env.register_contract(None, TagRegistry);
        let client = TagRegistryClient::new(&env, &id);
        client.initialize(&admin, &10, &5);
        Self {
            env,
            alice,
            bob,
            id,
            client,
        }
    }

    fn tag(&self, value: &str) -> String {
        String::from_str(&self.env, value)
    }
}

fn set_sequence(env: &Env, sequence_number: u32) {
    env.ledger().set(LedgerInfo {
        timestamp: env.ledger().timestamp(),
        protocol_version: env.ledger().protocol_version(),
        sequence_number,
        network_id: env.ledger().network_id().into(),
        base_reserve: 100,
        min_temp_entry_ttl: 16,
        min_persistent_entry_ttl: 4096,
        max_entry_ttl: 6_312_000,
    });
}

#[test]
fn accepts_only_lowercase_tag_format() {
    let f = Fixture::new();
    f.client.register(&f.alice, &f.tag("a1_b-c"));
    for invalid in [
        "ab",
        "Alic",
        "alice!",
        "has space",
        "abcdefghijklmnopqrstuvwxyz1234567",
    ] {
        assert!(f.client.try_register(&f.alice, &f.tag(invalid)).is_err());
    }
}

#[test]
fn rejects_duplicate_and_tracks_reverse_lookup() {
    let f = Fixture::new();
    let tag = f.tag("alice");
    f.client.register(&f.alice, &tag);
    assert!(f.client.try_register(&f.bob, &tag).is_err());
    assert_eq!(f.client.resolve(&tag), Some(f.alice.clone()));
    assert_eq!(f.client.reverse(&f.alice), soroban_sdk::vec![&f.env, tag]);
}

#[test]
#[ignore = "Soroban require_auth failures abort the native test host instead of returning a catchable invocation error"]
fn transfer_requires_the_current_owner_authentication() {
    let f = Fixture::new();
    let tag = f.tag("alice");
    f.client.register(&f.alice, &tag);
    f.env.mock_auths(&[MockAuth {
        address: &f.bob,
        invoke: &MockAuthInvoke {
            contract: &f.id,
            fn_name: "transfer",
            args: (tag.clone(), f.bob.clone()).into_val(&f.env),
            sub_invokes: &[],
        },
    }]);
    assert!(f.client.try_transfer(&tag, &f.bob).is_err());
}

#[test]
fn tag_can_be_reregistered_only_after_expiry_and_grace() {
    let f = Fixture::new();
    let tag = f.tag("alice");
    f.client.register(&f.alice, &tag);
    let expiry = f.env.ledger().sequence() + 10;

    set_sequence(&f.env, expiry + 5);
    assert_eq!(f.client.resolve(&tag), Some(f.alice.clone()));
    assert!(f.client.try_register(&f.bob, &tag).is_err());

    set_sequence(&f.env, expiry + 6);
    f.client.register(&f.bob, &tag);
    assert_eq!(f.client.resolve(&tag), Some(f.bob.clone()));
    assert!(f.client.reverse(&f.alice).is_empty());
}

#[test]
fn reserved_tags_cannot_be_registered_until_unreserved() {
    let f = Fixture::new();
    let tag = f.tag("admin");
    f.client.reserve(&tag);
    assert_eq!(f.client.resolve(&tag), None);
    assert!(f.client.try_register(&f.alice, &tag).is_err());
    f.client.unreserve(&tag);
    f.client.register(&f.alice, &tag);
    assert_eq!(f.client.resolve(&tag), Some(f.alice.clone()));
}

#[test]
fn owners_are_limited_to_five_tags_and_can_renew() {
    let f = Fixture::new();
    for name in ["one1", "two2", "three", "four", "five"] {
        f.client.register(&f.alice, &f.tag(name));
    }
    assert!(f.client.try_register(&f.alice, &f.tag("sixxx")).is_err());
    let renewed = f.tag("one1");
    f.client.renew(&renewed);
    assert_eq!(f.client.reverse(&f.alice).len(), 5);
}

#[test]
fn publishes_register_transfer_renew_and_release_events() {
    let f = Fixture::new();
    let tag = f.tag("alice");
    // soroban-sdk 22+ only keeps the latest invocation's events, so collect
    // them after each call.
    let names_of_last_call = |f: &Fixture| -> std::vec::Vec<Symbol> {
        all_events(&f.env)
            .iter()
            .map(|(_, topics, _)| topics.get(0).unwrap().try_into_val(&f.env).unwrap())
            .collect()
    };
    let mut event_names: std::vec::Vec<Symbol> = std::vec::Vec::new();
    f.client.register(&f.alice, &tag);
    event_names.extend(names_of_last_call(&f));
    f.client.transfer(&tag, &f.bob);
    event_names.extend(names_of_last_call(&f));
    f.client.renew(&tag);
    event_names.extend(names_of_last_call(&f));
    f.client.release(&tag);
    event_names.extend(names_of_last_call(&f));
    assert!(event_names.contains(&symbol_short!("register")));
    assert!(event_names.contains(&symbol_short!("transfer")));
    assert!(event_names.contains(&symbol_short!("renew")));
    assert!(event_names.contains(&symbol_short!("release")));
}

/// soroban-sdk 23+ hands test events back as XDR. Rebuild the
/// `(contract, topics, data)` tuples these tests were written against.
fn all_events(
    env: &soroban_sdk::Env,
) -> soroban_sdk::Vec<(
    soroban_sdk::Address,
    soroban_sdk::Vec<soroban_sdk::Val>,
    soroban_sdk::Val,
)> {
    use soroban_sdk::{xdr, Address, TryFromVal, Val, Vec};
    let mut out = Vec::new(env);
    for event in env.events().all().events() {
        let xdr::ContractEventBody::V0(body) = &event.body;
        let contract = event.contract_id.clone().expect("contract event");
        let address = Address::try_from_val(env, &xdr::ScAddress::Contract(contract)).unwrap();
        let mut topics = Vec::new(env);
        for topic in &body.topics {
            topics.push_back(Val::try_from_val(env, topic).unwrap());
        }
        out.push_back((address, topics, Val::try_from_val(env, &body.data).unwrap()));
    }
    out
}
