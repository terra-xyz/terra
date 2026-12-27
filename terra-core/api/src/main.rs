mod auth;
mod config;
mod db;
mod document_intake;
mod error;
mod geoutil;
mod identity_indexer;
mod indexer;
mod indexer_decoders;
mod intake;
mod pq_root;
mod privacy;
mod privacy_middleware;
mod routes;
mod state;
mod storage;
mod zk;

use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;

use anyhow::{Context, Result};
use axum::Router;
use axum::extract::Request;
use axum::http::{HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use tower_http::cors::CorsLayer;
use tower_http::limit::RequestBodyLimitLayer;
use tower_http::timeout::TimeoutLayer;
use tower_http::trace::TraceLayer;
use tracing_subscriber::EnvFilter;

use routes::AppState;
use state::GeoData;

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("info,tower_http=info")),
        )
        .init();

    let config = config::Config::from_env()?;
    // Log only host/db name — never credentials (user:password@).
    let db_display = config
        .database_url
        .split("://")
        .nth(1)
        .unwrap_or(&config.database_url)
        .split('@')
        .nth(1)
        .unwrap_or("")
        .split('?')
        .next()
        .unwrap_or("");
    tracing::info!("connecting to database {db_display}");
    let pool = db::connect(&config.database_url).await?;
    tracing::info!("migrations applied, database ready");

    let geo = load_geo(config.osm_pbf_path.as_deref()).await?;

    let storage = Arc::new(storage::from_env()?);
    let zk = zk::ZkRuntime::from_env()?.map(Arc::new);
    if let Some(zk) = &zk {
        tracing::warn!(
            mode = ?zk.mode(),
            proving_enabled = zk.is_dev_prover_enabled(),
            "Groth16 ZK service configured; validate ceremony provenance before production use"
        );
    } else {
        tracing::info!("Groth16 ZK verification disabled: no key configuration");
    }

    // CORS locked to configured origins (default: local Vite dev server).
    // The mirror API is unauthenticated by design for pilot deployments
    // behind a gateway; exposing it cross-origin to the whole web would let
    // any site drive state-changing endpoints from a visitor's browser.
    let cors = if config.cors_allowed_origins.iter().any(|o| o == "*") {
        tracing::warn!("CORS wide open (*) — only for local development");
        CorsLayer::permissive()
    } else {
        let origins: Vec<HeaderValue> = config
            .cors_allowed_origins
            .iter()
            .filter_map(|o| o.parse().ok())
            .collect();
        CorsLayer::new()
            .allow_origin(origins)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::PATCH,
                Method::DELETE,
            ])
            .allow_headers([
                axum::http::header::CONTENT_TYPE,
                axum::http::header::AUTHORIZATION,
                axum::http::HeaderName::from_static("x-timestamp"),
                axum::http::HeaderName::from_static("x-body-hash"),
                axum::http::HeaderName::from_static("x-wallet"),
            ])
    };

    let state = AppState {
        pool,
        geo,
        api_authority: auth::ApiAuthority(config.api_authority_pubkey),
        api_pq_authority: config.api_pq_authority_pubkey,
        api_slh_dsa_authority: config.api_slh_dsa_authority_pubkey,
        api_root_ml_dsa_authority: config.api_root_ml_dsa_authority_pubkey,
        vrf_oracle_pubkey: config.vrf_oracle_pubkey,
        storage,
        zk,
    };

    let app: Router = Router::new()
        .route("/health", get(routes::health::health))
        .nest("/api/v1", routes::router())
        .layer(cors)
        .layer(middleware::from_fn(body_hash_guard))
        .layer(middleware::from_fn(privacy::enforce_privacy_cache_headers))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            privacy_middleware::enforce_privacy,
        ))
        .layer(TraceLayer::new_for_http())
        .layer(middleware::from_fn(security_headers))
        .layer(RequestBodyLimitLayer::new(config.max_body_bytes))
        .layer(TimeoutLayer::with_status_code(
            StatusCode::REQUEST_TIMEOUT,
            std::time::Duration::from_secs(config.request_timeout_secs),
        ))
        .with_state(state.clone());

    // Sprint C: start the chain indexer as a background task. The cadence,
    // timeout, backoff ceiling and batch size are env-driven so a metered
    // hosted RPC can be tuned without a redeploy (R-045).
    if config.indexer_enabled {
        let rpc_url = config.rpc_url.clone();
        let indexer_state = state.clone();
        let options = indexer::IndexerOptions {
            streaming: None,
            poll_interval: std::time::Duration::from_secs(config.indexer_poll_interval_secs),
            rpc_timeout: std::time::Duration::from_secs(config.indexer_rpc_timeout_secs),
            max_backoff: std::time::Duration::from_secs(config.indexer_max_backoff_secs),
            account_batch_size: config.indexer_account_batch_size,
        };
        tokio::spawn(async move {
            if let Err(err) = indexer::run_indexer(rpc_url, Arc::new(indexer_state), options).await
            {
                tracing::error!("chain indexer stopped: {err}");
            }
        });
    } else {
        tracing::warn!("chain indexer disabled via TERRA_INDEXER_ENABLED");
    }

    // Sprint F maintenance loop: TTL purge + scheduled PoP challenges.
    // Render has no cron, so the API owns this schedule: every 15 minutes it
    // deletes expired evidence and challenges replicas that are due.
    let maintenance_state = state.clone();
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(std::time::Duration::from_secs(15 * 60));
        loop {
            ticker.tick().await;
            match routes::evidence::purge_expired_evidence(&maintenance_state).await {
                Ok(purged) if purged > 0 => {
                    tracing::info!(purged, "evidence TTL purge");
                }
                Ok(_) => {}
                Err(err) => tracing::warn!(error = %err, "evidence TTL purge failed"),
            }
            match routes::documents::purge_expired_documents(&maintenance_state).await {
                Ok(purged) if purged > 0 => {
                    tracing::info!(purged, "document intake TTL purge");
                }
                Ok(_) => {}
                Err(err) => tracing::warn!(error = %err, "document intake TTL purge failed"),
            }
            match routes::providers::schedule_pop_challenges(&maintenance_state, 50).await {
                Ok(issued) if issued > 0 => {
                    tracing::info!(issued, "scheduled PoP challenges");
                }
                Ok(_) => {}
                Err(err) => tracing::warn!(error = %err, "scheduled PoP challenges failed"),
            }
        }
    });

    let addr = format!("{}:{}", config.host, config.port);
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    tracing::info!("terra-api listening on {addr}");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;
    Ok(())
}

