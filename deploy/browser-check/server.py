"""The test page of deploy/browser-check.sh: files from /site with Range support, and a line in its log for each request
with the cookies and local values it carried."""
import os, re, sys, http.server, socketserver
from urllib.parse import urlsplit, parse_qs

ROOT = "/site"

class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        sys.stdout.write("%s %s\n" % (self.address_string(), args[0] % args[1:]))
        sys.stdout.flush()

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/echo":
            q = parse_qs(url.query)
            sys.stdout.write("ECHO cookie=%r ls=%r\n" % (q.get("cookie", [""])[0], q.get("ls", [""])[0]))
            sys.stdout.flush()
            self.send_response(204); self.end_headers(); return
        name = os.path.normpath(url.path.lstrip("/")) or "watch.html"
        path = os.path.join(ROOT, name)
        if not os.path.isfile(path):
            self.send_response(404); self.end_headers(); return
        size = os.path.getsize(path)
        ctype = "video/mp4" if path.endswith(".mp4") else "text/html; charset=utf-8"
        start, end = 0, size - 1
        rng = self.headers.get("Range")
        if rng:
            m = re.match(r"bytes=(\d*)-(\d*)", rng)
            if m:
                if m.group(1): start = int(m.group(1))
                if m.group(2): end = min(int(m.group(2)), size - 1)
                if m.group(1) == "" and m.group(2): start = max(0, size - int(m.group(2)))
            self.send_response(206)
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        else:
            self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        self.end_headers()
        with open(path, "rb") as f:
            f.seek(start); left = end - start + 1
            while left > 0:
                chunk = f.read(min(65536, left))
                if not chunk: break
                self.wfile.write(chunk); left -= len(chunk)

class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True

Server(("0.0.0.0", 80), Handler).serve_forever()
