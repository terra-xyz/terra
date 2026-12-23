use axum::Json;
use axum::extract::State;
use serde_json::{Value, json};

use crate::state::AppState;
use crate::zk::ZkMode;

pub async fn health(State(state): State<AppState>) -> Json<Value> {
    let db_ok = sqlx::query_scalar::<_, bool>("SELECT true")
        .fetch_one(&state.pool)
        .await
        .is_ok();

    let storage = state.storage.status();
    let zk_mode = match &state.zk {
        None => "disabled",
        Some(runtime) => match runtime.mode() {
            ZkMode::Development => "development",
            ZkMode::Production => "production",
        },
    };

    Json(json!({
        "status": if db_ok { "ok" } else { "degraded" },
        "database": if db_ok { "up" } else { "down" },
        "osm_loaded": state.geo.is_some(),
        "storage": {
            "backend": storage.backend,
            "replicas": storage.replicas,
            "durable": storage.durable,
        },
        "vrf_oracle_configured": state.vrf_oracle_pubkey.is_some(),
        "zk_mode": zk_mode,
    }))
}
