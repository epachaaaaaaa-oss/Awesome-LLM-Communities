import http.server, socketserver, os

os.chdir(os.path.dirname(os.path.abspath(__file__)))

class H(http.server.SimpleHTTPRequestHandler):
    def guess_type(self, path):
        if str(path).endswith(('.html', '.htm')):
            return 'text/html; charset=utf-8'
        if str(path).endswith('.js'):
            return 'application/javascript; charset=utf-8'
        if str(path).endswith(('.css',)):
            return 'text/css; charset=utf-8'
        return super().guess_type(path)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Content-Security-Policy', "frame-ancestors *")
        self.send_header('Access-Control-Allow-Origin', '*')
        super().end_headers()

    def do_GET(self):
        # any unknown path falls back to the app
        if self.path != '/' and not os.path.exists('.' + self.path.split('?')[0]):
            self.path = '/'
        return super().do_GET()

    def log_message(self, fmt, *args):
        print('%s - %s' % (self.address_string(), fmt % args), flush=True)

socketserver.TCPServer.allow_reuse_address = True
with socketserver.ThreadingTCPServer(('0.0.0.0', 8000), H) as httpd:
    print('serving on 0.0.0.0:8000', flush=True)
    httpd.serve_forever()
