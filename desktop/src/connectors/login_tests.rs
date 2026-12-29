//! The test identity is a synthetic vector signed by a throwaway test key.
//! The verification keys here never enter a packaged application.
use super::*;
use std::{
    fs,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};

const ROOT: &str = "http://127.0.0.1:32776";
fn path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../target/connectors")
        .join(format!("session-{}", random().unwrap()))
}
fn fixture() -> Value {
    serde_json::from_str(include_str!("identity-test.json")).unwrap()
}
fn params(url: String) -> HashMap<String, String> {
    Url::parse(&url)
        .unwrap()
        .query_pairs()
        .into_owned()
        .collect()
}
fn query(attempt: &Attempt) -> String {
    format!(
        "state={}&client_id=fixture-client&code=only-a-test&iss={ISSUER}",
        attempt.state
    )
}
fn mock_calls(allowed: bool) -> (Http, Arc<AtomicUsize>) {
    let mut http = Http::new().unwrap();
    let refresh = Arc::new(AtomicUsize::new(0));
    let count = refresh.clone();
    http.stub = Some(Arc::new(move |r| {
        let data = fixture();
        if r.url().as_str() == KEYS {
            return Ok(json!({"keys":data["keys"]}).to_string().into_bytes());
        }
        let fields: HashMap<String, String> =
            url::form_urlencoded::parse(r.body().unwrap().as_bytes().unwrap())
                .into_owned()
                .collect();
        assert_eq!(fields["client_id"], "fixture-client");
        if r.url().as_str() == REVOKE {
            assert_eq!(fields["token_type_hint"], "refresh_token");
            assert_eq!(
                fields["token"],
                if count.load(Ordering::Relaxed) > 0 {
                    "after-refresh"
                } else {
                    "test-refresh"
                }
            );
            return Ok(vec![]);
        }
        assert_eq!(r.url().as_str(), TOKEN);
        assert_eq!(fields["resource"], RESOURCE);
        if fields["grant_type"] == "refresh_token" {
            assert_eq!(fields["refresh_token"], "test-refresh");
            count.fetch_add(1, Ordering::Relaxed);
            return Ok(
                json!({"access_token":"renewed","refresh_token":"after-refresh",
                "token_type":"Bearer","expires_in":3600,"scope":SCOPE})
                .to_string()
                .into_bytes(),
            );
        }
        assert_eq!(fields["grant_type"], "authorization_code");
        assert_eq!(fields["redirect_uri"], format!("{ROOT}/auth/callback"));
        assert_eq!(fields["code"], "only-a-test");
        assert_eq!(fields["code_verifier"].len(), 43);
        Ok(json!({"id_token":data["identity"],"access_token":"fake-access","refresh_token":"test-refresh",
            "expires_in":3600,"token_type":"Bearer","scope":if allowed{SCOPE}else{"openid"}}).to_string().into_bytes())
    }));
    (http, refresh)
}

