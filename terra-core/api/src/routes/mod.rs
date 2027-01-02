use axum::Router;

pub mod activity;
pub mod assemblies;
pub mod assets;
pub mod authority_registry;
pub mod components;
pub mod cross_border;
pub mod demo_scenarios;
pub mod derived;
pub mod disputes;
pub mod documents;
pub mod escrows;
pub mod evidence;
pub mod fusion;
pub mod geo;
pub mod health;
pub mod identities;
pub mod institutional_signing;
pub mod manifests;
pub mod mirror;
pub mod offline;
pub mod ogc;
pub mod parcels;
pub mod pilot_zones;
pub mod pq;
pub mod pq_custody;
pub mod privacy;
pub mod providers;
pub mod reconstruction;
pub mod reconstruction_amendment;
pub mod recovery;
pub mod rights;
pub mod runtime;
pub mod settlement;
pub mod spatial;
pub mod spatial_accounts;
pub mod staking;
pub mod stories;
pub mod subdivision;
pub mod threshold_credentials;
pub mod vaults;
pub mod workers;
pub mod world_registry;
pub mod zk_proofs;

pub use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .nest("/parcels", parcels::router())
        .nest("/assets", assets::router())
        .nest("/identities", identities::router())
        .nest("/offline", offline::router())
        .nest("/institutional", institutional_signing::router())
        .nest("/assemblies", assemblies::router())
        .nest("/authority-registry", authority_registry::router())
        .nest("/components", components::router())
        .nest("/manifests", manifests::router())
        .nest("/mirror", mirror::router())
        .nest("/providers/settlement", settlement::router())
        .nest("/providers", providers::router())
        .nest("/runtime", runtime::router())
        .nest("/vaults", vaults::router())
        .nest("/disputes", disputes::router())
        .nest("/escrows", escrows::router())
        .nest("/rights", rights::router())
        .nest("/cross-border", cross_border::router())
        .nest("/subdivision", subdivision::router())
        .nest("/staking", staking::router())
        .nest("/zk", zk_proofs::router())
        .nest("/spatial", spatial::router())
        .nest("/spatial-accounts", spatial_accounts::router())
        // stories.rs owns absolute paths (/stories, /exports/{id}).
        .merge(stories::router())
        .nest("/geo", geo::router())
        .nest("/ogc", ogc::router())
        .nest("/fusion", fusion::router())
        .nest("/pilot-zones", pilot_zones::router())
        .nest("/pq", pq::router())
        .nest("/pq-custody", pq_custody::router())
        .nest("/privacy", privacy::router())
        .nest("/world-registry", world_registry::router())
        .nest("/recovery", recovery::router())
        .nest("/credentials", threshold_credentials::router())
        .nest("/evidence", evidence::router())
        .nest("/documents", documents::router())
        .nest(
            "/reconstruction",
            reconstruction::router().merge(reconstruction_amendment::router()),
        )
        .merge(workers::router())
        .nest("/derived", derived::router())
        .nest("/demo", demo_scenarios::router())
        .nest("/activity", activity::router())
}

