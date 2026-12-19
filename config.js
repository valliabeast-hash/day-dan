// Client ID web của Google (không phải bí mật; Google cho phép để công khai). Để trống thì app hỏi dán vào.
// `push`: thông báo đẩy qua Firebase. Để trống (null) = TẮT, app chạy như cũ. Cách bật: claude/BAN_GIAO_DAY_DAN.md §7.
//   push: { url: 'https://daydan-push.<tên>.workers.dev', vapidKey: '…', firebase: { apiKey, authDomain, projectId, messagingSenderId, appId } }
// Dùng `self` để service worker (sw.js) cũng đọc được file này.
self.DD_CONFIG = { webClientId: '647830029272-65qot27btal2jkler1thh29vjnai95vm.apps.googleusercontent.com', push: null };
