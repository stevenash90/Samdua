// Trang báo mất mạng (do service worker trả khi không tải được trang chính). Tách file riêng vì CSP không cho script nội tuyến.
document.getElementById('retry').onclick = () => location.reload();
window.addEventListener('online', () => location.reload());
