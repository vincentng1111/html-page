"""Run the local HTML library manager with data outside the publishing directory."""

import argparse
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from threading import Lock
from urllib.parse import unquote, urlsplit
from uuid import uuid4


MAX_FILE_BYTES = 10 * 1024 * 1024
PAGE_PATH = re.compile(r"/api/pages(?:/([0-9a-f]{32}))?")
PAGE_FILE = re.compile(r"[0-9a-f]{32}\.txt")


class TitleParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_title = False
        self.done = False
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag == 'title' and not self.done:
            self.in_title = True

    def handle_data(self, data):
        if self.in_title:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == 'title' and self.in_title:
            self.in_title = False
            self.done = True


def atomic_write(path, text):
    temp = NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False)
    temp_path = Path(temp.name)
    try:
        with temp:
            temp.write(text)
        temp_path.replace(path)
    finally:
        temp_path.unlink(missing_ok=True)


class Library:
    def __init__(self, directory):
        self.directory = directory
        self.manifest = directory / 'library.json'
        self.pages = directory / 'pages'
        self.lock = Lock()
        directory.mkdir(parents=True, exist_ok=True)
        if not self.manifest.exists():
            atomic_write(self.manifest, '[]\n')

    def change(self, method, identifier, data):
        with self.lock:
            entries = json.loads(self.manifest.read_text(encoding='utf-8'))
            entry = next((item for item in entries if item['id'] == identifier), None)
            if identifier and entry is None:
                raise LookupError('找不到這份網頁。')
            previous = None
            new_path = None
            if method in {'POST', 'PUT'}:
                filename = data.get('filename')
                html = data.get('html')
                if (not isinstance(filename, str) or len(filename) > 255
                        or re.search(r'[/\\\x00-\x1f]', filename)
                        or not re.search(r'\.html?$', filename, re.IGNORECASE)):
                    raise ValueError('請選擇 .html 或 .htm 檔案。')
                if not isinstance(html, str) or not html.strip():
                    raise ValueError('HTML 檔案內容是空白的。')
                if len(html.encode('utf-8')) > MAX_FILE_BYTES:
                    raise ValueError('檔案大小上限為 10 MB。')
                if entry is None:
                    title = TitleParser()
                    title.feed(html)
                    title.close()
                    display_title = ' '.join(''.join(title.parts).split()) or Path(filename).stem
                    entry = {'id': uuid4().hex, 'title': display_title[:160]}
                    entries.insert(0, entry)
                previous = entry.get('file')
                entry.update(filename=filename, file=f'{uuid4().hex}.txt')
                self.pages.mkdir(exist_ok=True)
                new_path = self.pages / entry['file']
                atomic_write(new_path, html)
            elif method == 'PATCH':
                title = data.get('title')
                if not isinstance(title, str) or not 1 <= len(title.strip()) <= 160:
                    raise ValueError('請輸入 1 至 160 字的網頁名稱。')
                entry['title'] = title.strip()
            else:
                previous = entry['file']
                entries.remove(entry)

            try:
                atomic_write(self.manifest, json.dumps(entries, ensure_ascii=False, indent=2) + '\n')
            except OSError:
                if new_path is not None:
                    new_path.unlink(missing_ok=True)
                raise

            if previous and PAGE_FILE.fullmatch(previous):
                try:
                    (self.pages / previous).unlink(missing_ok=True)
                except OSError as error:
                    print(f'未能移除舊檔案 {previous}：{error}', flush=True)
            return entries


class LibraryServer(ThreadingHTTPServer):
    def __init__(self, port, directory, data_directory):
        self.site_directory = directory
        self.library = Library(data_directory)
        super().__init__(('127.0.0.1', port), Handler)
        self.allowed_hosts = {f'{host}:{self.server_port}' for host in ('127.0.0.1', 'localhost')}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(args[2].site_directory), **kwargs)

    def translate_path(self, path):
        path_only = urlsplit(path).path
        if path_only == '/library.json':
            return str(self.server.library.manifest)
        if path_only.startswith('/pages/') and PAGE_FILE.fullmatch(path_only.removeprefix('/pages/')):
            return str(self.server.library.pages / path_only.removeprefix('/pages/'))
        return super().translate_path(path)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        super().end_headers()

    def respond(self, status, payload, content_type='application/json; charset=utf-8'):
        if isinstance(payload, (dict, list)):
            payload = json.dumps(payload, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(payload)

    def send_head(self):
        if self.headers.get('Host') not in self.server.allowed_hosts:
            self.send_error(421)
            return None
        path = urlsplit(self.path).path
        if path == '/manager-config.js':
            self.respond(200, b'window.htmlLibraryCanEdit = true;', 'text/javascript; charset=utf-8')
            return None
        target = Path(self.translate_path(self.path)).resolve()
        roots = (self.server.site_directory, self.server.library.directory)
        if (any(part.startswith('.') for part in unquote(path).split('/'))
                or not any(target.is_relative_to(root) for root in roots)):
            self.send_error(404)
            return None
        return super().send_head()

    def list_directory(self, path):
        self.send_error(404)
        return None

    def write_page(self):
        host = self.headers.get('Host')
        if host not in self.server.allowed_hosts or self.headers.get('Origin', f'http://{host}') != f'http://{host}':
            self.respond(403, {'error': '只能從本機管理介面修改網頁。'})
            return
        match = PAGE_PATH.fullmatch(urlsplit(self.path).path)
        if not match or (match[1] is None) != (self.command == 'POST'):
            self.respond(404, {'error': '找不到這個操作。'})
            return
        if self.headers.get_content_type() != 'application/json':
            self.respond(415, {'error': '無法讀取上傳內容。'})
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 6 * MAX_FILE_BYTES + 8192:
                self.respond(413, {'error': '上傳內容大小無效，檔案上限為 10 MB。'})
                return
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError('無法讀取上傳內容。')
        except (ValueError, UnicodeError):
            self.respond(400, {'error': '無法讀取上傳內容。'})
            return
        try:
            entries = self.server.library.change(self.command, match[1], data)
        except LookupError as error:
            self.respond(404, {'error': str(error)})
        except UnicodeError:
            self.respond(400, {'error': '無法讀取檔案的 UTF-8 內容。'})
        except (OSError, json.JSONDecodeError) as error:
            self.log_error('%s', error)
            self.respond(500, {'error': '無法讀寫本機網頁庫。'})
        except ValueError as error:
            self.respond(400, {'error': str(error)})
        else:
            self.respond(201 if self.command == 'POST' else 200, entries)

    do_POST = do_PUT = do_PATCH = do_DELETE = write_page


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='啟動本機 HTML 網頁庫。')
    parser.add_argument('--port', type=int, default=8000)
    parser.add_argument('--directory', type=Path, default=Path(__file__).resolve().parent / 'docs')
    parser.add_argument('--data-directory', type=Path)
    args = parser.parse_args()
    directory = args.directory.resolve()
    data_directory = args.data_directory or directory.parent / '.html-library'
    with LibraryServer(args.port, directory, data_directory.resolve()) as server:
        print(f'HTML 網頁庫：http://127.0.0.1:{server.server_port}/', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
