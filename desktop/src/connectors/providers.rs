//! Provider presets are data. A wire protocol controls endpoints, authentication and encoding.
use super::{Error, Result};
use reqwest::{RequestBuilder, Url, header::HeaderValue};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Wire {
    Codex,
    Chat,
    Responses,
    Messages,
    Ollama,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum Auth {
    Bearer,
    XApiKey,
    ApiKey,
    None,
    Plan,
}

#[derive(Serialize)]
pub struct Preset {
    pub id: &'static str,
    name: &'static str,
    pub base: &'static str,
    pub wire: Wire,
    pub auth: Auth,
    local: bool,
}

pub const PRESETS: &[Preset] = &[
    Preset {
        id: "codex",
        name: "Codex CLI",
        base: "",
        wire: Wire::Codex,
        auth: Auth::None,
        local: false,
    },
    Preset {
        id: "chatgpt",
        name: "ChatGPT",
        base: "https://api.openai.com/v1",
        wire: Wire::Responses,
        auth: Auth::Plan,
        local: false,
    },
    Preset {
        id: "gemini",
        name: "Gemini",
        base: "https://generativelanguage.googleapis.com/v1beta/openai",
        wire: Wire::Chat,
        auth: Auth::Bearer,
        local: false,
    },
    Preset {
        id: "openrouter",
        name: "OpenRouter",
        base: "https://openrouter.ai/api/v1",
        wire: Wire::Chat,
        auth: Auth::Bearer,
        local: false,
    },
    Preset {
        id: "openai",
        name: "OpenAI API",
        base: "https://api.openai.com/v1",
        wire: Wire::Responses,
        auth: Auth::Bearer,
        local: false,
    },
    Preset {
        id: "claude",
        name: "Anthropic Claude",
        base: "https://api.anthropic.com/v1",
        wire: Wire::Messages,
        auth: Auth::XApiKey,
        local: false,
    },
    Preset {
        id: "ollama",
        name: "Ollama",
        base: "http://127.0.0.1:11434/api",
        wire: Wire::Ollama,
        auth: Auth::None,
        local: true,
    },
    Preset {
        id: "lmstudio",
        name: "LM Studio",
        base: "http://127.0.0.1:1234/v1",
        wire: Wire::Chat,
        auth: Auth::Bearer,
        local: true,
    },
    Preset {
        id: "custom",
        name: "Custom",
        base: "",
        wire: Wire::Chat,
        auth: Auth::Bearer,
        local: false,
    },
];

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Connection {
    provider: String,
    #[serde(default)]
    base: String,
    #[serde(default)]
    wire: Option<Wire>,
    #[serde(default)]
    auth: Option<Auth>,
    #[serde(default)]
    key: String,
    #[serde(default)]
    pub account: String,
    #[serde(default)]
    structured: bool,
}

pub struct Target {
    pub provider: &'static str,
    pub wire: Wire,
    pub auth: Auth,
    pub structured: bool,
    base: Option<Url>,
    key: String,
    pub account: String,
}

fn endpoint(input: &str, local_only: bool, app_host: &str) -> Result<Url> {
    if !(input.starts_with("https://") || input.starts_with("http://"))
        || input.contains(":///")
        || input.len() > 1500
        || !input.is_ascii()
        || input.contains(['\\', '?', '#', '@'])
        || input.bytes().any(|b| b <= 32 || b == 127)
    {
        return Err(Error::Address);
    }
    let mut url = Url::parse(input).map_err(|_| Error::Address)?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || (local_only && !local)
        || !(url.scheme() == "https" || (local && url.scheme() == "http"))
    {
        return Err(Error::Address);
    }
    if local
        && url
            .port_or_known_default()
            .map(|n| format!("127.0.0.1:{n}") == app_host)
            .unwrap_or(false)
    {
        return Err(Error::Address);
    }
    // Avoid DNS or search-suffix resolution for a localhost HTTP connection.
    if url.host_str() == Some("localhost") {
        url.set_host(Some("127.0.0.1"))
            .map_err(|_| Error::Address)?;
    }
    Ok(url)
}

impl Connection {
    pub fn resolve(self, app_host: &str) -> Result<Target> {
        let preset = PRESETS
            .iter()
            .find(|p| p.id == self.provider)
            .ok_or(Error::Invalid)?;
        // The installed client is never an HTTP format or a custom server.
        if preset.wire == Wire::Codex {
            if !self.key.is_empty()
                || !self.account.is_empty()
                || !self.base.is_empty()
                || self.wire.is_some()
                || self.auth.is_some()
                || self.structured
            {
                return Err(Error::Invalid);
            }
            return Ok(Target {
                provider: preset.id,
                wire: preset.wire,
                auth: Auth::None,
                base: None,
                key: String::new(),
                account: String::new(),
                structured: true,
            });
        }
        if self.wire == Some(Wire::Codex) {
            return Err(Error::Invalid);
        }
        let custom = preset.id == "custom";
        let wire = self.wire.unwrap_or(preset.wire);
        let auth = self.auth.unwrap_or(preset.auth);
        if !custom && (auth != preset.auth || wire != preset.wire) {
            return Err(Error::Invalid);
        }
        // Never allow OAuth credentials to be combined with a user-defined URL.
        let has_account = !self.account.is_empty();
        if (auth == Auth::Plan) != (preset.id == "chatgpt") || (auth == Auth::Plan) != has_account {
            return Err(Error::SignIn);
        }
        if !self.base.is_empty() && !custom && !preset.local && self.base != preset.base {
            return Err(Error::Address);
        }
        let base = endpoint(
            if self.base.is_empty() {
                preset.base
            } else {
                &self.base
            },
            preset.local,
            app_host,
        )?;
        if matches!(auth, Auth::Plan | Auth::None) && !self.key.is_empty()
            || self.key.len() > 4096
            || !self.key.bytes().all(|c| c.is_ascii_graphic())
        {
            return Err(Error::Invalid);
        }
        if !custom && !preset.local && auth != Auth::Plan && self.key.is_empty() {
            return Err(Error::Key);
        }
        if custom && auth != Auth::None && self.key.is_empty() {
            return Err(Error::Key);
        }
        if auth == Auth::Plan && self.structured {
            return Err(Error::Unsupported);
        }
        Ok(Target {
            structured: self.structured || wire == Wire::Ollama,
            provider: preset.id,
            wire,
            auth,
            base: Some(base),
            key: self.key,
            account: self.account,
        })
    }
}

impl Target {
    pub fn url(&self, catalog: bool) -> Result<Url> {
        let suffix = match (catalog, self.wire) {
            (_, Wire::Codex) => return Err(Error::Invalid),
            (true, Wire::Ollama) => "tags",
            (true, _) => "models",
            (_, Wire::Responses) => "responses",
            (_, Wire::Messages) => "messages",
            (_, Wire::Chat) => "chat/completions",
            (_, Wire::Ollama) => "chat",
        };
        self.suffix(suffix)
    }

    pub(super) fn suffix(&self, suffix: &str) -> Result<Url> {
        Url::parse(&format!(
            "{}/{}",
            self.base
                .as_ref()
                .ok_or(Error::Invalid)?
                .as_str()
                .trim_end_matches('/'),
            suffix
        ))
        .map_err(|_| Error::Address)
    }

    pub fn authorize(
        &self,
        mut req: RequestBuilder,
        access: Option<&str>,
    ) -> Result<RequestBuilder> {
        if self.wire == Wire::Messages {
            req = req.header("anthropic-version", "2023-06-01");
        }
        if self.auth == Auth::Plan {
            return Ok(req.bearer_auth(access.ok_or(Error::SignIn)?));
        }
        if access.is_some() {
            return Err(Error::Invalid);
        }
        if self.key.is_empty() {
            return Ok(req);
        }
        let mut header = HeaderValue::from_str(&self.key).map_err(|_| Error::Invalid)?;
        header.set_sensitive(true);
        Ok(match self.auth {
            Auth::Bearer => req.bearer_auth(&self.key),
            Auth::XApiKey => req.header("x-api-key", header),
            Auth::ApiKey => req.header("api-key", header),
            _ => return Err(Error::Invalid),
        })
    }

    pub fn catalog(&self, body: &Value) -> Result<Vec<Value>> {
        let (field, id, name) = if self.auth == Auth::Plan {
            ("models", "slug", "display_name")
        } else if self.wire == Wire::Ollama {
            ("models", "name", "name")
        } else {
            ("data", "id", "display_name")
        };
        let entries = body[field].as_array().ok_or(Error::Format)?;
        let mut seen = std::collections::HashSet::new();
        Ok(entries
            .iter()
            .filter_map(|row| {
                if self.auth == Auth::Plan && row["visibility"] != "list" {
                    return None;
                }
                let model = row[id].as_str()?;
                if !self.accepts(model) || !seen.insert(model) {
                    return None;
                }
                if self.provider == "ollama" && remote_ollama(row) {
                    return None;
                }
                let title = row[name]
                    .as_str()
                    .or_else(|| row["name"].as_str())
                    .filter(|s| !s.is_empty() && s.len() <= 240 && printable(s))
                    .unwrap_or(model);
                Some(json!({"id":model, "name":title}))
            })
            .take(2500)
            .collect())
    }

    pub fn accepts(&self, model: &str) -> bool {
        if self.wire == Wire::Codex {
            return super::codex::allowed_id(model);
        }
        !model.is_empty()
            && model.len() <= 256
            && model.trim() == model
            && printable(model)
            && !(self.provider == "ollama"
                && (model.contains(":cloud")
                    || model.ends_with("-cloud")
                    || model.contains("-cloud:")))
    }
}

fn printable(s: &str) -> bool {
    !s.chars()
        .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
}

fn remote_ollama(row: &Value) -> bool {
    ["remote_model", "remote_host"]
        .iter()
        .any(|k| row[*k].as_str().is_some_and(|s| !s.is_empty()))
}

pub fn local_chat(model: &Value) -> Result<()> {
    if remote_ollama(model)
        || model["capabilities"]
            .as_array()
            .is_some_and(|v| !v.iter().any(|c| c == "completion"))
    {
        return Err(Error::Model);
    }
    // A bare Prompt template drops the system message on raw GGUF imports.
    // Official chat templates may use .Messages or .System plus .Prompt.
    let template = model["template"].as_str().ok_or(Error::Template)?;
    let compact: String = template.split_whitespace().collect();
    if compact.is_empty() || compact == "{{.Prompt}}" {
        return Err(Error::Template);
    }
    Ok(())
}