use axum::body::Body;
use axum::http::Request as HttpRequest;
/// Security response headers applied to every API response (Sprint 012).
///
/// Defense-in-depth on the unauthenticated mirror: browsers must not be able to
/// MIME-sniff API responses (`nosniff`), frame them (`DENY`), leak referrer
/// context to third parties (`no-referrer`), or exercise browser capabilities
/// the product does not use (`Permissions-Policy`). The API surface is JSON-only
/// (plus multipart evidence/OSM ingest), so no Content-Security-Policy applies.
use sha2::{Digest, Sha256};

async fn body_hash_guard(req: HttpRequest<Body>, next: Next) -> Response {
    let (parts, body) = req.into_parts();
    let bytes = match axum::body::to_bytes(body, usize::MAX).await {
        Ok(b) => b,
        Err(_) => return StatusCode::BAD_REQUEST.into_response(),
    };
    if let Some(hdr) = parts
        .headers
        .get("x-body-hash")
        .and_then(|v| v.to_str().ok())
    {
        let actual = format!("{:x}", Sha256::digest(&bytes));
        if hdr != actual {
            return StatusCode::BAD_REQUEST.into_response();
        }
    }
    next.run(HttpRequest::from_parts(parts, Body::from(bytes)))
        .await
}

async fn security_headers(req: Request, next: Next) -> Response {
    // HSTS is only meaningful (and only safe) when the request actually arrived
    // over TLS. Terminating proxies report the original scheme in
    // `x-forwarded-proto`, so we honour that rather than the hop's own scheme.
    let forwarded_https = req
        .headers()
        .get("x-forwarded-proto")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(',').next())
        .is_some_and(|proto| proto.trim().eq_ignore_ascii_case("https"));

    let mut response = next.run(req).await;
    response.headers_mut().insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    response
        .headers_mut()
        .insert("x-frame-options", HeaderValue::from_static("DENY"));
    response
        .headers_mut()
        .insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    response.headers_mut().insert(
        "permissions-policy",
        HeaderValue::from_static("camera=(), microphone=(), geolocation=()"),
    );
    if forwarded_https {
        response.headers_mut().insert(
            "strict-transport-security",
            HeaderValue::from_static("max-age=31536000; includeSubDomains"),
        );
    }
    response
}