#[cfg(test)]
pub(crate) mod test_support {
    use crate::auth::{OptionalSignedRequest, SignedRequest};
    use crate::privacy;
    use crate::state::AppState;
    use crate::storage::StorageBackend;
    use axum::extract::OriginalUri;
    use axum::http::{HeaderMap, HeaderValue};
    use ed25519_dalek::{Signer, SigningKey};
    use sqlx::PgPool;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicI64, Ordering};
    use uuid::Uuid;

    static NONCE: AtomicI64 = AtomicI64::new(0);

    pub(crate) async fn pool() -> Option<PgPool> {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed route privacy test: DATABASE_URL is not set");
            return None;
        };
        Some(
            PgPool::connect(&database_url)
                .await
                .expect("connect test database"),
        )
    }

    pub(crate) fn state(pool: PgPool) -> AppState {
        AppState {
            pool,
            geo: None,
            api_authority: crate::auth::ApiAuthority(None),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: std::env::temp_dir().join(format!("terra-route-privacy-{}", Uuid::new_v4())),
            }),
            zk: None,
        }
    }

    pub(crate) fn wallet(key: &SigningKey) -> String {
        bs58::encode(key.verifying_key().as_bytes()).into_string()
    }

    fn signed_request(
        key: &SigningKey,
        method: &str,
        path: &str,
        wallet: Option<&str>,
    ) -> (OptionalSignedRequest, HeaderMap) {
        let digest = hex::encode([0x7au8; 32]);
        let timestamp = chrono::Utc::now().timestamp() + NONCE.fetch_add(1, Ordering::Relaxed);
        let payload = format!("{method}\n{path}\n{digest}\n{timestamp}");
        let request = SignedRequest {
            signature: key.sign(payload.as_bytes()),
            timestamp,
            body_hash_hex: digest,
        };
        let mut headers = HeaderMap::new();
        if let Some(wallet) = wallet {
            headers.insert(
                "x-wallet",
                HeaderValue::from_str(wallet).expect("wallet header"),
            );
        }
        (OptionalSignedRequest(Some(request)), headers)
    }

    pub(crate) fn signed_wallet(
        key: &SigningKey,
        path: &str,
    ) -> (OptionalSignedRequest, HeaderMap) {
        signed_request(key, "GET", path, Some(&wallet(key)))
    }

    pub(crate) fn signed_authority(
        key: &SigningKey,
        path: &str,
    ) -> (OptionalSignedRequest, HeaderMap) {
        signed_request(key, "GET", path, None)
    }

    pub(crate) fn uri(path: &str) -> OriginalUri {
        OriginalUri(path.parse().expect("request uri"))
    }

    pub(crate) async fn seed_parcel(
        pool: &PgPool,
        name: &str,
        holder: &str,
        onchain_id: &str,
    ) -> Uuid {
        seed_parcel_at(pool, name, holder, onchain_id, 11.5, 3.8).await
    }

    pub(crate) async fn seed_parcel_at(
        pool: &PgPool,
        name: &str,
        holder: &str,
        onchain_id: &str,
        lon: f64,
        lat: f64,
    ) -> Uuid {
        let parcel_id: Uuid =
            match sqlx::query_scalar("SELECT id FROM parcels WHERE onchain_id = $1")
                .bind(onchain_id)
                .fetch_optional(pool)
                .await
                .expect("check parcel")
            {
                Some(id) => id,
                None => sqlx::query_scalar(
                    "INSERT INTO parcels (name, status, geometry, onchain_id) \
                 VALUES ($1, 'active', \
                         ST_SetSRID(ST_MakeEnvelope( \
                             $3::double precision, $4::double precision, \
                             $5::double precision, $6::double precision, 4326), 4326), \
                         $2) \
                 ON CONFLICT (onchain_id) WHERE onchain_id IS NOT NULL DO UPDATE SET \
                     name = EXCLUDED.name, \
                     status = EXCLUDED.status, \
                     geometry = EXCLUDED.geometry \
                 RETURNING id",
                )
                .bind(name)
                .bind(onchain_id)
                .bind(lon)
                .bind(lat)
                .bind(lon + 0.001)
                .bind(lat + 0.001)
                .fetch_one(pool)
                .await
                .expect("seed parcel"),
            };
        sqlx::query(
            "INSERT INTO parcel_ownership (parcel_id, holder) VALUES ($1, $2) \
             ON CONFLICT (parcel_id) DO UPDATE SET holder = EXCLUDED.holder, updated_at = now()",
        )
        .bind(parcel_id)
        .bind(holder)
        .execute(pool)
        .await
        .expect("seed parcel ownership");
        parcel_id
    }

    pub(crate) async fn seed_privacy_state(pool: &PgPool, subject: &str, state: i16) {
        sqlx::query(
            "INSERT INTO privacy_states (subject, version, state, chain_verified) \
             VALUES ($1, 1, $2, TRUE) \
             ON CONFLICT (subject, version) DO UPDATE SET state = EXCLUDED.state",
        )
        .bind(subject)
        .bind(state)
        .execute(pool)
        .await
        .expect("seed privacy state");
    }

    pub(crate) async fn cleanup(pool: &PgPool, parcels: &[Uuid], privacy_subjects: &[String]) {
        let mut variants: Vec<String> = privacy_subjects
            .iter()
            .flat_map(|subject| privacy::subject_variants(subject))
            .collect();
        variants.sort();
        variants.dedup();
        if !variants.is_empty() {
            sqlx::query("DELETE FROM privacy_local_measures WHERE subject = ANY($1)")
                .bind(&variants)
                .execute(pool)
                .await
                .expect("cleanup local measures");
            sqlx::query("DELETE FROM privacy_states WHERE subject = ANY($1)")
                .bind(&variants)
                .execute(pool)
                .await
                .expect("cleanup privacy states");
        }
        if !parcels.is_empty() {
            sqlx::query("DELETE FROM parcels WHERE id = ANY($1)")
                .bind(parcels)
                .execute(pool)
                .await
                .expect("cleanup parcels");
        }
    }
}
