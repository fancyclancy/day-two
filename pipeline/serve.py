"""Local preview server for app/ that tells the browser never to cache, so every reload shows the latest
edit (python -m http.server lets the browser keep stale copies of the scripts).

    python3 -I pipeline/serve.py [port]
"""
import functools, http.server, os, sys

APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app')


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8791
http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(NoCache, directory=APP)).serve_forever()
