//! Programs Roundtable starts (AI apps, tool servers, project commands) end when
//! Roundtable ends, even after a crash or End task.
//!
//! How: on Windows every such program joins one "job object" that is set to end all of
//! its programs when the last handle to it closes. Roundtable holds that handle, so when
//! Roundtable's process goes away for any reason, Windows ends the programs too, along
//! with anything they started (npx starts node, for example).
//! Elsewhere this does nothing: those programs are still stopped on normal exit.

#[cfg(windows)]
mod imp {
    use std::os::windows::io::AsRawHandle;
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    struct Job(HANDLE);
    // The handle is only passed to Windows calls that are safe from any thread.
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    fn job() -> Option<&'static Job> {
        static JOB: OnceLock<Option<Job>> = OnceLock::new();
        JOB.get_or_init(|| unsafe {
            let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if handle.is_null() {
                return None;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                &info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION as *const core::ffi::c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok == 0 {
                return None;
            }
            // Never closed on purpose: it closes when Roundtable's process ends, which is the point.
            Some(Job(handle))
        })
        .as_ref()
    }

    /// Add a program Roundtable just started to the job. If Windows refuses, the program
    /// still runs and is stopped the usual way (Stop, Remove, normal exit).
    pub fn adopt(child: &std::process::Child) {
        if let Some(job) = job() {
            unsafe {
                AssignProcessToJobObject(job.0, child.as_raw_handle() as HANDLE);
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn adopt(_child: &std::process::Child) {}
}

pub use imp::adopt;
