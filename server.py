# -*- coding: utf-8 -*-
"""Сайт підготовки до іспиту. Локально читає data/users.json, на Render — Postgres."""
import base64
import hashlib
import json
import os
import re
import secrets
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data")
USERS_PATH = os.path.join(DATA, "users.json")
ADMIN_PATH = os.path.join(DATA, "admin.json")
PORT = int(os.environ.get("PORT", "8787"))
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

PUBLIC = {
    "/login": "login.html",
    "/login.html": "login.html",
    "/admin": "admin.html",
    "/admin.html": "admin.html",
    "/styles.css": "styles.css",
}
PRIVATE = {
    "/": "index.html",
    "/index.html": "index.html",
    "/app.js": "app.js",
    "/questions.js": "questions.js",
    "/styles.css": "styles.css",
}
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
}

sessions = {}
presence = {}
sessions_lock = threading.Lock()
ONLINE_SECONDS = 70


def pbkdf2(password, salt, algo):
    return hashlib.pbkdf2_hmac(algo, password.encode("utf-8"), salt, 120000, dklen=32)


def new_hash(password, salt):
    return base64.b64encode(pbkdf2(password, salt, "sha256")).decode("ascii")


def password_ok(password, salt_b64, stored_hash):
    salt = base64.b64decode(salt_b64)
    sha256 = base64.b64encode(pbkdf2(password, salt, "sha256")).decode("ascii")
    if secrets.compare_digest(sha256, stored_hash):
        return True
    sha1 = base64.b64encode(pbkdf2(password, salt, "sha1")).decode("ascii")
    return secrets.compare_digest(sha1, stored_hash)


def database_url():
    url = os.environ.get("DATABASE_URL", "").strip()
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    return url


def connect():
    import psycopg2
    return psycopg2.connect(database_url())


def init_db():
    if not database_url():
        return
    with connect() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    email TEXT UNIQUE NOT NULL,
                    salt TEXT NOT NULL,
                    hash TEXT NOT NULL,
                    created TEXT NOT NULL
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS progress (
                    user_id TEXT PRIMARY KEY,
                    data TEXT NOT NULL,
                    updated TEXT NOT NULL
                )
                """
            )
            cur.execute("SELECT COUNT(*) FROM users")
            count = cur.fetchone()[0]
        conn.commit()
    users = []
    if count == 0 and os.environ.get("SEED_USERS_JSON"):
        doc = json.loads(os.environ["SEED_USERS_JSON"])
        users = doc.get("users") if isinstance(doc, dict) else doc
    elif count == 0 and os.path.exists(USERS_PATH):
        with open(USERS_PATH, "r", encoding="utf-8") as handle:
            doc = json.load(handle)
        users = doc.get("users") or []
    if users:
        with connect() as conn:
            with conn.cursor() as cur:
                for user in users:
                    cur.execute(
                        """
                        INSERT INTO users (id, name, email, salt, hash, created)
                        VALUES (%s, %s, %s, %s, %s, %s)
                        ON CONFLICT (email) DO NOTHING
                        """,
                        (user["id"], user["name"], user["email"], user["salt"], user["hash"], user.get("created") or ""),
                    )
            conn.commit()


def read_users():
    if database_url():
        with connect() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT id, name, email, salt, hash, created FROM users")
                rows = cur.fetchall()
        return [
            {"id": row[0], "name": row[1], "email": row[2], "salt": row[3], "hash": row[4], "created": row[5]}
            for row in rows
        ]
    if not os.path.exists(USERS_PATH):
        return []
    with open(USERS_PATH, "r", encoding="utf-8") as handle:
        doc = json.load(handle)
    return list(doc.get("users") or [])


def write_users(users):
    if database_url():
        return
    os.makedirs(DATA, exist_ok=True)
    with open(USERS_PATH, "w", encoding="utf-8") as handle:
        json.dump({"users": users}, handle, ensure_ascii=False, indent=2)


def insert_user(user):
    if database_url():
        with connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO users (id, name, email, salt, hash, created)
                    VALUES (%s, %s, %s, %s, %s, %s)
                    """,
                    (user["id"], user["name"], user["email"], user["salt"], user["hash"], user["created"]),
                )
            conn.commit()
        return
    users = read_users()
    users.append(user)
    write_users(users)


def update_password(user_id, salt_b64, hash_b64):
    if database_url():
        with connect() as conn:
            with conn.cursor() as cur:
                cur.execute("UPDATE users SET salt = %s, hash = %s WHERE id = %s", (salt_b64, hash_b64, user_id))
            conn.commit()
        return
    users = read_users()
    for user in users:
        if user["id"] == user_id:
            user["salt"] = salt_b64
            user["hash"] = hash_b64
    write_users(users)


