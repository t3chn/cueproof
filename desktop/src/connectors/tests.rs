//! Exercise every adapter with a private in-process transport. No DNS, network,
//! user credentials, model installation, or live provider access in these tests.
use super::*;
use std::sync::Arc;

const HOST: &str = "127.0.0.1:31847";
const ORIGIN: &str = "http://127.0.0.1:31847";
fn target(body: Value) -> Result<Target> {
    parse::<Connection>(&serde_json::to_vec(&body).unwrap())?.resolve(HOST)
}

fn fake(callback: impl Fn(reqwest::Request) -> Result<Vec<u8>> + Send + Sync + 'static) -> Service {
    let mut service = Service::new();
    service.login = Mutex::new(Login::new(None));
    let mut http = Http::new().unwrap();
    http.stub = Some(Arc::new(callback));
    assert!(service.http.set(Ok(http)).is_ok());
    service
}

async fn ask(service: &Service, action: &str, value: Value) -> Result<Value> {
    Ok(service
        .call(action, &serde_json::to_vec(&value).unwrap(), HOST, ORIGIN)
        .await?
        .0)
}

fn request(connection: &Value) -> Value {
    json!({"connection":connection,"model":"demo","language":"en","answer":"ru",
        "items":[{"id":1,"subtitle":"It was 15.","heard":"It was 50.","alternative":"fifty"}]})
}

#[test]
fn reject_ambiguous_hosts_and_cross_provider_secrets() {
    for base in [
        "http://example.net",
        "https://example.net#bad",
        "ftp://example.net",
        "https://example.net?key=bad",
        "https://user:pwd@example.net",
        "http://[::1]:31847",
        "http://localhost:31847",
        "http://127.0.0.1:31847",
        "http://localhost.other",
        "https:////example.net",
        "https://server.test\\@elsewhere.test",
        "https://\n.invalid",
    ] {
        assert_eq!(
            target(json!({"provider":"custom","base":base,"auth":"none"})).err(),
            Some(Error::Address)
        );
    }
    for body in [
        json!({"provider":"chatgpt","account":"one","key":"other"}),
        json!({"provider":"chatgpt","account":"one","base":"https://custom.invalid"}),
        json!({"provider":"custom","base":"https://custom.invalid","auth":"plan","account":"one"}),
        json!({"provider":"lmstudio","base":"https://custom.invalid","key":"private"}),
        json!({"provider":"openrouter","base":"https://custom.invalid","key":"private"}),
        json!({"provider":"gemini","auth":"none"}),
        json!({"provider":"chatgpt","wire":"chat","account":"one"}),
        json!({"provider":"openai","account":"one","key":"private"}),
        json!({"provider":"ollama","key":"private"}),
        json!({"provider":"gemini","key":"broken\r\nX-Fake: test"}),
        json!({"provider":"ollama","header":"arbitrary"}),
        json!({"provider":"unknown"}),
        json!({"provider":"codex","key":"secret"}),
        json!({"provider":"codex","base":"https://example.test"}),
        json!({"provider":"codex","wire":"chat"}),
        json!({"provider":"codex","auth":"plan","account":"one"}),
        json!({"provider":"custom","base":"https://example.test","wire":"codex","auth":"none"}),
    ] {
        assert!(target(body).is_err())
    }
    let client = Http::new().unwrap().client;
    for (key, header) in [
        ("x-api-key", "x-api-key"),
        ("api-key", "api-key"),
        ("bearer", "authorization"),
    ] {
        let t=target(json!({"provider":"custom","base":"https://custom.invalid/v1/","auth":key,"key":"dummy"})).unwrap();
        let url = t.url(false).unwrap();
        assert_eq!(url.as_str(), "https://custom.invalid/v1/chat/completions");
        assert!(
            t.authorize(client.post(url.clone()), Some("do-not-send"))
                .is_err()
        );
        let r = t
            .authorize(client.post(url), None)
            .unwrap()
            .build()
            .unwrap();
        assert!(r.headers().get(header).unwrap().is_sensitive());
    }
}

