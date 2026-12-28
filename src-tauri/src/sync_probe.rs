use reqwest::{redirect::Policy, Client, Url};
use serde_json::{json, Value};
use std::time::Duration;

pub async fn diagnose(address: &str) -> Result<Value, String> {
    let url = Url::parse(address).map_err(|_| "Invalid sync URL")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(url.scheme() == "https" || (local && url.scheme() == "http"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.path().ends_with("/v1/version")
    {
        return Err("Invalid sync version URL".into());
    }
    let client = Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|_| "Cannot check this address")?;
    let response = client
        .get(url.clone())
        .send()
        .await
        .map_err(|_| "Cannot reach sync server")?;
    let same = response
        .headers()
        .get("location")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| url.join(v).ok())
        .is_some_and(|target| target == url);
    Ok(json!({"status":response.status().as_u16(),"same":same}))
}
