//! Drives the real mpv sidecar headlessly: load with in/out points, eof, loop, seek, crash recovery.
//! `cargo run -p pcue-engine --example smoke -- <mpv.exe> <media file>`

use pcue_engine::{EngineCommand, EngineConfig, EngineEvent, MpvEngine};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (mpv, media) = (args[1].clone(), args[2].clone());
    let log: Arc<Mutex<Vec<(u128, String)>>> = Arc::default();
    let t0 = Instant::now();
    let sink_log = log.clone();
    let sink = Arc::new(move |ev: EngineEvent| {
        let line = serde_json::to_string(&ev).unwrap();
        if !matches!(ev, EngineEvent::Time { .. }) {
            println!("{:>6}ms  {line}", t0.elapsed().as_millis());
        }
        sink_log.lock().unwrap().push((t0.elapsed().as_millis(), line));
    });

    let engine = MpvEngine::start(EngineConfig { mpv_path: mpv.into(), log_file: None }, sink)
        .await
        .expect("engine start");
    engine.apply(EngineCommand::SetGain { gain: 5.0 }).await.unwrap();

    println!("--- load 2.0s..4.0s, expect eof ~2s later");
    let load = |looped| EngineCommand::Load {
        path: media.clone(),
        start_ms: 2000,
        end_ms: Some(4000),
        video: false,
        looped,
    };
    engine.apply(load(false)).await.unwrap();
    tokio::time::sleep(Duration::from_millis(3000)).await;
    print_times(&log, "first pass");

    println!("--- loop for ~5s, expect time to wrap back to ~2000");
    log.lock().unwrap().clear();
    engine.apply(load(true)).await.unwrap();
    tokio::time::sleep(Duration::from_millis(5000)).await;
    print_times(&log, "loop");

    println!("--- loop from 56.0s to file end (~60s), expect wrap back to ~56000");
    log.lock().unwrap().clear();
    engine
        .apply(EngineCommand::Load { path: media.clone(), start_ms: 56000, end_ms: None, video: false, looped: true })
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(6000)).await;
    print_times(&log, "start-only loop");

    println!("--- reload 2..4 looped, seek to 3500 then setLoop false, expect one eof");
    engine.apply(load(true)).await.unwrap();
    tokio::time::sleep(Duration::from_millis(500)).await;
    log.lock().unwrap().clear();
    engine.apply(EngineCommand::Seek { position_ms: 3500 }).await.unwrap();
    engine.apply(EngineCommand::SetLoop { looped: false }).await.unwrap();
    tokio::time::sleep(Duration::from_millis(1500)).await;
    print_times(&log, "after seek");

    println!("--- restart (simulated crash), expect crash + ready restarted");
    engine.restart().await;
    tokio::time::sleep(Duration::from_millis(4000)).await;
    engine.apply(load(false)).await.unwrap();
    tokio::time::sleep(Duration::from_millis(1000)).await;
    print_times(&log, "after restart");

    engine.shutdown().await;
}

fn print_times(log: &Arc<Mutex<Vec<(u128, String)>>>, label: &str) {
    let log = log.lock().unwrap();
    let times: Vec<String> = log
        .iter()
        .filter(|(_, l)| l.contains("\"time\""))
        .map(|(_, l)| {
            let v: serde_json::Value = serde_json::from_str(l).unwrap();
            v["positionMs"].to_string()
        })
        .collect();
    let step = (times.len() / 12).max(1);
    let sample: Vec<&String> = times.iter().step_by(step).collect();
    println!("  [{label}] {} time events, sample: {:?}", times.len(), sample);
}
