from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
import webbrowser


def main():
    port = int(os.environ.get("PORT", "4174"))
    host = "localhost"
    address = (host, port)
    server = ThreadingHTTPServer(address, SimpleHTTPRequestHandler)
    url = f"http://{host}:{port}/"
    print(f"TOEFL vocabulary app is running at {url}")
    if os.environ.get("OPEN_BROWSER", "1") != "0":
        webbrowser.open(url)
    server.serve_forever()


if __name__ == "__main__":
    main()
