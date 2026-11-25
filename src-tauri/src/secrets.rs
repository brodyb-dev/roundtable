// secrets.rs – keeps API keys unreadable on disk.
//
// NEW CONCEPT – DPAPI ("Data Protection API") is built into Windows. It locks
// bytes with a secret tied to the signed-in Windows user, so the locked text
// in api-keys.json is useless if the file is copied to another PC or read by
// another user. Unlocking needs no password from the person: Windows does it
// because they're already signed in.
//
// On Mac and Linux there's no DPAPI. There the text is only encoded (not
// encrypted), and the keys file is made readable by its owner only (chmod 600).
//
// The locked text starts with a tag so we always know how to unlock it:
//   "d1:" + base64  = DPAPI (Windows)
//   "p1:" + base64  = plain, owner-only file (Mac/Linux)

use crate::{base64_decode, base64_encode};

/// Extra bytes mixed into DPAPI, so another program of the same user can't
/// unlock the text just by calling DPAPI without knowing them.
#[cfg(windows)]
const ENTROPY: &[u8] = b"roundtable-api-keys-v1";

#[cfg(windows)]
fn dpapi(data: &[u8], lock: bool) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};

    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let entropy = CRYPT_INTEGER_BLOB { cbData: ENTROPY.len() as u32, pbData: ENTROPY.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // `unsafe`: we call a Windows function directly. The pointers above stay
    // valid for the whole call, and Windows gives back memory we free below.
    let ok = unsafe {
        if lock {
            CryptProtectData(&input, std::ptr::null(), &entropy, std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        } else {
            CryptUnprotectData(&input, std::ptr::null_mut(), &entropy, std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        }
    };
    if ok == 0 {
        return Err(if lock { "Windows couldn't lock your keys." } else { "Windows couldn't unlock your saved keys. They may have been saved by another Windows user or PC." }.to_string());
    }
    if output.pbData.is_null() {
        return Err("Windows gave back no data for your keys.".to_string());
    }
    let bytes = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    unsafe { LocalFree(output.pbData as _) };
    Ok(bytes)
}

/// Lock text (the keys as JSON) for saving.
#[tauri::command]
pub fn protect_text(text: String) -> Result<String, String> {
    #[cfg(windows)]
    {
        Ok(format!("d1:{}", base64_encode(&dpapi(text.as_bytes(), true)?)))
    }
    #[cfg(not(windows))]
    {
        Ok(format!("p1:{}", base64_encode(text.as_bytes())))
    }
}

/// Unlock text saved by `protect_text`.
#[tauri::command]
pub fn unprotect_text(locked: String) -> Result<String, String> {
    let bad = || "The saved keys are damaged. Add your keys again in Settings.".to_string();
    let (tag, body) = locked.split_once(':').ok_or_else(bad)?;
    let bytes = base64_decode(body).ok_or_else(bad)?;
    let plain = match tag {
        #[cfg(windows)]
        "d1" => dpapi(&bytes, false)?,
        "p1" => bytes,
        _ => return Err(bad()),
    };
    String::from_utf8(plain).map_err(|_| bad())
}

/// Mac/Linux: make the keys file readable and writable by its owner only.
/// (On Windows the file sits in the user's own AppData folder, and its
/// contents are locked with DPAPI, so nothing is needed.)
#[tauri::command]
pub fn secure_keys_file(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        use tauri::Manager;
        let path = app.path().app_data_dir().map_err(|e| e.to_string())?.join("api-keys.json");
        if path.exists() {
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).map_err(|e| format!("Couldn't protect the keys file ({e})."))?;
        }
    }
    let _ = app;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn locks_and_unlocks() {
        let secret = r#"{"claude":"sk-ant-test-0000"}"#.to_string();
        let locked = protect_text(secret.clone()).unwrap();
        assert!(!locked.contains("sk-ant"), "the key must not be readable in the locked text");
        assert_eq!(unprotect_text(locked).unwrap(), secret);
    }

    #[test]
    fn rejects_damaged_text() {
        assert!(unprotect_text("nonsense".into()).is_err());
        assert!(unprotect_text("zz:abcd".into()).is_err());
        assert!(unprotect_text("d1:!!!!".into()).is_err());
    }
}