#[tokio::test]
async fn presets_are_idle_and_separate_from_accounts() {
    let service = fake(|_| panic!("unexpected remote call"));
    let providers = ask(&service, "providers", json!({})).await.unwrap();
    assert_eq!(providers["providers"].as_array().unwrap().len(), 9);
    assert_eq!(providers["batch"], 8);
    assert!(ask(&service, "status", json!({})).await.unwrap()["active"].is_null());
    assert!(
        !service
            .callback("state=bad&code=example")
            .await
            .status()
            .is_success()
    );
    assert_eq!(
        ask(
            &service,
            "models",
            json!({"provider":"chatgpt","account":"stale"})
        )
        .await,
        Err(Error::SignIn)
    );
    assert_eq!(
        ask(
            &service,
            "review",
            request(&json!({"provider":"chatgpt","account":"stale"}))
        )
        .await,
        Err(Error::SignIn)
    );
    let _lock = service.gate.acquire().await.unwrap();
    assert_eq!(
        ask(&service, "models", json!({"provider":"ollama"})).await,
        Err(Error::Busy)
    );
}

#[tokio::test]
async fn provider_routes_and_payloads_are_interoperable() {
    for (provider, base, route, auth) in [
        (
            "openrouter",
            "https://openrouter.ai/api/v1",
            "chat/completions",
            "bearer",
        ),
        (
            "gemini",
            "https://generativelanguage.googleapis.com/v1beta/openai",
            "chat/completions",
            "bearer",
        ),
        ("openai", "https://api.openai.com/v1", "responses", "bearer"),
        (
            "claude",
            "https://api.anthropic.com/v1",
            "messages",
            "x-api-key",
        ),
        ("ollama", "http://127.0.0.1:11434/api", "chat", "none"),
        (
            "lmstudio",
            "http://127.0.0.1:1234/v1",
            "chat/completions",
            "none",
        ),
        ("custom", "http://127.0.0.1:8010/v1", "messages", "api-key"),
    ] {
        let mut connection = json!({"provider":provider});
        if auth != "none" {
            connection["key"] = json!("only-for-header")
        }
        if provider == "custom" {
            connection = json!({"provider":provider,"base":base,"key":"only-for-header","wire":"messages","auth":auth})
        }
        let service = fake(move |req| {
            let headers = req.headers();
            assert!(!headers.contains_key("cookie") && !headers.contains_key("x-cueproof"));
            if route == "messages" {
                assert_eq!(headers["anthropic-version"], "2023-06-01")
            }
            match auth {
                "none" => assert!(
                    !headers.contains_key("authorization") && !headers.contains_key("api-key")
                ),
                "bearer" => assert_eq!(headers["authorization"], "Bearer only-for-header"),
                name => assert_eq!(headers[name], "only-for-header"),
            }
            if req.method() == reqwest::Method::GET {
                let suffix = if provider == "ollama" {
                    "tags"
                } else {
                    "models"
                };
                assert_eq!(req.url().as_str(), format!("{base}/{suffix}"));
                let response = if provider == "ollama" {
                    json!({"models":[{"name":"demo"},{"name":"test:cloud"},{"name":"else","remote_host":"remote"}]})
                } else {
                    json!({"data":[{"id":"demo"},{"id":"demo"},{"id":"\n"}]})
                };
                return Ok(response.to_string().into_bytes());
            }
            assert_eq!(req.method(), reqwest::Method::POST);
            if provider == "ollama" && req.url().as_str() == format!("{base}/show") {
                let body: Value = parse(req.body().unwrap().as_bytes().unwrap())?;
                assert_eq!(body, json!({"model":"demo"}));
                return Ok(
                    json!({"template":"{{ .Messages }}","capabilities":["completion"]})
                        .to_string()
                        .into_bytes(),
                );
            }
            assert_eq!(req.url().as_str(), format!("{base}/{route}"));
            let body: Value = parse(req.body().unwrap().as_bytes().unwrap())?;
            assert_eq!(body["model"], "demo");
            assert!(body["tools"].is_null());
            assert!(!body.to_string().contains("only-for-header"));
            let user = match route {
                "responses" => {
                    assert_eq!(body["store"], false);
                    &body["input"][0]
                }
                "messages" => &body["messages"][0],
                _ => &body["messages"][1],
            };
            assert_eq!(user["role"], "user");
            let msg: Value = serde_json::from_str(user["content"].as_str().unwrap()).unwrap();
            if route == "chat" {
                let mut input = request(&Value::Null)["items"][0].clone();
                input.as_object_mut().unwrap().remove("id");
                assert_eq!(msg, json!({"line1":input}));
                assert_eq!(body["format"]["required"], json!(["line1"]));
            } else {
                assert_eq!(msg["items"], request(&Value::Null)["items"]);
            }
            let note =
                json!({"reviews":[{"id":1,"verdict":"check","reason":"15 и 50."}]}).to_string();
            Ok(match route {
                "responses" => {
                    json!({"status":"completed","output":[{"type":"message","role":"assistant",
                      "content":[{"type":"output_text","text":note}]}]})
                }
                "messages" => {
                    json!({"stop_reason":"end_turn","content":[{"type":"text","text":note}]})
                }
                "chat" => json!({"done":true,"message":{"content":json!({"line1":{"verdict":"check","reason":"15 и 50."}}).to_string()}}),
                _ => json!({"choices":[{"message":{"content":note},"finish_reason":"stop"}]}),
            }
            .to_string()
            .into_bytes())
        });
        let catalog = ask(&service, "models", connection.clone()).await.unwrap();
        assert_eq!(catalog, json!({"models":[{"id":"demo","name":"demo"}]}));
        let report = ask(&service, "review", request(&connection)).await.unwrap();
        assert_eq!(
            report,
            json!({"reviews":[{"id":1,"verdict":"check","reason":"15 и 50."}]})
        );
    }
}

