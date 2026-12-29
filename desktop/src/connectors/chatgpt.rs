//! Sign in with ChatGPT for an open-source local client. OAuth is a separate
//! connection, never a bearer token for an arbitrary server or a Codex login file.
use super::{
    Error, Result,
    http::Http,
    profile::{self, Registration},
    random,
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header};
use reqwest::Url;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::PathBuf,
    time::{Duration, Instant},
};

const ISSUER: &str = "https://auth.openai.com";
const AUTHORIZE: &str = "https://auth.openai.com/api/accounts/authorize";
const TOKEN: &str = "https://auth.openai.com/api/accounts/oauth/token";
const KEYS: &str = "https://auth.openai.com/.well-known/jwks.json";
const REVOKE: &str = "https://auth.openai.com/api/accounts/oauth/revoke";
const RESOURCE: &str = "https://api.openai.com/v1";
const DYNAMIC: &str = "dynamic_agent_client";
const PERMISSION: &str = "chatgpt.tokens.use.direct";
const SCOPE: &str = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const LIMIT: usize = 262144;

struct Attempt {
    state: String,
    nonce: String,
    verifier: String,
    redirect: String,
    registration: Option<Registration>,
    since: Instant,
}
struct Account {
    id: String,
    slot: usize,
    email: Option<String>,
    client: String,
    token: Token,
    welcome: bool,
    models: Vec<String>,
}
struct Token {
    access: String,
    refresh: Option<String>,
    direct: bool,
    expires: Instant,
}
#[derive(Deserialize)]
struct Claims {
    sub: String,
    nonce: String,
    azp: Option<String>,
    email: Option<String>,
}

pub struct Login {
    root: Option<PathBuf>,
    pending: Option<Attempt>,
    account: Option<Account>,
    result: Option<Error>,
}

fn digest(data: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(data.as_bytes()))
}

fn required<'a>(data: &'a Value, key: &str) -> Result<&'a str> {
    data[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or(Error::Identity)
}

fn identity(keys: &Value, jwt: &str, client: &str, nonce: &str) -> Result<Claims> {
    let header = decode_header(jwt).map_err(|_| Error::Identity)?;
    if header.alg != Algorithm::RS256 {
        return Err(Error::Identity);
    }
    let kid = header.kid.ok_or(Error::Identity)?;
    let jwk = keys["keys"]
        .as_array()
        .and_then(|v| {
            v.iter().find(|k| {
                k["kid"] == kid
                    && k["kty"] == "RSA"
                    && (k["use"].is_null() || k["use"] == "sig")
                    && (k["alg"].is_null() || k["alg"] == "RS256")
            })
        })
        .ok_or(Error::Identity)?;
    let public = DecodingKey::from_rsa_components(required(jwk, "n")?, required(jwk, "e")?)
        .map_err(|_| Error::Identity)?;
    let mut validation = Validation::new(Algorithm::RS256);
    validation.set_required_spec_claims(&["iss", "aud", "exp", "sub"]);
    validation.set_issuer(&[ISSUER]);
    validation.set_audience(&[client]);
    validation.validate_nbf = true;
    validation.leeway = 0;
    let claims = decode::<Claims>(jwt, &public, &validation)
        .map_err(|_| Error::Identity)?
        .claims;
    if claims.nonce != nonce
        || claims.sub.is_empty()
        || claims.azp.as_deref().is_some_and(|s| s != client)
    {
        return Err(Error::Identity);
    }
    Ok(claims)
}

impl Token {
    fn read(data: &Value, previous: Option<&Self>) -> Result<Self> {
        if !required(data, "token_type")?.eq_ignore_ascii_case("Bearer") {
            return Err(Error::Identity);
        }
        let lifetime = data["expires_in"]
            .as_u64()
            .filter(|n| *n > 0 && *n <= 86400)
            .ok_or(Error::Identity)?;
        let direct = match data.get("scope") {
            Some(s) => s
                .as_str()
                .ok_or(Error::Identity)?
                .split_whitespace()
                .any(|k| k == PERMISSION),
            None => previous.is_some_and(|p| p.direct),
        };
        Ok(Self {
            access: required(data, "access_token")?.into(),
            refresh: data["refresh_token"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(str::to_owned),
            direct,
            expires: Instant::now() + Duration::from_secs(lifetime),
        })
    }
}

impl Login {
    pub fn new(root: Option<PathBuf>) -> Self {
        Self {
            root,
            pending: None,
            account: None,
            result: None,
        }
    }

