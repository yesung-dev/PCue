//! Output window check: show video on a monitor, turn output off, then on again.
//! `cargo run -p pcue-engine --example output -- <mpv.exe> <video> <x> <y> <w> <h>`

use pcue_engine::{EngineCommand, EngineConfig, EngineEvent, MpvEngine, Rect};
use std::sync::Arc;
use std::time::Duration;

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let a: Vec<String> = std::env::args().collect();
    let bounds = Rect {
        x: a[3].parse().unwrap(),
        y: a[4].parse().unwrap(),
        width: a[5].parse().unwrap(),
        height: a[6].parse().unwrap(),
    };
    let sink = Arc::new(|ev: EngineEvent| {
        if !matches!(ev, EngineEvent::Time { .. }) {
            println!("{}", serde_json::to_string(&ev).unwrap());
        }
    });
    let engine = MpvEngine::start(EngineConfig { mpv_path: a[1].clone().into(), log_file: None }, sink)
        .await
        .unwrap();
    engine.apply(EngineCommand::SetGain { gain: 0.0 }).await.unwrap();

    println!("PHASE output-on-idle");
    engine.apply(EngineCommand::SetOutput { bounds: Some(bounds) }).await.unwrap();
    tokio::time::sleep(Duration::from_secs(4)).await;

    println!("PHASE playing");
    engine
        .apply(EngineCommand::Load { path: a[2].clone(), start_ms: 0, end_ms: None, video: true, looped: false })
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_secs(4)).await;

    println!("PHASE output-off");
    engine.apply(EngineCommand::SetOutput { bounds: None }).await.unwrap();
    tokio::time::sleep(Duration::from_secs(3)).await;

    println!("PHASE output-on-again");
    engine.apply(EngineCommand::SetOutput { bounds: Some(bounds) }).await.unwrap();
    tokio::time::sleep(Duration::from_secs(4)).await;

    println!("PHASE done");
    engine.shutdown().await;
}