def progress_path(user_id):
    if not re.fullmatch(r"[A-Za-z0-9]+", user_id or ""):
        return None
    return os.path.join(DATA, "progress-" + user_id + ".json")


def load_progress(user_id):
    if database_url():
        with connect() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT data FROM progress WHERE user_id = %s", (user_id,))
                row = cur.fetchone()
        if not row:
            return None
        try:
            return json.loads(row[0])
        except json.JSONDecodeError:
            return None
    path = progress_path(user_id)
    if not path or not os.path.exists(path):
        return None
    with open(path, "r", encoding="utf-8") as handle:
        return json.load(handle)


def save_progress(user_id, data):
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    if database_url():
        with connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO progress (user_id, data, updated)
                    VALUES (%s, %s, %s)
                    ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated = EXCLUDED.updated
                    """,
                    (user_id, raw, datetime.now(timezone.utc).isoformat()),
                )
            conn.commit()
        return
    path = progress_path(user_id)
    if not path:
        return
    os.makedirs(DATA, exist_ok=True)
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(raw)


def find_email(email):
    for user in read_users():
        if user["email"] == email:
            return user
    return None


def owner_ok(password):
    expected = os.environ.get("OWNER_PASSWORD", "")
    if expected and secrets.compare_digest(password, expected):
        return True
    if not os.path.exists(ADMIN_PATH):
        return False
    with open(ADMIN_PATH, "r", encoding="utf-8") as handle:
        doc = json.load(handle)
    return password_ok(password, doc["salt"], doc["hash"])


def drop_sessions(user_id):
    with sessions_lock:
        dead = [token for token, uid in sessions.items() if uid == user_id]
        for token in dead:
            sessions.pop(token, None)
        presence.pop(user_id, None)


def touch_presence(user):
    if not user:
        return
    with sessions_lock:
        presence[user["id"]] = (user["name"], time.time())


def online_names():
    now = time.time()
    with sessions_lock:
        stale = [uid for uid, (_, seen) in presence.items() if now - seen > ONLINE_SECONDS]
        for uid in stale:
            presence.pop(uid, None)
        names = [name for _, (name, seen) in presence.items() if now - seen <= ONLINE_SECONDS]
    return sorted(set(names), key=lambda item: item.lower())


def session_user(token):
    if not token:
        return None
    with sessions_lock:
        user_id = sessions.get(token)
    if not user_id:
        return None
    for user in read_users():
        if user["id"] == user_id:
            return user
    return None


def cookie_token(header):
    if not header:
        return ""
    for part in header.split(";"):
        part = part.strip()
        if part.startswith("session="):
            return part[8:]
    return ""


def public_user(user):
    return {"id": user["id"], "name": user["name"], "email": user["email"]}


class App(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        print("%s - %s" % (self.address_string(), fmt % args))

    def send_json(self, code, obj, set_cookie=None):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        if set_cookie is not None:
            self.send_header("Set-Cookie", set_cookie)
        self.end_headers()
        self.wfile.write(raw)

    def send_file(self, name):
        path = os.path.join(ROOT, name)
        if not os.path.isfile(path):
            self.send_json(404, {"error": "Немає такої сторінки."})
            return
        with open(path, "rb") as handle:
            raw = handle.read()
        ext = os.path.splitext(name)[1].lower()
        self.send_response(200)
        self.send_header("Content-Type", TYPES.get(ext, "application/octet-stream"))
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def redirect(self, location):
        self.send_response(302)
        self.send_header("Location", location)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            return {}

    def cookie_header(self, token, clear=False):
        secure = self.headers.get("X-Forwarded-Proto", "") == "https"
        if clear:
            value = "session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
        else:
            value = "session=%s; Path=/; HttpOnly; SameSite=Lax; Max-Age=1209600" % token
        if secure:
            value += "; Secure"
        return value

    def current_user(self):
        return session_user(cookie_token(self.headers.get("Cookie")))

    def do_GET(self):
        path = unquote(self.path.split("?", 1)[0])
        if len(path) > 1 and path.endswith("/"):
            path = path.rstrip("/")
        user = self.current_user()
        if path == "/api/me":
            if not user:
                self.send_json(401, {"error": "Потрібен вхід."})
                return
            self.send_json(200, public_user(user))
            return
        if path == "/api/progress":
            if not user:
                self.send_json(401, {"error": "Потрібен вхід."})
                return
            saved = load_progress(user["id"])
            self.send_json(200, saved if isinstance(saved, dict) else {})
            return
        if path == "/api/online":
            if not user:
                self.send_json(401, {"error": "Потрібен вхід."})
                return
            touch_presence(user)
            self.send_json(200, {"names": online_names()})
            return
        if path in PUBLIC:
            if user and path in ("/login", "/login.html"):
                self.redirect("/")
                return
            self.send_file(PUBLIC[path])
            return
        if path in PRIVATE:
            if not user:
                if path in ("/", "/index.html"):
                    self.redirect("/login")
                else:
                    self.send_json(401, {"error": "Потрібен вхід."})
                return
            self.send_file(PRIVATE[path])
            return
        self.send_json(404, {"error": "Немає такої сторінки."})

    def do_POST(self):
        path = unquote(self.path.split("?", 1)[0])
        length = int(self.headers.get("Content-Length", "0") or 0)
        if path == "/api/progress" and length > 2000000:
            self.send_json(413, {"error": "Прогрес завеликий."})
            return
        body = self.read_json()
        if path == "/api/register":
            self.register(body)
            return
        if path == "/api/login":
            self.login(body)
            return
        if path == "/api/progress":
            user = self.current_user()
            if not user:
                self.send_json(401, {"error": "Потрібен вхід."})
                return
            if not isinstance(body, dict) or body.get("v") != 1:
                self.send_json(400, {"error": "Невірний прогрес."})
                return
            body["history"] = body.get("history") if isinstance(body.get("history"), dict) else {}
            body["blockResults"] = body.get("blockResults") if isinstance(body.get("blockResults"), dict) else {}
            save_progress(user["id"], body)
            self.send_json(200, {"ok": True})
            return
        if path == "/api/logout":
            token = cookie_token(self.headers.get("Cookie"))
            with sessions_lock:
                user_id = sessions.pop(token, None)
                if user_id:
                    presence.pop(user_id, None)
            self.send_json(200, {"ok": True}, self.cookie_header("", clear=True))
            return
        if path == "/api/admin/reset":
            self.reset_password(body)
            return
        self.send_json(404, {"error": "Немає такої сторінки."})

    def start_session(self, user):
        token = secrets.token_hex(32)
        with sessions_lock:
            sessions[token] = user["id"]
        self.send_json(200, public_user(user), self.cookie_header(token))

    def register(self, body):
        name = str(body.get("name") or "").strip()
        email = str(body.get("email") or "").strip().lower()
        password = str(body.get("password") or "")
        if len(name) < 2:
            self.send_json(400, {"error": "Вкажи ім'я."})
            return
        if not EMAIL_RE.match(email):
            self.send_json(400, {"error": "Вкажи справжній email."})
            return
        if len(password) < 6:
            self.send_json(400, {"error": "Пароль має бути від 6 символів."})
            return
        if find_email(email):
            self.send_json(409, {"error": "Такий email уже зареєстрований. Увійди."})
            return
        salt = secrets.token_bytes(16)
        user = {
            "id": secrets.token_hex(16),
            "name": name,
            "email": email,
            "salt": base64.b64encode(salt).decode("ascii"),
            "hash": new_hash(password, salt),
            "created": datetime.now(timezone.utc).isoformat(),
        }
        insert_user(user)
        self.start_session(user)

    def login(self, body):
        email = str(body.get("email") or "").strip().lower()
        password = str(body.get("password") or "")
        user = find_email(email)
        if not user or not password_ok(password, user["salt"], user["hash"]):
            self.send_json(401, {"error": "Невірний email або пароль."})
            return
        self.start_session(user)

    def reset_password(self, body):
        owner = str(body.get("ownerPassword") or "")
        email = str(body.get("email") or "").strip().lower()
        password = str(body.get("password") or "")
        if not owner_ok(owner):
            self.send_json(401, {"error": "Невірний пароль власника."})
            return
        if not EMAIL_RE.match(email):
            self.send_json(400, {"error": "Вкажи email облікового запису."})
            return
        if len(password) < 6:
            self.send_json(400, {"error": "Новий пароль має бути від 6 символів."})
            return
        user = find_email(email)
        if not user:
            self.send_json(404, {"error": "Такого email немає."})
            return
        salt = secrets.token_bytes(16)
        update_password(user["id"], base64.b64encode(salt).decode("ascii"), new_hash(password, salt))
        drop_sessions(user["id"])
        self.send_json(200, {"ok": True, "email": user["email"], "name": user["name"]})


if __name__ == "__main__":
    init_db()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), App)
    print("Сайт слухає порт %s" % PORT)
    server.serve_forever()
