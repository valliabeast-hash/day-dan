// Client ID web của Google (không phải bí mật; Google cho phép để công khai). Để trống thì app hỏi dán vào.
// `push`: thông báo đẩy qua Firebase. Bật 20/12/2026 (Minh). Để null = TẮT, app chạy như cũ. Cách bật: claude/BAN_GIAO_DAY_DAN.md §7.
//   push: { url: 'https://daydan-push.<tên>.workers.dev', vapidKey: '…', firebase: { apiKey, authDomain, projectId, messagingSenderId, appId } }
// Dùng `self` để service worker (sw.js) cũng đọc được file này.
self.DD_CONFIG = { webClientId: '647830029272-65qot27btal2jkler1thh29vjnai95vm.apps.googleusercontent.com', push: {
  url: 'https://daydan-push.valliabeast.workers.dev',
  vapidKey: 'BN4zkkOJKDs4Wk3R0eB6LB4GPhKvDcyC1tXHmSdc8nHDqsQi3lXS7GENZwWd8f0Wp04f6UDs93wAISXDH1u-Rdw',
  firebase: { apiKey: 'AIzaSyDzeY64Ym2PpPl6nNPmEWF4Kxc2L8Ie8as', authDomain: 'project-f26892b8-7f0c-444e-aab.firebaseapp.com', projectId: 'project-f26892b8-7f0c-444e-aab', messagingSenderId: '647830029272', appId: '1:647830029272:web:6064fdac11ffec56d8e8ad' },
} };
