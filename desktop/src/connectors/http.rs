//! A private client with fixed headers, no redirects, no ambient keys, no
//! automatic retries and a hard response size bound even for chunked bodies.
use super::{Error, Result};
use reqwest::{Client, RequestBuilder};
use serde_json::Value;
use std::time::Duration;

#[cfg(test)]
pub type Stub = std::sync::Arc<dyn Fn(reqwest::Request) -> Result<Vec<u8>> + Send + Sync>;

pub struct Http {
    pub client: Client,
    #[cfg(test)]
    pub stub: Option<Stub>,
}
impl Http {
    pub fn new() -> Result<Self> {
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(150))
            .http1_only()
            .build()
            .map_err(|_| Error::Network)?;
        Ok(Self {
            client,
            #[cfg(test)]
            stub: None,
        })
    }

    pub async fn send(&self, r: RequestBuilder, cap: usize) -> Result<Vec<u8>> {
        let request = r.build().map_err(|_| Error::Invalid)?;
        #[cfg(test)]
        if let Some(stub) = &self.stub {
            return stub(request);
        }
        let mut response = self.client.execute(request).await.map_err(failed)?;
        let status = response.status();
        if status.is_redirection() {
            return Err(Error::Redirect);
        }
        if response
            .content_length()
            .is_some_and(|len| len > cap as u64)
        {
            return Err(Error::Large);
        }
        let mut body = Vec::new();
        while let Some(data) = response.chunk().await.map_err(failed)? {
            if data.len() > cap - body.len() {
                return Err(Error::Large);
            }
            body.extend_from_slice(&data);
        }
        if !status.is_success() {
            let error = serde_json::from_slice(&body).unwrap_or(Value::Null);
            return Err(Error::response(status.as_u16(), &error));
        }
        Ok(body)
    }

    pub async fn json(&self, r: RequestBuilder, cap: usize) -> Result<Value> {
        serde_json::from_slice(&self.send(r, cap).await?).map_err(|_| Error::Format)
    }
}

fn failed(err: reqwest::Error) -> Error {
    if err.is_timeout() {
        Error::Timeout
    } else {
        Error::Network
    }
}
