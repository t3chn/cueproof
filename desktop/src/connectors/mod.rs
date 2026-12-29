//! Optional text review. This module never receives media, file paths, or
//! edits. Network calls are made only for a user-selected connection.
mod chatgpt;
mod codex;
mod http;
mod profile;
mod providers;
mod review;

#[cfg(test)]
mod tests;

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use chatgpt::Login;
use http::Http;
use providers::{Auth, Connection, PRESETS, Target};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{sync::OnceLock, time::Duration};
use tokio::sync::{Mutex, Semaphore};

pub const BODY_LIMIT: usize = 128 * 1024;
type Result<T> = std::result::Result<T, Error>;

#[derive(Serialize, Clone, Copy, Debug, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Error {
    Invalid,
    Busy,
    Address,
    Network,
    Timeout,
    Key,
    Model,
    Quota,
    Denied,
    Unavailable,
    Format,
    Large,
    Long,
    Redirect,
    Storage,
    Identity,
    SignIn,
    Permission,
    Revoke,
    Unsupported,
    Template,
    CodexMissing,
    CodexSignIn,
    CodexVersion,
    CodexFailed,
}

impl Error {
    fn response(status: u16, body: &Value) -> Self {
        // Provider failures may contain part of the input or credentials.
        // Return a closed error vocabulary, never the raw message or URL.
        let code = body["error"]["code"]
            .as_str()
            .or_else(|| body["error"]["type"].as_str())
            .or_else(|| body["error"].as_str())
            .or_else(|| body["code"].as_str())
            .or_else(|| body["response"]["error"]["code"].as_str())
            .unwrap_or("");
        match code {
            "invalid_grant"
            | "invalid_refresh_token"
            | "refresh_token_expired"
            | "refresh_token_invalidated"
            | "refresh_token_reused"
            | "refresh_token_invalid"
            | "token_expired"
            | "subscription_sharing_invalid_user" => Self::SignIn,
            "subscription_sharing_user_not_eligible"
            | "chatpass_v2_scope_not_authorized"
            | "chatpass_v2_invalid_authorization_context" => Self::Permission,
            "subscription_sharing_usage_limit_exceeded"
            | "rate_limit_error"
            | "insufficient_quota" => Self::Quota,
            "subscription_sharing_unsupported_capability"
            | "subscription_sharing_route_not_supported" => Self::Unsupported,
            "model_not_found" => Self::Model,
            _ => match status {
                401 => Self::Key,
                402 | 429 => Self::Quota,
                403 => Self::Denied,
                404 => Self::Model,
                408 | 504 => Self::Timeout,
                413 => Self::Long,
                500..=599 => Self::Unavailable,
                _ => Self::Unsupported,
            },
        }
    }
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (StatusCode::BAD_REQUEST, Json(json!({"error":self}))).into_response()
    }
}

fn random() -> Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| Error::Storage)?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

