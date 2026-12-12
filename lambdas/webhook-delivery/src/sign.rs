use hmac::{Hmac, Mac};
use sha2::Sha256;

/// HMAC-SHA256 over `${timestamp}.${body}` with the webhook secret, as
/// lowercase hex. Same as `server/utils/signPayload.ts`; sent as
/// `X-Boject-Signature: sha256=<hex>`.
pub fn sign(secret: &str, timestamp_secs: u64, body: &str) -> String {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key length");
    mac.update(timestamp_secs.to_string().as_bytes());
    mac.update(b".");
    mac.update(body.as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_node_sign_payload() {
        // Expected value from Node:
        // createHmac('sha256', 'whsec_test').update('1700000000.{"event":"ENTRY_PUBLISHED"}').digest('hex')
        assert_eq!(
            sign(
                "whsec_test",
                1_700_000_000,
                r#"{"event":"ENTRY_PUBLISHED"}"#
            ),
            "daaaaaae729f7c094095cd16a3f6c74a02cc182bad0a1643da01ff432ab9cdeb"
        );
    }
}