#[tokio::test]
async fn sign_in_reconnect_expiry_and_disconnect_do_not_mix_credentials() {
    let dir = path();
    let mut login = Login::new(Some(dir.clone()));
    let (http, count) = mock_calls(true);
    assert_eq!(login.status().unwrap()["profiles"], 0);
    assert!(!dir.exists());
    let first = params(login.begin(ROOT, 0).unwrap());
    assert_eq!(first["client_id"], DYNAMIC);
    assert_eq!(first["agent_name_hint"], "Cueproof");
    assert_eq!(first["scope"], SCOPE);
    assert_eq!(first["code_challenge_method"], "S256");
    let pending = login.pending.as_mut().unwrap();
    assert_eq!(digest(&pending.verifier), first["code_challenge"]);
    pending.nonce = "local-nonce".to_owned();
    let callback = query(pending);
    assert_eq!(
        login.callback(&http, "state=wrong&code=no").await,
        Err(Error::Identity)
    );
    assert_eq!(
        login.callback(&http, &format!("{callback}&code=no")).await,
        Err(Error::Identity)
    );
    login.callback(&http, &callback).await.unwrap();
    assert_eq!(login.callback(&http, &callback).await, Err(Error::SignIn));
    let status = login.status().unwrap();
    assert_eq!(status["profiles"], 1);
    assert_eq!(status["active"]["enabled"], true);
    assert_eq!(status["active"]["welcome"], true);
    let id = status["active"]["id"].as_str().unwrap();
    assert_eq!(login.access(&http, id).await, Err(Error::Permission));
    assert_eq!(login.acknowledge("wrong"), Err(Error::SignIn));
    login.acknowledge(id).unwrap();
    assert_eq!(login.check_model(id, "visible"), Err(Error::Model));
    login.set_models(id, &[json!({"id":"visible"})]).unwrap();
    login.check_model(id, "visible").unwrap();
    assert_eq!(login.check_model("other", "visible"), Err(Error::SignIn));
    assert_eq!(login.access(&http, "other").await, Err(Error::SignIn));
    assert_eq!(login.access(&http, id).await.unwrap(), "fake-access");
    login.account.as_mut().unwrap().token.expires = Instant::now();
    for _ in 0..2 {
        assert_eq!(login.access(&http, id).await.unwrap(), "renewed")
    }
    assert_eq!(count.load(Ordering::Relaxed), 1);
    assert_eq!(login.disconnect(&http, "other").await, Err(Error::SignIn));
    login.disconnect(&http, id).await.unwrap();
    assert_eq!(login.access(&http, id).await, Err(Error::SignIn));
    let file = fs::read_to_string(dir.join("chatgpt.json")).unwrap();
    for secret in [
        "fake-access",
        "test-refresh",
        "renewed",
        "after-refresh",
        "unit@example.invalid",
        "fixture-user",
        "local-nonce",
        id,
    ] {
        assert!(!file.contains(secret));
    }
    let mut retry = Login::new(Some(dir.clone()));
    let second = params(retry.begin(ROOT, 1).unwrap());
    assert_eq!(second["ext_agent_host_id"], first["ext_agent_host_id"]);
    assert_eq!(second["client_id"], "fixture-client");
    assert!(!second.contains_key("agent_name_hint"));
    for key in ["state", "nonce", "code_challenge"] {
        assert_ne!(first[key], second[key])
    }
    let pending = retry.pending.as_mut().unwrap();
    pending.nonce = "local-nonce".into();
    let q = query(pending);
    retry.callback(&http, &q).await.unwrap();
    assert_eq!(retry.status().unwrap()["active"]["welcome"], false);
    assert_eq!(retry.access(&http, id).await, Err(Error::SignIn));
    fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn permission_denial_cancel_and_session_validation() {
    let dir = path();
    let mut login = Login::new(Some(dir.clone()));
    let (http, _) = mock_calls(false);
    login.begin(ROOT, 0).unwrap();
    let q = query(login.pending.as_ref().unwrap());
    login.cancel();
    assert_eq!(login.callback(&http, &q).await, Err(Error::SignIn));
    login.begin(ROOT, 0).unwrap();
    let attempt = login.pending.as_mut().unwrap();
    let denied = format!("state={}&error=access_denied", attempt.state);
    assert_eq!(login.callback(&http, &denied).await, Err(Error::Denied));
    assert_eq!(login.status().unwrap()["profiles"], 0);
    login.begin(ROOT, 0).unwrap();
    let q = query(login.pending.as_ref().unwrap());
    assert_eq!(login.callback(&http, &q).await, Err(Error::Identity));
    assert!(login.account.is_none());
    login.begin(ROOT, 0).unwrap();
    let pending = login.pending.as_mut().unwrap();
    pending.nonce = "local-nonce".into();
    let q = query(pending);
    login.callback(&http, &q).await.unwrap();
    let id = login.account.as_ref().unwrap().id.clone();
    assert_eq!(login.access(&http, &id).await, Err(Error::Permission));
    assert_eq!(login.begin(ROOT, 0), Err(Error::Busy));
    let retry = params(login.begin(ROOT, 1).unwrap());
    assert_eq!(retry["client_id"], "fixture-client");
    login.cancel();
    login.disconnect(&http, &id).await.unwrap();
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn binds_valid_identity_to_nonce_audience_and_published_key() {
    let mut f = fixture();
    let jwt = f["identity"].as_str().unwrap().to_owned();
    assert!(identity(&f, &jwt, "fixture-client", "local-nonce").is_ok());
    assert!(identity(&f, &jwt, "other-client", "local-nonce").is_err());
    assert!(identity(&f, &jwt, "fixture-client", "another").is_err());
    f["keys"][0]["kid"] = json!("unrelated-key");
    assert!(identity(&f, &jwt, "fixture-client", "local-nonce").is_err());
}
