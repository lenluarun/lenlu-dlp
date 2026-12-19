use crate::{platform, Result};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use ed25519_dalek::{Signature, VerifyingKey};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

pub const TERMS: &str = include_str!("../terms.txt");
const PUBLIC: &str = "MCowBQYDK2VwAyEApbCgajpP3u2OlcmqvqBVu4hR6kXmlCKiey9PzgDJiqM=";
const GRACE: u64 = 30 * 3600 * 1000;
fn random() -> String {
    format!("{:064x}", Sha256::digest(rand::random::<[u8; 32]>()))
}
fn hash(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}
fn validate(s: String) -> Result<String> {
    if s.len() != 64 || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid response from OGD.".into());
    }
    Ok(s)
}
pub fn state_dir() -> Result<PathBuf> {
    Ok(dirs::data_local_dir()
        .ok_or("Profile unavailable.")?
        .join("Lenlu-DLP"))
}
fn cli_file() -> Result<PathBuf> {
    let dir = if cfg!(windows) {
        dirs::data_local_dir()
            .ok_or("Profile unavailable.")?
            .join("Lenlu Groups/OGD")
    } else {
        dirs::home_dir()
            .ok_or("Home directory unavailable.")?
            .join(".lenlu/ogd")
    };
    Ok(dir.join(format!("dlp-{}.license", platform())))
}
pub fn save(path: &Path, state: &Value) -> Result<()> {
    let dir = path.parent().ok_or("Profile unavailable.")?;
    fs::create_dir_all(dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(serde_json::to_string(state)?.as_bytes())?;
    tmp.as_file().sync_all()?;
    tmp.persist(path)?;
    Ok(())
}
pub fn signed(envelope: &Value) -> Result<Value> {
    let der = STANDARD.decode(PUBLIC)?;
    let key = VerifyingKey::from_bytes(der[12..].try_into()?)?;
    let data = envelope["payload"].as_str().ok_or("Missing proof.")?;
    let signature =
        URL_SAFE_NO_PAD.decode(envelope["signature"].as_str().ok_or("Missing signature.")?)?;
    key.verify_strict(data.as_bytes(), &Signature::from_slice(&signature)?)?;
    Ok(serde_json::from_slice(&URL_SAFE_NO_PAD.decode(data)?)?)
}
fn post(route: &str, body: &[(&str, &str)], token: &str) -> Result<String> {
    let url = format!(
        "https://ogd.lenlu.me/api/install/dlp/{}/{route}",
        platform()
    );
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(Duration::from_secs(18))
        .build();
    let mut request = agent.post(&url);
    if !token.is_empty() {
        request = request.set("Authorization", &format!("Bearer {token}"));
    }
    let response = request.send_form(body)?;
    if response.status() != 200 {
        return Err("Unexpected OGD response.".into());
    }
    Ok(response.into_string()?)
}
pub enum Action {
    Check,
    Accept,
    Logout,
    Login(String, String),
    Request(String, String, String, String),
    Verify(String, String, String),
    Renew(String),
}
#[derive(Debug, Clone)]
pub enum Status {
    Terms,
    Login,
    Code(String),
    Active {
        remaining: u64,
        expires: u64,
        offline: bool,
        grace: bool,
    },
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn receipt(r: &Value, id: &str, token: &str, nonce: Option<&str>, clock: u64) -> Result<Status> {
    let expires = r["expiresAt"].as_u64().ok_or("Invalid expiry.")?;
    let checked = r["checkedAt"].as_u64().ok_or("Invalid time.")?;
    let end = expires.checked_add(GRACE).ok_or("Invalid expiry.")?;
    if r["app"] != "dlp"
        || r["platform"] != platform()
        || r["v"] != 1
        || r["credential"] != hash(token)
        || r["installation"] != id
        || r["graceUntil"] != end
        || nonce.is_some_and(|n| r["nonce"] != n)
    {
        return Err("License does not match this device.".into());
    }
    let time = if nonce.is_some() {
        checked
    } else {
        clock.max(checked)
    };
    if !(r["status"] == "active" || r["status"] == "grace") || time >= end {
        return Err(match r["status"].as_str() {
            Some("revoked") => "License revoked.",
            Some("replaced") => "License replaced.",
            _ => "License expired.",
        }
        .into());
    }
    Ok(Status::Active {
        remaining: end - time,
        expires,
        offline: nonce.is_none(),
        grace: time >= expires,
    })
}

// Do not unlink an installer credential that is also used by the OGD CLI.
// Remember its fingerprint so restarting or pressing Recheck cannot sign us
// back in. A newly linked CLI credential can still be imported.
fn forget(state: &mut Value, cli: &str) {
    for key in ["token", "receipt", "high", "vault"] {
        state.as_object_mut().unwrap().remove(key);
    }
    if !cli.is_empty() {
        state["imported"] = json!(hash(cli));
    }
}

const UNLOCK: &str = "Unlock your system credential store and try again.";

fn vault(id: &str) -> Result<keyring::Entry> {
    keyring::Entry::new("com.lenlu.dlp", id).map_err(|_| UNLOCK.into())
}
fn remove_credential(entry: &keyring::Entry) -> Result<()> {
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err(UNLOCK.into()),
    }
}
fn read_credential(state: &Value, id: &str) -> Result<String> {
    if state["vault"] != true {
        // Existing profiles migrate after a successful receipt check.
        return Ok(state["token"].as_str().unwrap_or_default().to_owned());
    }
    match vault(id)?.get_password() {
        Ok(t) => validate(t),
        Err(keyring::Error::NoEntry) => Ok(String::new()),
        Err(_) => Err(UNLOCK.into()),
    }
}
fn store_credential(state: &mut Value, entry: &keyring::Entry, token: &str) -> Result<()> {
    entry.set_password(token).map_err(|_| UNLOCK)?;
    state["vault"] = json!(true);
    state.as_object_mut().unwrap().remove("token");
    Ok(())
}

pub fn run(action: Action) -> Result<Status> {
    let file = state_dir()?.join("license.json");
    let mut state: Value = if file.exists() {
        serde_json::from_slice(&fs::read(&file)?)?
    } else {
        json!({})
    };
    if matches!(action, Action::Accept) {
        state["terms"] = json!(hash(TERMS));
        state["acceptedAt"] = json!(now());
        save(&file, &state)?;
    }
    if state["terms"] != hash(TERMS) {
        return Ok(Status::Terms);
    }
    if !state["id"].is_string() {
        state["id"] = json!(random());
        save(&file, &state)?;
    }
    let id = state["id"].as_str().unwrap().to_owned();
    let source = cli_file()?;
    let cli = fs::read_to_string(&source)
        .or_else(|err| {
            if state["token"].is_null() && state["vault"] != true
                || matches!(action, Action::Logout)
            {
                fs::read_to_string(source.with_extension("key"))
            } else {
                Err(err)
            }
        })
        .unwrap_or_default()
        .trim()
        .to_owned();
    if matches!(action, Action::Logout) {
        if state["vault"] == true {
            remove_credential(&vault(&id)?)?;
        }
        forget(&mut state, &cli);
        save(&file, &state)?;
        return Ok(Status::Login);
    }
    let old = read_credential(&state, &id)?;

    let token = match action {
        Action::Login(identity, password) => {
            let grant = validate(post(
                "request",
                &[
                    ("action", "password"),
                    ("username", identity.trim()),
                    ("password", &password),
                    ("license", "1"),
                ],
                "",
            )?)?;
            post("enroll", &[("license", "1"), ("updates", "0")], &grant)?
        }
        Action::Request(user, email, name, password) => {
            let mode = if email.is_empty() {
                "reset"
            } else {
                "register"
            };
            let id = post(
                "request",
                &[
                    ("username", user.trim()),
                    ("email", email.trim()),
                    ("name", name.trim()),
                    ("password", &password),
                    ("action", mode),
                    ("license", "1"),
                ],
                "",
            )?;
            return Ok(Status::Code(validate(id)?));
        }
        Action::Verify(id, code, password) => {
            let mut form = vec![("id", id.as_str()), ("code", code.trim()), ("license", "1")];
            if !password.is_empty() {
                form.push(("password", &password));
            }
            let grant = validate(post("verify", &form, "")?)?;
            post("enroll", &[("license", "1"), ("updates", "0")], &grant)?
        }
        Action::Renew(code) => post(
            "renew",
            &[("code", &code.trim().to_uppercase()), ("installation", &id)],
            "",
        )?,
        _ if !cli.is_empty() && state["imported"] != hash(&cli) => cli.clone(),
        _ if old.is_empty() => return Ok(Status::Login),
        _ => old.clone(),
    };
    let token = validate(token)?;
    let nonce = random();
    let response = post(
        "license",
        &[("installation", &id), ("nonce", &nonce)],
        &token,
    );
    let (proof, online) = match response {
        Ok(raw) => (serde_json::from_str::<Value>(&raw)?, true),
        Err(e) => {
            let denied = match e.downcast_ref::<ureq::Error>() {
                Some(ureq::Error::Status(code, r)) => {
                    *code < 500
                        && !matches!(*code, 404 | 405 | 408 | 429)
                        && r.header("cf-mitigated") != Some("challenge")
                        && r.content_type() != "text/html"
                }
                Some(ureq::Error::Transport(_)) => false,
                _ => true,
            };
            if denied && old == token {
                state["receipt"] = Value::Null;
                save(&file, &state)?;
            }
            if denied || token != old || state["receipt"].is_null() {
                return Err(e);
            }
            (state["receipt"].clone(), false)
        }
    };
    let r = signed(&proof)?;
    let high = state["high"].as_u64().unwrap_or_default();
    if !online && now() + 300000 < high {
        return Err("Check the computer clock and reconnect.".into());
    }
    let status = receipt(
        &r,
        &id,
        &token,
        online.then_some(nonce.as_str()),
        now().max(high),
    );
    if status.is_err() && online && token == old {
        state["receipt"] = Value::Null;
        save(&file, &state)?;
    }
    let result = status?;
    if !cli.is_empty() {
        state["imported"] = json!(hash(&cli));
    }
    if token != old || state["vault"] != true {
        store_credential(&mut state, &vault(&id)?, &token)?;
    }
    state["receipt"] = proof;
    state["high"] = if online {
        r["checkedAt"].clone()
    } else {
        json!(now().max(high))
    };
    save(&file, &state)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn vault_migrates_plaintext_and_erases_on_logout() {
        let entry =
            keyring::Entry::new_with_credential(Box::new(keyring::mock::MockCredential::default()));
        let token = random();
        let mut state = json!({"token":token});
        assert_eq!(read_credential(&state, "device").unwrap(), token);
        store_credential(&mut state, &entry, &token).unwrap();
        assert!(!state.to_string().contains(&token));
        assert_eq!(entry.get_password().unwrap(), token);
        remove_credential(&entry).unwrap();
        assert!(matches!(entry.get_password(), Err(keyring::Error::NoEntry)));
        remove_credential(&entry).unwrap();
    }

    #[test]
    fn logout_preserves_device_and_disables_stale_cli_reactivation() {
        let mut state =
            json!({"id":"device","terms":"accepted","receipt":{},"token":"token","high":999});
        forget(&mut state, "installer");
        assert_eq!(
            state,
            json!({"id":"device","terms":"accepted","imported":hash("installer")})
        );
        assert_ne!(state["imported"], hash("relinked"));
    }
    #[test]
    fn receipts_are_scoped_and_grace_is_bounded() {
        let mut r = json!({"app":"dlp","v":1,"platform":platform(),"credential":hash("secret"),"installation":"id",
            "nonce":"test","checkedAt":1000,"expiresAt":2000,"graceUntil":2000+GRACE,"status":"active"});
        assert!(receipt(&r, "id", "secret", Some("test"), 0).is_ok());
        assert!(receipt(&r, "id", "secret", Some("other"), 0).is_err());
        assert!(receipt(&r, "other", "secret", None, 1000).is_err());
        assert!(receipt(&r, "id", "secret", None, 2000 + GRACE).is_err());
        assert!(matches!(
            receipt(&r, "id", "secret", None, 2001),
            Ok(Status::Active { grace: true, .. })
        ));
        r["status"] = json!("revoked");
        assert!(receipt(&r, "id", "secret", Some("test"), 0).is_err());
        assert!(signed(&json!({"payload":"e30","signature":"YWJj"})).is_err());
    }
}
