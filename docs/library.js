import { connectLibrary } from './library-store.js';

const $ = (id) => document.getElementById(id);
const list = $('pages');
const fileInput = $('file');
const replacement = $('replacement');
const editor = $('editor');
const confirmation = $('confirm-delete');
let entries = [];
let library;
let editable = false;
let pending = false;
let replacing;
let editing;
let deleting;

function showNotice(message, error = false) {
  const notice = $('notice');
  notice.textContent = message;
  notice.classList.toggle('error', error);
  notice.hidden = false;
}

function shareLink(id) {
  return `view.html?id=${encodeURIComponent(id)}`;
}

function element(tag, className, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function action(text, callback, className = '') {
  const button = element('button', className, text);
  button.type = 'button';
  button.addEventListener('click', callback);
  return button;
}

function render() {
  list.replaceChildren();
  $('count').textContent = `共 ${entries.length} 份`;
  $('empty').hidden = entries.length > 0;
  for (const entry of entries) {
    const row = element('li', 'row');
    const title = element('a', '', entry.title);
    title.href = shareLink(entry.id);
    const icon = element('span', 'document-icon', '</>');
    icon.setAttribute('aria-hidden', 'true');
    const details = element('div', 'entry-text');
    details.append(title, element('p', '', entry.filename));
    const summary = element('div', 'entry');
    summary.append(icon, details);
    const buttons = element('div', 'actions');
    buttons.append(action('複製連結', () => copyLink(entry.id)));
    if (editable) {
      buttons.append(
        action('重新命名', () => {
          editing = entry.id;
          $('edit-title').value = entry.title;
          editor.showModal();
        }),
        action('替換檔案', () => {
          replacing = entry.id;
          replacement.click();
        }),
        action('刪除', () => {
          deleting = entry.id;
          $('delete-text').textContent = `要移除「${entry.title}」嗎？原有連結將無法開啟。`;
          confirmation.showModal();
        }, 'delete-button'),
      );
    }
    row.append(summary, buttons);
    list.append(row);
  }
}

async function copyLink(id) {
  const url = new URL(shareLink(id), document.baseURI).href;
  try {
    await navigator.clipboard.writeText(url);
    showNotice('已複製網頁連結。');
  } catch {
    showNotice(url);
  }
}

async function mutate(operation, message) {
  if (pending) return;
  pending = true;
  $('upload').setAttribute('aria-busy', 'true');
  $('pick').disabled = true;
  for (const button of list.querySelectorAll('button')) button.disabled = true;
  try {
    const [method, id, data] = await operation();
    const entry = entries.find((item) => item.id === id);
    if (id && !entry) throw new Error('找不到這份網頁，請重新整理清單。');
    entries = await library.change(method, entry, data);
    render();
    showNotice(message);
  } catch (error) {
    showNotice(error.message || '操作失敗，請再試一次。', true);
  } finally {
    pending = false;
    $('upload').removeAttribute('aria-busy');
    $('pick').disabled = false;
    for (const button of list.querySelectorAll('button')) button.disabled = false;
  }
}

function saveFile(file, id) {
  if (!file) return;
  mutate(async () => {
    if (!/\.html?$/i.test(file.name)) throw new Error('請選擇 .html 或 .htm 檔案。');
    if (file.size > 10 * 1024 * 1024) throw new Error('檔案大小上限為 10 MB。');
    let html;
    try {
      html = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    } catch {
      throw new Error('請先將 HTML 儲存為 UTF-8 編碼，再上傳。');
    }
    if (!html.trim()) throw new Error('HTML 檔案內容是空白的。');
    const template = document.createElement('template');
    template.innerHTML = html;
    const title = template.content.querySelector('title')?.textContent.trim().replace(/\s+/g, ' ')
      || file.name.replace(/\.html?$/i, '');
    return [id ? 'PUT' : 'POST', id, { filename: file.name, html, title: Array.from(title).slice(0, 160).join('') || file.name }];
  }, id ? '已替換檔案，網頁連結已保留。' : '已新增網頁。');
}

function updateMode(canEdit) {
  editable = canEdit;
  document.querySelector('h1').textContent = editable ? '網頁管理' : '網頁清單';
  $('list-title').textContent = editable ? '網頁清單' : '已發布的網頁';
  $('intro-text').textContent = editable ? '集中存放、預覽和管理你的單檔 HTML 網頁。' : '瀏覽已發布的單檔 HTML 網頁。';
  $('empty-text').textContent = editable ? '上傳第一份 HTML，開始建立你的網頁庫。' : '發布的網頁會顯示在這裡。';
  $('upload-title').textContent = library?.auth ? '上傳並發布 HTML 網頁' : '新增 HTML 網頁';
  $('upload').hidden = !editable;
  render();
}

function bindEditor() {
  $('pick').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    saveFile(fileInput.files[0]);
    fileInput.value = '';
  });
  replacement.addEventListener('change', () => {
    saveFile(replacement.files[0], replacing);
    replacement.value = '';
  });
  const drop = $('upload');
  drop.addEventListener('dragover', (event) => {
    event.preventDefault();
    drop.classList.add('dragging');
  });
  drop.addEventListener('dragleave', (event) => {
    if (!drop.contains(event.relatedTarget)) drop.classList.remove('dragging');
  });
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    drop.classList.remove('dragging');
    const files = event.dataTransfer.files;
    if (files.length > 1) {
      showNotice('每次請放入一份 HTML 檔案。', true);
      return;
    }
    saveFile(files[0]);
  });
  $('cancel-edit').addEventListener('click', () => editor.close());
  $('edit-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const title = $('edit-title').value.trim();
    if (!title) {
      $('edit-title').value = '';
      $('edit-title').reportValidity();
      return;
    }
    editor.close();
    mutate(() => ['PATCH', editing, { title }], '已更新網頁名稱。');
  });
  $('cancel-delete').addEventListener('click', () => confirmation.close());
  $('delete-form').addEventListener('submit', (event) => {
    event.preventDefault();
    confirmation.close();
    mutate(() => ['DELETE', deleting, {}], '已刪除網頁。');
  });
}

