//! Keeps the PC and displays awake while a cue plays or a schedule is pending.

use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;

pub struct KeepAwake {
    tx: Mutex<Sender<bool>>,
}

impl KeepAwake {
    /// The Windows flag is per-thread, so one long-lived thread owns it.
    pub fn new() -> Self {
        let (tx, rx) = channel::<bool>();
        std::thread::Builder::new()
            .name("pcue-keep-awake".into())
            .spawn(move || {
                let mut active = false;
                while let Ok(want) = rx.recv() {
                    if want != active {
                        active = want;
                        set_platform(active);
                    }
                }
                set_platform(false);
            })
            .expect("spawn keep-awake thread");
        Self { tx: Mutex::new(tx) }
    }

    pub fn set(&self, active: bool) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(active);
        }
    }
}

#[cfg(windows)]
fn set_platform(active: bool) {
    use windows_sys::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
    };
    unsafe {
        SetThreadExecutionState(if active {
            ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
        } else {
            ES_CONTINUOUS
        });
    }
}

#[cfg(not(windows))]
fn set_platform(_active: bool) {}