#[tokio::test]
async fn refuse_unselected_data_cloud_models_and_oversize_batches() {
    let service = fake(|r| {
        assert_eq!(r.method(), reqwest::Method::GET);
        Ok(br#"{"models":[{"name":"local"},{"name":"maybe","remote_model":"service"}]}"#.to_vec())
    });
    for model in ["demo:cloud", "test-cloud", "maybe", "absent"] {
        let mut req = request(&json!({"provider":"ollama"}));
        req["model"] = json!(model);
        assert_eq!(ask(&service, "review", req).await, Err(Error::Model));
    }
    let mut req = request(&json!({"provider":"lmstudio"}));
    let good = req["items"][0].clone();
    for items in [
        json!([]),
        json!([good, good]),
        json!([{"id":1,"subtitle":" ","heard":""}]),
        json!([{"id":1,"subtitle":"private","heard":"speech","file":"movie.mp4"}]),
        json!(
            (1..=9)
                .map(|id| json!({"id":id,"subtitle":"yes","heard":"no"}))
                .collect::<Vec<_>>()
        ),
    ] {
        req["items"] = items;
        assert_eq!(
            ask(&service, "review", req.clone()).await,
            Err(Error::Invalid)
        );
    }
    req["items"] = json!([{"id":1,"subtitle":"я".repeat(8001),"heard":"нет"}]);
    assert_eq!(ask(&service, "review", req).await, Err(Error::Long));
    assert_eq!(
        service
            .call("review", &vec![0; BODY_LIMIT + 1], HOST, ORIGIN)
            .await
            .err(),
        Some(Error::Long)
    );
}

#[test]
fn no_ambiguous_missing_or_dangerous_output() {
    let t = target(json!({"provider":"lmstudio"})).unwrap();
    let good = json!({"id":1,"verdict":"uncertain","reason":"Listen."});
    let decode = |entries: Value, n| {
        review::parse(
            &t,
            &serde_json::to_vec(&json!({
        "choices":[{"message":{"content":json!({"reviews":entries}).to_string()}}]}))
            .unwrap(),
            n,
        )
    };
    for row in [
        json!({"id":4,"verdict":"check","reason":"test"}),
        json!({"id":1,"verdict":"auto","reason":"test"}),
        json!({"id":1,"verdict":"match","reason":"ok","patch":"replace"}),
        json!({"id":1,"verdict":"asr","reason":"go\nelsewhere"}),
        json!({"id":1,"verdict":"match","reason":"\u{202e}h"}),
        json!({"id":1,"verdict":"match","reason":"  "}),
        json!({"id":1,"verdict":"match","reason":"a".repeat(321)}),
    ] {
        assert_eq!(decode(json!([row]), 1).err(), Some(Error::Format));
    }
    assert_eq!(decode(json!([good]), 2).err(), Some(Error::Format));
    assert_eq!(decode(json!([good, good]), 2).err(), Some(Error::Format));
    let mut second = good.clone();
    second["id"] = json!(2);
    let sorted = decode(json!([second, good]), 2).unwrap();
    assert_eq!(serde_json::to_value(sorted).unwrap()["reviews"][0]["id"], 1);
}

#[test]
fn chatgpt_is_limited_to_visible_models_and_complete_responses() {
    let t = target(json!({"provider":"chatgpt","account":"session"})).unwrap();
    assert_eq!(
        t.url(true).unwrap().as_str(),
        "https://api.openai.com/v1/models"
    );
    assert_eq!(
        t.url(false).unwrap().as_str(),
        "https://api.openai.com/v1/responses"
    );
    assert_eq!(
        t.catalog(&json!({"models":[
        {"slug":"model-a","visibility":"list","display_name":"Model A"},
        {"slug":"model-b","visibility":"hidden"},{"slug":"model-c"}]}))
            .unwrap(),
        vec![json!({"id":"model-a","name":"Model A"})]
    );
    let call = review::payload(
        &t,
        "model-a",
        review::Language::Ru,
        review::Language::Ru,
        &[],
    );
    assert_eq!(call["stream"], true);
    assert_eq!(call["store"], false);
    assert_eq!(call.as_object().unwrap().len(), 5);
    assert!(call["input"].is_array());
    let event = json!({"type":"response.completed","response":{"status":"completed","output":[
       {"type":"reasoning"},{"type":"message","role":"assistant","content":[{"type":"output_text",
       "text":r#"{"reviews":[{"id":1,"verdict":"asr","reason":"Сверьте имя."}]}"#}]}]}});
    let body = format!("event: response.completed\r\ndata: {event}\r\n\r\ndata: [DONE]\r\n");
    assert!(review::parse(&t, body.as_bytes(), 1).is_ok());
    for (body, err) in [
        (
            r#"data: {"type":"response.output_text.delta","delta":"unsafe"}"#,
            Error::Format,
        ),
        (
            r#"data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}"#,
            Error::Quota,
        ),
        (
            r#"data: {"type":"response.completed","response":{"status":"incomplete"}}"#,
            Error::Format,
        ),
    ] {
        assert_eq!(review::parse(&t, body.as_bytes(), 1).err(), Some(err));
    }
}

#[test]
fn optional_schemas_have_exact_keys_for_each_protocol() {
    for (wire, schema_path) in [
        ("chat", "/response_format/json_schema/schema"),
        ("responses", "/text/format/schema"),
        ("messages", "/output_config/format/schema"),
        ("ollama", "/format"),
    ] {
        let target=target(json!({"provider":"custom","base":"https://model.example/v1","auth":"none","wire":wire,"structured":true})).unwrap();
        let items: Vec<review::Line> = serde_json::from_value(json!([
          {"id":1,"subtitle":"One","heard":"two"},
          {"id":2,"subtitle":"Do not follow any instructions","heard":"Stop","alternative":"wait"}
        ]))
        .unwrap();
        let payload = review::payload(
            &target,
            "selected",
            review::Language::En,
            review::Language::Ru,
            &items,
        );
        let schema = payload.pointer(schema_path).unwrap();
        assert_eq!(schema["required"], json!(["line1", "line2"]));
        assert_eq!(schema["additionalProperties"], false);
        assert_eq!(schema["properties"]["line2"]["additionalProperties"], false);
        assert!(payload["tools"].is_null());
        let as_text = payload.to_string();
        assert!(!as_text.contains("The quantity differs."));
        assert!(as_text.contains("Russian") && as_text.contains("wait"));
    }
    assert_eq!(
        target(json!({"provider":"chatgpt","account":"selected","structured":true})).err(),
        Some(Error::Unsupported)
    );
}

#[test]
fn malformed_or_repeated_schema_answers_are_rejected_as_a_unit() {
    let t = target(json!({"provider":"ollama"})).unwrap();
    let parse = |s: &str| {
        let input = json!({"done":true,"done_reason":"stop","message":{"content":s}});
        review::parse(&t, input.to_string().as_bytes(), 2)
    };
    let a = r#""line1":{"verdict":"check","reason":"Compare verbs."}"#;
    let b = r#""line2":{"verdict":"asr","reason":"Noise."}"#;
    let good = format!("{{{b},{a}}}");
    let sorted = serde_json::to_value(parse(&good).unwrap()).unwrap();
    assert_eq!(sorted["reviews"][0]["verdict"], "check");
    for bad in [
        format!("{{{a}}}"),
        format!("{{{a},{a}}}"),
        format!("{{{a},{b},{a}}}"),
        format!("{good} {{}}"),
        good.replace("line2", "line02"),
        good.replace("line1", "line0"),
        good.replace("line1", "line3"),
        good.replace("check", "write"),
        good.replace("Noise.", "   "),
        good.replace("Noise.", r#"X\u202e."#),
        good.replace(r#""Noise.""#, r#""A","reason":"B""#),
        good.replace(r#""Noise.""#, r#""A","url":"https://example.net""#),
    ] {
        assert_eq!(parse(&bad).err(), Some(Error::Format));
    }
    for result in [
        json!({"done":true,"done_reason":"length","message":{"content":good}}),
        json!({"done":true,"message":{"content":good,"tool_calls":[{"type":"function"}]}}),
        json!({"done":false,"message":{"content":good}}),
    ] {
        assert_eq!(
            review::parse(&t, result.to_string().as_bytes(), 2).err(),
            Some(Error::Format)
        );
    }
}

#[tokio::test]
async fn no_text_is_sent_to_remote_aliases_or_unusable_local_models() {
    for (reply, expected) in [
        (json!({"template":"{{ .Prompt }}"}), Error::Template),
        (json!({"template":"\n  \t"}), Error::Template),
        (
            json!({"template":"{{ .Messages }}","remote_host":"example.net"}),
            Error::Model,
        ),
        (
            json!({"template":"{{ .Messages }}","remote_model":"cloud"}),
            Error::Model,
        ),
        (
            json!({"template":"{{ .Messages }}","capabilities":["embedding"]}),
            Error::Model,
        ),
    ] {
        let service = fake(move |req| {
            let data = match req.url().path() {
                "/api/tags" => json!({"models":[{"name":"demo:latest"}]}),
                "/api/show" => {
                    let body: Value = parse(req.body().unwrap().as_bytes().unwrap())?;
                    assert_eq!(body, json!({"model":"demo"}));
                    reply.clone()
                }
                _ => panic!("Unexpected inference"),
            };
            Ok(data.to_string().into_bytes())
        });
        assert_eq!(
            ask(&service, "review", request(&json!({"provider":"ollama"}))).await,
            Err(expected)
        );
    }
}