function bindLogin() {
  const account = $('account');
  const login = $('login');
  const auth = library.auth;
  let authRevision = 0;
  let signedIn = false;
  account.hidden = false;
  auth.onAuthStateChange((_event, session) => {
    const revision = ++authRevision;
    signedIn = Boolean(session);
    account.textContent = signedIn ? '登出' : '管理員登入';
    if (!signedIn) {
      updateMode(false);
      return;
    }
    // Do not call another Supabase method while its auth callback holds the session lock.
    setTimeout(async () => {
      try {
        const allowed = await library.canEdit(session.user.id);
        if (revision !== authRevision) return;
        updateMode(allowed);
        if (!allowed) showNotice('這個帳號沒有網頁庫管理權限。', true);
      } catch (error) {
        if (revision !== authRevision) return;
        updateMode(false);
        showNotice(error.message, true);
      }
    }, 0);
  });
  account.addEventListener('click', async () => {
    if (!signedIn) {
      $('login-notice').hidden = true;
      login.showModal();
      return;
    }
    try {
      const { error } = await auth.signOut({ scope: 'local' });
      if (error) throw error;
      showNotice('已登出。');
    } catch {
      showNotice('目前無法登出，請再試一次。', true);
    }
  });
  $('cancel-login').addEventListener('click', () => login.close());
  login.addEventListener('close', () => { $('login-password').value = ''; });
  $('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('sign-in').disabled = true;
    $('login-notice').hidden = true;
    try {
      const { error } = await auth.signInWithPassword({
        email: $('login-email').value.trim(),
        password: $('login-password').value,
      });
      if (error) throw error;
      login.close();
      $('notice').hidden = true;
    } catch {
      $('login-notice').textContent = '登入失敗，請核對電郵和密碼後再試。';
      $('login-notice').hidden = false;
    } finally {
      $('sign-in').disabled = false;
    }
  });
}

try {
  library = await connectLibrary();
  updateMode(false);
  bindEditor();
  try {
    entries = await library.list();
  } catch (error) {
    showNotice(error.message, true);
  }
  $('mode').hidden = !library.local;
  updateMode(library.local);
  if (library.auth) bindLogin();
} catch (error) {
  updateMode(false);
  showNotice(error.message || '無法連線至網頁庫。', true);
}

