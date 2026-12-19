use stellar_tags_federation::{Error, FederationClient};
use wiremock::matchers::{method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

const TEST_ACCOUNT: &str = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

#[tokio::test]
async fn resolve_tag_found_with_memo() {
    let server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/federation"))
        .and(query_param("q", "alice*stellartags.xyz"))
        .and(query_param("type", "name"))
        .respond_with(ResponseTemplate::new(200).set_body_raw(
            format!(
                r#"{{"stellar_address":"alice*stellartags.xyz","account_id":"{TEST_ACCOUNT}","memo_type":"text","memo":"inv-42"}}"#
            ),
            "application/json",
        ))
        .expect(1)
        .mount(&server)
        .await;

    let client = FederationClient::new(server.uri()).expect("client");
    let record = client
        .resolve_tag("alice*stellartags.xyz")
        .await
        .expect("resolved");

    assert_eq!(record.stellar_address, "alice*stellartags.xyz");
    assert_eq!(record.account_id, TEST_ACCOUNT);
    assert_eq!(record.memo_type.as_deref(), Some("text"));
    assert_eq!(record.memo.as_deref(), Some("inv-42"));
}

#[tokio::test]
async fn resolve_tag_404_not_found() {
    let server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/federation"))
        .and(query_param("q", "nobody*stellartags.xyz"))
        .and(query_param("type", "name"))
        .respond_with(ResponseTemplate::new(404).set_body_raw(
            r#"{"success":false,"error":{"code":"NOT_FOUND","message":"Name tag not found"},"correlation_id":"c-404"}"#,
            "application/json",
        ))
        .expect(1)
        .mount(&server)
        .await;

    let client = FederationClient::new(server.uri()).expect("client");
    let err = client
        .resolve_tag("nobody*stellartags.xyz")
        .await
        .expect_err("expected 404");

    assert!(err.is_not_found());
    match err {
        Error::NotFound { resource, message } => {
            assert_eq!(resource, "nobody*stellartags.xyz");
            assert_eq!(message, "Name tag not found");
        }
        other => panic!("expected Error::NotFound, got {other:?}"),
    }
}

#[tokio::test]
async fn resolve_tag_5xx_server_error() {
    let server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/federation"))
        .and(query_param("q", "alice*stellartags.xyz"))
        .and(query_param("type", "name"))
        .respond_with(ResponseTemplate::new(503).set_body_raw(
            r#"{"success":false,"error":{"code":"SERVICE_UNAVAILABLE","message":"Database unreachable"},"correlation_id":"c-503","reference_id":"ref-99"}"#,
            "application/json",
        ))
        .expect(1)
        .mount(&server)
        .await;

    let client = FederationClient::new(server.uri()).expect("client");
    let err = client
        .resolve_tag("alice*stellartags.xyz")
        .await
        .expect_err("expected 503");

    assert!(err.is_server_error());
    match err {
        Error::Api {
            status,
            code,
            message,
            correlation_id,
            reference_id,
            ..
        } => {
            assert_eq!(status, 503);
            assert_eq!(code.as_deref(), Some("SERVICE_UNAVAILABLE"));
            assert_eq!(message, "Database unreachable");
            assert_eq!(correlation_id.as_deref(), Some("c-503"));
            assert_eq!(reference_id.as_deref(), Some("ref-99"));
        }
        other => panic!("expected Error::Api, got {other:?}"),
    }
}

#[tokio::test]
async fn resolve_account_id_found() {
    let server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/federation"))
        .and(query_param("q", TEST_ACCOUNT))
        .and(query_param("type", "id"))
        .respond_with(ResponseTemplate::new(200).set_body_raw(
            format!(
                r#"{{"stellar_address":"alice*stellartags.xyz","account_id":"{TEST_ACCOUNT}"}}"#
            ),
            "application/json",
        ))
        .expect(1)
        .mount(&server)
        .await;

    let client = FederationClient::new(server.uri()).expect("client");
    let record = client
        .resolve_account_id(TEST_ACCOUNT)
        .await
        .expect("resolved");

    assert_eq!(record.stellar_address, "alice*stellartags.xyz");
    assert_eq!(record.account_id, TEST_ACCOUNT);
    assert_eq!(record.memo_type, None);
    assert_eq!(record.memo, None);
}

#[tokio::test]
async fn lookup_address_found_and_404_and_5xx() {
    let server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/lookup"))
        .and(query_param("address", TEST_ACCOUNT))
        .respond_with(ResponseTemplate::new(200).set_body_raw(
            format!(r#"{{"username":"alice*stellartags.xyz","address":"{TEST_ACCOUNT}"}}"#),
            "application/json",
        ))
        .expect(1)
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/lookup"))
        .and(query_param("address", "GUNKNOWN"))
        .respond_with(ResponseTemplate::new(404).set_body_raw(
            r#"{"success":false,"error":{"code":"NOT_FOUND","message":"Username not found for this address"}}"#,
            "application/json",
        ))
        .expect(1)
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/lookup"))
        .and(query_param("address", "GBROKEN"))
        .respond_with(ResponseTemplate::new(500).set_body_raw(
            r#"{"success":false,"error":{"code":"INTERNAL_ERROR","message":"Internal server error"}}"#,
            "application/json",
        ))
        .expect(1)
        .mount(&server)
        .await;

    let client = FederationClient::new(server.uri()).expect("client");

    let found = client
        .lookup_address(TEST_ACCOUNT)
        .await
        .expect("found lookup");
    assert_eq!(found.username, "alice*stellartags.xyz");
    assert_eq!(found.address, TEST_ACCOUNT);

    let not_found = client
        .lookup_address("GUNKNOWN")
        .await
        .expect_err("expected 404");
    assert!(not_found.is_not_found());

    let server_err = client
        .lookup_address("GBROKEN")
        .await
        .expect_err("expected 500");
    assert!(server_err.is_server_error());
}

#[tokio::test]
async fn discover_federation_server_from_stellar_toml() {
    let server = MockServer::start().await;

    let toml_body = r#"
VERSION="2.0.0"
FEDERATION_SERVER="https://stellar-tags.onrender.com/federation"
NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
"#;

    Mock::given(method("GET"))
        .and(path("/.well-known/stellar.toml"))
        .respond_with(ResponseTemplate::new(200).set_body_raw(toml_body, "text/plain"))
        .expect(1)
        .mount(&server)
        .await;

    let client = FederationClient::new(server.uri()).expect("client");
    let fed_url = client
        .discover_federation_server(&server.uri())
        .await
        .expect("discovered federation server");

    assert_eq!(fed_url, "https://stellar-tags.onrender.com/federation");
}

#[tokio::test]
async fn discover_federation_server_missing_field_and_404() {
    let server_missing = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/.well-known/stellar.toml"))
        .respond_with(ResponseTemplate::new(200).set_body_raw("VERSION=\"2.0.0\"\n", "text/plain"))
        .mount(&server_missing)
        .await;

    let client = FederationClient::new(server_missing.uri()).expect("client");
    let err = client
        .discover_federation_server(&server_missing.uri())
        .await
        .expect_err("expected missing field error");
    assert!(matches!(err, Error::MissingFederationServer));

    let server_404 = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/.well-known/stellar.toml"))
        .respond_with(ResponseTemplate::new(404))
        .mount(&server_404)
        .await;

    let err = client
        .discover_federation_server(&server_404.uri())
        .await
        .expect_err("expected 404");
    assert!(err.is_not_found());
}