    pub fn status(&mut self) -> Result<Value> {
        if self
            .pending
            .as_ref()
            .is_some_and(|a| a.since.elapsed() > Duration::from_secs(300))
        {
            self.pending = None;
            self.result = Some(Error::Timeout);
        }
        let account = self.account.as_ref().map(|a| {
            json!({"id":a.id,"slot":a.slot,
            "email":a.email,"enabled":a.token.direct,"welcome":a.welcome})
        });
        Ok(
            json!({"profiles":profile::count(self.root.as_deref())?,"active":account,
            "pending":self.pending.is_some(),"error":self.result}),
        )
    }

    pub fn cancel(&mut self) {
        self.pending = None;
        self.result = None
    }

    pub fn begin(&mut self, origin: &str, slot: usize) -> Result<String> {
        if self
            .account
            .as_ref()
            .is_some_and(|a| a.token.direct || slot != a.slot)
        {
            return Err(Error::Busy);
        }
        let (host, registration) =
            profile::update(self.root.as_deref().ok_or(Error::Storage)?, |p| {
                let account = if slot == 0 {
                    None
                } else {
                    Some(p.accounts.get(slot - 1).ok_or(Error::Invalid)?.clone())
                };
                Ok((p.host.clone(), account))
            })?;
        let attempt = Attempt {
            state: random()?,
            nonce: random()?,
            verifier: random()?,
            redirect: format!("{origin}/auth/callback"),
            registration,
            since: Instant::now(),
        };
        let mut url = Url::parse(AUTHORIZE).map_err(|_| Error::Invalid)?;
        let id = attempt.registration.as_ref().map_or(DYNAMIC, |r| &r.client);
        url.query_pairs_mut()
            .append_pair("client_id", id)
            .append_pair("ext_agent_host_id", &host)
            .append_pair("response_type", "code")
            .append_pair("redirect_uri", &attempt.redirect)
            .append_pair("resource", RESOURCE)
            .append_pair("scope", SCOPE)
            .append_pair("state", &attempt.state)
            .append_pair("nonce", &attempt.nonce)
            .append_pair("code_challenge_method", "S256")
            .append_pair("code_challenge", &digest(&attempt.verifier));
        if attempt.registration.is_none() {
            url.query_pairs_mut()
                .append_pair("agent_name_hint", "Cueproof");
        }
        self.pending = Some(attempt);
        self.result = None;
        Ok(url.to_string())
    }

    pub async fn callback(&mut self, http: &Http, query: &str) -> Result<()> {
        let mut params = HashMap::new();
        for (k, v) in url::form_urlencoded::parse(query.as_bytes()) {
            if params.insert(k.to_string(), v.to_string()).is_some() {
                return Err(Error::Identity);
            }
        }
        let Some(attempt) = self.pending.as_ref() else {
            return Err(Error::SignIn);
        };
        if params.get("state") != Some(&attempt.state) {
            return Err(Error::Identity);
        }
        let attempt = self.pending.take().ok_or(Error::SignIn)?;
        let result = self.finish(http, attempt, params).await;
        self.result = result.as_ref().err().copied();
        result
    }

    async fn finish(
        &mut self,
        http: &Http,
        attempt: Attempt,
        params: HashMap<String, String>,
    ) -> Result<()> {
        if attempt.since.elapsed() > Duration::from_secs(300) {
            return Err(Error::Timeout);
        }
        if params.get("iss").is_some_and(|s| s != ISSUER) {
            return Err(Error::Identity);
        }
        if params.contains_key("error") {
            return Err(Error::Denied);
        }
        let code = params
            .get("code")
            .filter(|s| !s.is_empty())
            .ok_or(Error::Identity)?;
        let client = match (&attempt.registration, params.get("client_id")) {
            (Some(r), Some(value)) if r.client != *value => return Err(Error::Identity),
            (Some(r), _) => r.client.clone(),
            (None, Some(value)) if !value.is_empty() && value != DYNAMIC && value.len() <= 512 => {
                value.clone()
            }
            _ => return Err(Error::Identity),
        };
        let data = http
            .json(
                http.client.post(TOKEN).form(&[
                    ("grant_type", "authorization_code"),
                    ("client_id", &client),
                    ("code", code),
                    ("code_verifier", &attempt.verifier),
                    ("redirect_uri", &attempt.redirect),
                    ("resource", RESOURCE),
                ]),
                LIMIT,
            )
            .await?;
        let keys = http.json(http.client.get(KEYS), LIMIT).await?;
        let claims = identity(&keys, required(&data, "id_token")?, &client, &attempt.nonce)?;
        let subject = digest(&claims.sub);
        if attempt
            .registration
            .as_ref()
            .is_some_and(|r| r.subject != subject)
        {
            return Err(Error::Identity);
        }
        let token = Token::read(&data, None)?;
        let (slot, welcome) = profile::update(self.root.as_deref().ok_or(Error::Storage)?, |p| {
            if let Some(i) = p.accounts.iter().position(|a| a.client == client) {
                let r = &p.accounts[i];
                if r.subject != subject {
                    return Err(Error::Identity);
                }
                return Ok((i + 1, token.direct && !r.welcomed));
            }
            p.accounts.push(Registration {
                client: client.clone(),
                subject,
                welcomed: false,
            });
            Ok((p.accounts.len(), token.direct))
        })?;
        self.account = Some(Account {
            id: random()?,
            slot,
            client,
            email: claims.email,
            token,
            welcome,
            models: Vec::new(),
        });
        Ok(())
    }

