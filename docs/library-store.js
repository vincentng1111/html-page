const filePattern = /^[0-9a-f]{32}\.txt$/;
const pageColumns = 'id,title,filename,file';

const localStore = {
  local: window.htmlLibraryCanEdit === true,
  async list() {
    const response = await fetch('library.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error('無法讀取網頁清單。');
    return response.json();
  },
  async load(id) {
    const entry = (await this.list()).find((page) => page.id === id);
    if (!entry) return null;
    if (!filePattern.test(entry.file)) throw new Error('這份網頁的檔案位置無效。');
    const response = await fetch(`pages/${entry.file}`, { cache: 'no-cache' });
    if (!response.ok) throw new Error('無法載入網頁內容，請重新整理後再試。');
    return { ...entry, html: await response.text() };
  },
  async change(method, entry, data) {
    const path = entry ? `api/pages/${entry.id}` : 'api/pages';
    const response = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '儲存失敗，請再試一次。');
    return result;
  },
};

function read(result, message) {
  if (result.error) throw new Error(message);
  return result.data;
}

function cloudStore(client) {
  const pages = () => client.from('html_library_pages');
  const files = client.storage.from('html-library');

  async function loadEntry(id) {
    return read(await pages().select(pageColumns).eq('id', id).maybeSingle(), '無法讀取網頁資料。');
  }

  async function removeUnlinked(file) {
    try {
      await files.remove([file]);
    } catch {
      // Once unlinked, the file is inaccessible to visitors even if cleanup fails.
    }
  }

  function checkWrite(result) {
    if (!read(result, '無法儲存變更。請確認仍有管理權限，再重新整理清單。')) {
      throw new Error('這份網頁已被修改或刪除，請重新整理清單。');
    }
  }

  return {
    auth: client.auth,
    async canEdit(id) {
      const result = await client.from('html_library_admins').select('user_id').eq('user_id', id).maybeSingle();
      return Boolean(read(result, '目前無法確認管理權限，請重新登入。'));
    },
    async list() {
      const allPages = [];
      const batch = 200;
      for (let offset = 0; ; offset += batch) {
        const entries = read(await pages().select(pageColumns)
          .order('created_at', { ascending: false }).order('id').range(offset, offset + batch - 1),
        '無法讀取線上網頁清單。');
        allPages.push(...entries);
        if (entries.length < batch) return allPages;
      }
    },
    async load(id) {
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
      const entry = await loadEntry(id);
      if (!entry) return null;
      let result = await files.download(entry.file, {}, { cache: 'no-store' });
      if (!result.error) return { ...entry, html: await result.data.text() };
      const updated = await loadEntry(id);
      if (!updated) return null;
      if (updated.file !== entry.file) result = await files.download(updated.file, {}, { cache: 'no-store' });
      const html = await read(result, '無法載入網頁內容，請重新整理後再試。').text();
      return { ...updated, html };
    },
    async change(method, entry, data) {
      if (method === 'PATCH') {
        checkWrite(await pages().update({ title: data.title }).eq('id', entry.id).select('id').maybeSingle());
      } else if (method === 'DELETE') {
        checkWrite(await pages().delete().eq('id', entry.id).eq('file', entry.file).select('id').maybeSingle());
        await removeUnlinked(entry.file);
      } else {
        const id = entry?.id ?? crypto.randomUUID();
        const file = `${crypto.randomUUID().replaceAll('-', '')}.txt`;
        const blob = new Blob([data.html], { type: 'text/plain' });
        read(await files.upload(file, blob, { contentType: 'text/plain', cacheControl: '0' }),
          '無法上傳 HTML 檔案，請確認檔案大小及管理權限。');
        try {
          const fields = { file, filename: data.filename };
          if (entry) {
            checkWrite(await pages().update(fields).eq('id', id).eq('file', entry.file).select('id').maybeSingle());
          } else {
            checkWrite(await pages().insert({ ...fields, id, title: data.title }).select('id').maybeSingle());
          }
        } catch (error) {
          // Storage policy prevents deleting a file if the DB committed before a network failure.
          await removeUnlinked(file);
          throw error;
        }
        if (entry) await removeUnlinked(entry.file);
      }
      return this.list();
    },
  };
}

export async function connectLibrary() {
  const config = window.htmlLibrarySupabase;
  if (localStore.local || !config?.url || !config.publishableKey) return localStore;
  if (!config.publishableKey.startsWith('sb_publishable_')) {
    throw new Error('請在網站設定填入 Supabase Publishable Key。');
  }
  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1';
    script.onload = resolve;
    script.onerror = () => reject(new Error('無法連線至登入服務，請重新整理後再試。'));
    document.head.append(script);
  });
  return cloudStore(window.supabase.createClient(config.url, config.publishableKey));
}
