//! Apple's continuous corner in the Mac app. The styles already ask for it with CSS `corner-shape` (ui/src/v2/corner.ts). The Mac's web engine can draw that but ships it
//! switched off, so it is switched on for the app's own webview before its page is read: borders and shadows stay whole, with no mask and nothing to redraw on a resize.
//! The switch is WebKit's own list of features, not a public API. Where a macOS has no such switch nothing happens, and the styles keep the plain round corner.

use objc2::runtime::{AnyClass, AnyObject};
use objc2::{class, msg_send, sel};
use std::ffi::{c_char, CStr};

const FEATURE: &[u8] = b"CSSCornerShapeEnabled";

/// True when the switch was found and turned on.
///
/// # Safety
/// `view` is a live WKWebView, and the caller is on the main thread.
pub unsafe fn switch_on(view: *mut AnyObject) -> bool {
    let config: *mut AnyObject = msg_send![view, configuration];
    let preferences: *mut AnyObject = msg_send![config, preferences];
    let list: &AnyClass = class!(WKPreferences);
    let listed: bool = msg_send![list, respondsToSelector: sel!(_features)];
    let settable: bool = msg_send![preferences, respondsToSelector: sel!(_setEnabled:forFeature:)];
    if !listed || !settable {
        return false;
    }
    let features: *mut AnyObject = msg_send![list, _features];
    let count: usize = msg_send![features, count];
    for i in 0..count {
        let feature: *mut AnyObject = msg_send![features, objectAtIndex: i];
        let key: *mut AnyObject = msg_send![feature, key];
        let text: *const c_char = msg_send![key, UTF8String];
        if !text.is_null() && CStr::from_ptr(text).to_bytes() == FEATURE {
            let _: () = msg_send![preferences, _setEnabled: true, forFeature: feature];
            return true;
        }
    }
    false
}