pub struct Service {
    http: OnceLock<Result<Http>>,
    login: Mutex<Login>,
    gate: Semaphore,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Start {
    slot: usize,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SelectedAccount {
    account: String,
}

fn parse<T: serde::de::DeserializeOwned>(body: &[u8]) -> Result<T> {
    serde_json::from_slice(body).map_err(|_| Error::Invalid)
}

impl Service {
    pub fn new() -> Self {
        Self {
            http: OnceLock::new(),
            login: Mutex::new(Login::new(profile::location())),
            gate: Semaphore::new(1),
        }
    }

    fn client(&self) -> Result<&Http> {
        self.http.get_or_init(Http::new).as_ref().map_err(|e| *e)
    }

    pub async fn callback(&self, query: &str) -> Response {
        let result = async {
            let http = self.client()?;
            let mut login = self.login.try_lock().map_err(|_| Error::Busy)?;
            login.callback(http, query).await
        }
        .await;
        // No reflected parameters, external URLs, profile data or tokens.
        let (status, text) = if result.is_ok() {
            (
                StatusCode::OK,
                "Return to Cueproof. You may close this tab.\nВернитесь в Cueproof. Эту вкладку можно закрыть.",
            )
        } else {
            (
                StatusCode::BAD_REQUEST,
                "Sign-in did not finish. Return to Cueproof.\nВход не завершён. Вернитесь в Cueproof.",
            )
        };
        (status, text).into_response()
    }

    pub async fn call(
        &self,
        action: &str,
        body: &[u8],
        host: &str,
        origin: &str,
    ) -> Result<Json<Value>> {
        if body.len() > BODY_LIMIT {
            return Err(Error::Long);
        }
        let result = match action {
            "providers" => {
                json!({"providers":PRESETS,"batch":review::BATCH,"maxText":review::MAX_TEXT})
            }
            "status" => self.login.lock().await.status()?,
            "begin" => {
                let start: Start = parse(body)?;
                let mut login = self.login.lock().await;
                let url = login.begin(origin, start.slot)?;
                if crate::server::open(&url).is_err() {
                    login.cancel();
                    return Err(Error::SignIn);
                }
                login.status()?
            }
            "cancel" => {
                let mut login = self.login.lock().await;
                login.cancel();
                login.status()?
            }
            "acknowledge" => {
                let mut login = self.login.lock().await;
                let selected: SelectedAccount = parse(body)?;
                login.acknowledge(&selected.account)?;
                login.status()?
            }
            "logout" => {
                let logout: SelectedAccount = parse(body)?;
                let _permit = self.gate.try_acquire().map_err(|_| Error::Busy)?;
                let mut login = self.login.lock().await;
                login.disconnect(self.client()?, &logout.account).await?;
                login.status()?
            }
            "models" => {
                let target = parse::<Connection>(body)?.resolve(host)?;
                let _permit = self.gate.try_acquire().map_err(|_| Error::Busy)?;
                let token = self.access(&target).await?;
                let catalog = self.list(&target, token.as_deref()).await?;
                if target.auth == Auth::Plan {
                    self.login
                        .lock()
                        .await
                        .set_models(&target.account, &catalog)?;
                }
                json!({"models":catalog})
            }
            "review" => {
                let review::Batch {
                    connection,
                    model,
                    language,
                    answer,
                    items,
                } = parse(body)?;
                review::validate(&items)?;
                let target = connection.resolve(host)?;
                if !target.accepts(&model) {
                    return Err(Error::Model);
                }
                let _permit = self.gate.try_acquire().map_err(|_| Error::Busy)?;
                if target.wire == providers::Wire::Codex {
                    let report = codex::review(&model, answer, &items).await?;
                    return Ok(Json(
                        serde_json::to_value(report).map_err(|_| Error::Format)?,
                    ));
                }
                if target.auth == Auth::Plan {
                    self.login
                        .lock()
                        .await
                        .check_model(&target.account, &model)?;
                }
                let token = self.access(&target).await?;
                let http = self.client()?;
                if target.provider == "ollama" {
                    let local = self.list(&target, None).await?;
                    if !local.iter().any(|entry| {
                        entry["id"] == model || entry["id"] == format!("{model}:latest")
                    }) {
                        return Err(Error::Model);
                    }
                    // A remote alias can appear under a local name. Check the
                    // selected model before sending it any subtitle text.
                    let info = http
                        .json(
                            http.client
                                .post(target.suffix("show")?)
                                .timeout(Duration::from_secs(20))
                                .json(&json!({"model":model})),
                            4 * 1024 * 1024,
                        )
                        .await?;
                    providers::local_chat(&info)?;
                }
                let data = review::payload(&target, &model, language, answer, &items);
                let request = target
                    .authorize(http.client.post(target.url(false)?), token.as_deref())?
                    .json(&data);
                let bytes = http.send(request, 2 * 1024 * 1024).await?;
                let report = review::parse(&target, &bytes, items.len())?;
                serde_json::to_value(report).map_err(|_| Error::Format)?
            }
            _ => return Err(Error::Invalid),
        };
        Ok(Json(result))
    }
    async fn access(&self, target: &Target) -> Result<Option<String>> {
        if target.auth != Auth::Plan {
            return Ok(None);
        }
        Ok(Some(
            self.login
                .lock()
                .await
                .access(self.client()?, &target.account)
                .await?,
        ))
    }
    async fn list(&self, target: &Target, token: Option<&str>) -> Result<Vec<Value>> {
        if target.wire == providers::Wire::Codex {
            return codex::catalog().await;
        }
        let http = self.client()?;
        let request = target.authorize(http.client.get(target.url(true)?), token)?;
        let value = http
            .json(request.timeout(Duration::from_secs(20)), 8 * 1024 * 1024)
            .await?;
        target.catalog(&value)
    }
}
