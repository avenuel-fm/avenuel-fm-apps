import os
import sys
import socket
import threading
import time
import webbrowser

if sys.stdout is None:
    sys.stdout = open(os.devnull, "w", encoding="utf-8")
if sys.stderr is None:
    sys.stderr = open(os.devnull, "w", encoding="utf-8")

import server


def _is_port_open(host="127.0.0.1", port=8089, timeout=0.5):
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def main():
    url = f"http://127.0.0.1:{server.PORT}/preview_ui.html"
    if _is_port_open("127.0.0.1", server.PORT):
        webbrowser.open(url)
        return

    t = threading.Thread(target=server.run_server, daemon=True)
    t.start()

    for _ in range(50):
        if _is_port_open("127.0.0.1", server.PORT, timeout=0.2):
            break
        time.sleep(0.1)

    webbrowser.open(url)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