    pub fn set_models(&mut self, id: &str, catalog: &[Value]) -> Result<()> {
        let account = self
            .account
            .as_mut()
            .filter(|a| a.id == id)
            .ok_or(Error::SignIn)?;
        account.models = catalog
            .iter()
            .filter_map(|v| v["id"].as_str().map(str::to_owned))
            .collect();
        Ok(())
    }

    pub fn check_model(&self, id: &str, model: &str) -> Result<()> {
        let account = self
            .account
            .as_ref()
            .filter(|a| a.id == id)
            .ok_or(Error::SignIn)?;
        if !account.models.iter().any(|m| m == model) {
            return Err(Error::Model);
        }
        Ok(())
    }

    pub fn acknowledge(&mut self, id: &str) -> Result<()> {
        let a = self
            .account
            .as_mut()
            .filter(|a| a.id == id)
            .ok_or(Error::SignIn)?;
        if !a.token.direct {
            return Err(Error::Permission);
        }
        if a.welcome {
            profile::update(self.root.as_deref().ok_or(Error::Storage)?, |p| {
                let r = p
                    .accounts
                    .get_mut(a.slot - 1)
                    .filter(|r| r.client == a.client)
                    .ok_or(Error::Identity)?;
                r.welcomed = true;
                Ok(())
            })?;
            a.welcome = false;
        }
        Ok(())
    }

    pub async fn access(&mut self, http: &Http, account: &str) -> Result<String> {
        let a = self
            .account
            .as_mut()
            .filter(|a| a.id == account)
            .ok_or(Error::SignIn)?;
        if !a.token.direct || a.welcome {
            return Err(Error::Permission);
        }
        if a.token.expires.saturating_duration_since(Instant::now()) < Duration::from_secs(60) {
            let Some(refresh) = a.token.refresh.as_deref() else {
                self.account = None;
                return Err(Error::SignIn);
            };
            let response = http
                .json(
                    http.client.post(TOKEN).form(&[
                        ("grant_type", "refresh_token"),
                        ("client_id", &a.client),
                        ("refresh_token", refresh),
                        ("resource", RESOURCE),
                    ]),
                    LIMIT,
                )
                .await;
            let next = match response {
                Ok(data) => Token::read(&data, Some(&a.token))?,
                Err(Error::SignIn | Error::Key) => {
                    self.account = None;
                    return Err(Error::SignIn);
                }
                Err(other) => return Err(other),
            };
            a.token = next;
            if !a.token.direct {
                return Err(Error::Permission);
            }
        }
        Ok(a.token.access.clone())
    }

    pub async fn disconnect(&mut self, http: &Http, id: &str) -> Result<()> {
        if !self.account.as_ref().is_some_and(|a| a.id == id) {
            return Err(Error::SignIn);
        }
        self.cancel();
        let a = self.account.take().ok_or(Error::SignIn)?;
        if let Some(token) = a.token.refresh {
            let request = || {
                http.client
                    .post(REVOKE)
                    .timeout(Duration::from_secs(8))
                    .form(&[
                        ("client_id", a.client.as_str()),
                        ("token", token.as_str()),
                        ("token_type_hint", "refresh_token"),
                    ])
            };
            let mut result = http.send(request(), LIMIT).await;
            if matches!(
                result,
                Err(Error::Network | Error::Timeout | Error::Unavailable)
            ) {
                tokio::time::sleep(Duration::from_millis(650)).await;
                result = http.send(request(), LIMIT).await;
            }
            result.map_err(|_| Error::Revoke)?;
        }
        Ok(())
    }
}
#[cfg(test)]
#[path = "login_tests.rs"]
mod tests;