async fn load_geo(path: Option<&Path>) -> Result<Option<Arc<GeoData>>> {
    let Some(path) = path else {
        tracing::warn!("OSM_PBF_PATH not set, geo endpoints disabled");
        return Ok(None);
    };

    let path = path.to_path_buf();
    tracing::info!(path = %path.display(), "loading OSM road network");
    let (data, graph, building_bounds, network) = tokio::task::spawn_blocking(move || {
        let data = terra_geo::read_osm_pbf(&path)
            .with_context(|| format!("failed to parse OSM data from {}", path.display()))?;
        let graph = terra_geo::build_graph(&data);
        let network = terra_geo::NetworkGraph::build(&graph);
        let building_bounds = data.buildings.iter().map(building_bounds).collect();
        tracing::info!(
            nodes = data.nodes.len(),
            roads = data.roads.len(),
            pois = data.pois.len(),
            "OSM data loaded"
        );
        Ok::<_, anyhow::Error>((data, graph, building_bounds, network))
    })
    .await??;

    Ok(Some(Arc::new(GeoData {
        data,
        graph,
        building_bounds,
        network,
    })))
}

fn building_bounds(building: &terra_geo::BuildingFootprint) -> Option<geo::Rect<f64>> {
    let mut points = building.ring.iter();
    let first = *points.next()?;
    let (min, max) = points.fold((first, first), |(min, max), point| {
        (
            geo::Coord {
                x: min.x.min(point.x),
                y: min.y.min(point.y),
            },
            geo::Coord {
                x: max.x.max(point.x),
                y: max.y.max(point.y),
            },
        )
    });
    Some(geo::Rect::new(min, max))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::Router;
    use axum::body::Body;
    use axum::http::StatusCode;
    use axum::routing::get;
    use tower::ServiceExt;

    use crate::auth::ApiAuthority;
    use crate::routes::AppState;
    use crate::storage::StorageBackend;

    /// Minimal router with only the security-headers middleware applied.
    /// Mirrors the production composition (sans CORS/Trace/DB-backed handlers).
    fn test_router() -> Router {
        let pool = sqlx::PgPool::connect_lazy("postgres://x:x@localhost/x").unwrap();
        let state = AppState {
            pool,
            geo: None,
            api_authority: ApiAuthority(None),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: std::path::PathBuf::from("/tmp/terra-test"),
            }),
            zk: None,
        };
        Router::new()
            .route("/__security_headers_probe", get(|| async { "ok" }))
            .route(
                "/__security_headers_slow",
                get(|| async {
                    tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                    "ok"
                }),
            )
            .layer(middleware::from_fn(security_headers))
            .layer(RequestBodyLimitLayer::new(8))
            .layer(TimeoutLayer::with_status_code(
                StatusCode::REQUEST_TIMEOUT,
                std::time::Duration::from_millis(1),
            ))
            .with_state(state)
    }

    async fn probe(path: &str) -> axum::response::Response {
        test_router()
            .oneshot(
                axum::http::Request::builder()
                    .uri(path)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn ok_response_carries_security_headers() {
        let response = probe("/__security_headers_probe").await;
        assert_eq!(response.status(), StatusCode::OK);

        assert_eq!(
            response
                .headers()
                .get("x-content-type-options")
                .and_then(|v| v.to_str().ok()),
            Some("nosniff")
        );
        assert_eq!(
            response
                .headers()
                .get("x-frame-options")
                .and_then(|v| v.to_str().ok()),
            Some("DENY")
        );
        assert_eq!(
            response
                .headers()
                .get("referrer-policy")
                .and_then(|v| v.to_str().ok()),
            Some("no-referrer")
        );
        assert_eq!(
            response
                .headers()
                .get("permissions-policy")
                .and_then(|v| v.to_str().ok()),
            Some("camera=(), microphone=(), geolocation=()")
        );
    }

    #[tokio::test]
    async fn error_response_also_carries_security_headers() {
        let response = probe("/__security_headers_does_not_exist").await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert_eq!(
            response
                .headers()
                .get("x-content-type-options")
                .and_then(|v| v.to_str().ok()),
            Some("nosniff")
        );
    }

    async fn probe_with_forwarded_proto(proto: &str) -> axum::response::Response {
        test_router()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/__security_headers_probe")
                    .header("x-forwarded-proto", proto)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn hsts_header_present_for_forwarded_https() {
        let response = probe_with_forwarded_proto("https").await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response
                .headers()
                .get("strict-transport-security")
                .and_then(|v| v.to_str().ok()),
            Some("max-age=31536000; includeSubDomains")
        );
    }

    #[tokio::test]
    async fn hsts_header_honours_forwarded_proto_list() {
        let response = probe_with_forwarded_proto("https, http").await;
        assert_eq!(
            response
                .headers()
                .get("strict-transport-security")
                .and_then(|v| v.to_str().ok()),
            Some("max-age=31536000; includeSubDomains")
        );
    }

    #[tokio::test]
    async fn hsts_header_absent_for_plain_http() {
        let response = probe("/__security_headers_probe").await;
        assert!(
            response
                .headers()
                .get("strict-transport-security")
                .is_none(),
            "HSTS must not be emitted for cleartext requests"
        );

        let response = probe_with_forwarded_proto("http").await;
        assert!(
            response
                .headers()
                .get("strict-transport-security")
                .is_none(),
            "HSTS must not be emitted when the proxy reports http"
        );
    }

    #[tokio::test]
    async fn oversized_content_length_rejected_with_413() {
        let response = test_router()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/__security_headers_probe")
                    .header("content-length", "9")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
    }

    #[tokio::test]
    async fn within_limit_is_accepted() {
        let response = test_router()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/__security_headers_probe")
                    .header("content-length", "2")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn slow_request_times_out_with_408() {
        let response = test_router()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/__security_headers_slow")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::REQUEST_TIMEOUT);
    }

    async fn signed_probe(
        auth: crate::auth::SignedRequest,
        headers: axum::http::HeaderMap,
    ) -> Result<&'static str, crate::error::AppError> {
        let wallet = headers
            .get("x-wallet")
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| crate::error::AppError::unauthorized("missing x-wallet"))?;
        auth.verify_wallet(wallet, "GET", "/api/v1/__signed_probe")?;
        Ok("ok")
    }

    #[tokio::test]
    async fn privacy_middleware_does_not_consume_signed_request_replay_slot() {
        use base64::Engine as _;
        use ed25519_dalek::{Signer, SigningKey};
        use sha2::Digest as _;

        let pool = sqlx::PgPool::connect_lazy("postgres://x:x@localhost/x").unwrap();
        let state = AppState {
            pool,
            geo: None,
            api_authority: ApiAuthority(None),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: std::path::PathBuf::from("/tmp/terra-test"),
            }),
            zk: None,
        };
        let app: Router = Router::new()
            .route("/api/v1/__signed_probe", get(signed_probe))
            .layer(middleware::from_fn_with_state(
                state.clone(),
                privacy_middleware::enforce_privacy,
            ))
            .with_state(state);

        let key = SigningKey::from_bytes(&[0x77u8; 32]);
        let wallet = bs58::encode(key.verifying_key().as_bytes()).into_string();
        let timestamp = chrono::Utc::now().timestamp();
        let body_hash = hex::encode(sha2::Sha256::digest(b""));
        let payload = format!("GET\n/api/v1/__signed_probe\n{body_hash}\n{timestamp}");
        let signature = key.sign(payload.as_bytes());
        let build_request = || {
            axum::http::Request::builder()
                .uri("/api/v1/__signed_probe")
                .header(
                    "authorization",
                    format!(
                        "Signature {}",
                        base64::engine::general_purpose::STANDARD.encode(signature.to_bytes())
                    ),
                )
                .header("x-timestamp", timestamp.to_string())
                .header("x-body-hash", &body_hash)
                .header("x-wallet", &wallet)
                .body(Body::empty())
                .unwrap()
        };

        let response = app.clone().oneshot(build_request()).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);

        // The handler's replay gate still rejects a repeated request.
        let replay = app.oneshot(build_request()).await.unwrap();
        assert_eq!(replay.status(), StatusCode::UNAUTHORIZED);
    }
}
