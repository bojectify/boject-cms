//! Dispatch-time SSRF guard. Port of `resolvePublicHost.ts` + `isPrivateHost.ts`.
//!
//! The hostname is resolved once, every answer must be public, and the first
//! answer is pinned into the HTTP client (`reqwest::ClientBuilder::resolve`), so
//! a DNS rebind between this check and the connect can't redirect the request.
//! SNI and the `Host` header still come from the URL, so TLS validation is
//! unaffected.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::time::Duration;

use url::{Host, Url};

#[derive(Debug)]
pub enum DnsError {
    InvalidUrl,
    /// The offending address; only read through `Debug` in the warning log.
    PrivateIp(#[allow(dead_code)] IpAddr),
    NxDomain,
    Timeout,
}

impl DnsError {
    /// Same `lastError` text the Node worker writes.
    pub fn message(&self) -> &'static str {
        match self {
            DnsError::InvalidUrl => "Webhook URL could not be parsed at dispatch time",
            DnsError::PrivateIp(_) => {
                "Webhook URL resolved to a private IP at dispatch time (possible DNS rebinding)"
            }
            DnsError::NxDomain => "Webhook URL hostname could not be resolved at dispatch time",
            DnsError::Timeout => "Webhook URL hostname resolution timed out at dispatch time",
        }
    }
}

/// `WEBHOOK_DNS_TIMEOUT_MS`: default 3000, clamped to 100..=30000 (as in Node).
pub fn clamp_timeout(raw: Option<String>) -> Duration {
    let ms = raw
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|n| n.is_finite() && *n > 0.0)
        .unwrap_or(3000.0)
        .clamp(100.0, 30_000.0);
    Duration::from_millis(ms as u64)
}

/// Returns the address to pin for a hostname, or `None` for an IP literal
/// (nothing to resolve, so nothing to pin).
///
/// Unlike the Node worker, IP-literal URLs are also checked here rather than
/// relying only on the validate-time check.
pub async fn resolve_public(url: &Url, timeout: Duration) -> Result<Option<SocketAddr>, DnsError> {
    let port = url.port_or_known_default().ok_or(DnsError::InvalidUrl)?;

    // `url` parses per WHATWG, so obfuscated hosts like `2130706433` or
    // `0x7f000001` arrive here as `Host::Ipv4(127.0.0.1)`, not as domains.
    let domain = match url.host().ok_or(DnsError::InvalidUrl)? {
        Host::Ipv4(ip) => return reject_private(IpAddr::V4(ip)).map(|_| None),
        Host::Ipv6(ip) => return reject_private(IpAddr::V6(ip)).map(|_| None),
        Host::Domain(d) => d,
    };

    let addrs: Vec<IpAddr> =
        match tokio::time::timeout(timeout, tokio::net::lookup_host((domain, port))).await {
            Err(_) => return Err(DnsError::Timeout),
            Ok(Err(_)) => return Err(DnsError::NxDomain),
            Ok(Ok(it)) => it.map(|sa| sa.ip()).collect(),
        };

    // Strict: one private address anywhere in the answer rejects the host.
    for ip in &addrs {
        reject_private(*ip)?;
    }
    let first = *addrs.first().ok_or(DnsError::NxDomain)?;
    Ok(Some(SocketAddr::new(first, port)))
}

fn reject_private(ip: IpAddr) -> Result<(), DnsError> {
    if is_private(ip) {
        Err(DnsError::PrivateIp(ip))
    } else {
        Ok(())
    }
}

/// Parity with `isPrivateHost.ts`, plus `::` (unspecified), which reaches
/// localhost on Linux. Note the existing list doesn't cover e.g. CGNAT
/// (100.64.0.0/10), multicast or NAT64 (64:ff9b::/96); widen both copies
/// together if you tighten it.
pub fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_private_v4(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_private_v4(v4);
            }
            let first = v6.segments()[0];
            v6.is_loopback()
                || v6.is_unspecified()
                || (first & 0xfe00) == 0xfc00 // fc00::/7 unique local
                || (first & 0xffc0) == 0xfe80 // fe80::/10 link local
        }
    }
}

fn is_private_v4(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    a == 0
        || a == 10
        || a == 127
        // Mirrors the Node check, which blocks all of 192.0.0.0/8 (not just
        // 192.168.0.0/16). Over-broad, but kept identical on purpose.
        || a == 192
        || (a == 172 && (16..=31).contains(&b))
        || (a == 169 && b == 254)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn private(s: &str) -> bool {
        is_private(s.parse().unwrap())
    }

    #[test]
    fn classifies_like_is_private_host() {
        for ip in [
            "0.0.0.0",
            "10.1.2.3",
            "127.0.0.1",
            "172.16.0.1",
            "172.31.255.255",
            "192.168.1.1",
            "169.254.169.254",
            "::1",
            "::",
            "fd00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "::ffff:7f00:1",
        ] {
            assert!(private(ip), "{ip} should be private");
        }
        for ip in ["8.8.8.8", "172.32.0.1", "1.1.1.1", "2606:4700::1111"] {
            assert!(!private(ip), "{ip} should be public");
        }
    }

    #[tokio::test]
    async fn rejects_obfuscated_ip_literals() {
        for raw in [
            "http://2130706433/hook",
            "http://0x7f000001/hook",
            "http://[::1]/hook",
        ] {
            let url = Url::parse(raw).unwrap();
            assert!(
                matches!(
                    resolve_public(&url, Duration::from_secs(1)).await,
                    Err(DnsError::PrivateIp(_))
                ),
                "{raw} should be rejected"
            );
        }
    }

    #[tokio::test]
    async fn rejects_localhost_by_name() {
        let url = Url::parse("http://localhost:4000/hook").unwrap();
        assert!(matches!(
            resolve_public(&url, Duration::from_secs(1)).await,
            Err(DnsError::PrivateIp(_))
        ));
    }

    #[test]
    fn clamps_dns_timeout() {
        assert_eq!(clamp_timeout(None), Duration::from_millis(3000));
        assert_eq!(clamp_timeout(Some("5".into())), Duration::from_millis(100));
        assert_eq!(
            clamp_timeout(Some("99999".into())),
            Duration::from_millis(30_000)
        );
        assert_eq!(
            clamp_timeout(Some("nope".into())),
            Duration::from_millis(3000)
        );
    }
}
