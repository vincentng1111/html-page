const id = new URLSearchParams(location.search).get('id');
const status = document.getElementById('view-status');
const frame = document.getElementById('frame');

try {
  const library = await connectLibrary();
  const entry = await library.load(id);
  if (!entry) throw new Error('找不到這份網頁，可能已被移除。');
  frame.srcdoc = entry.html;
  frame.title = entry.title;
  document.title = `${entry.title}｜HTML 網頁庫`;
  document.getElementById('page-title').textContent = entry.title;
  status.hidden = true;
  frame.hidden = false;
} catch (error) {
  status.textContent = error.message || '無法開啟網頁，請稍後再試。';
}
import { connectLibrary } from './library-store.js';

