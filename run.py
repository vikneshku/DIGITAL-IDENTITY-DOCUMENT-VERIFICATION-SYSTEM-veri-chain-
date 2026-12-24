"""Start VeriChain ID:  python run.py   ->  http://localhost:8000"""
import os, sys, threading, webbrowser
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "backend"))
import uvicorn

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    os.environ.setdefault("VERICHAIN_BASE_URL", f"http://localhost:{port}")
    if os.environ.get("NO_BROWSER") != "1":
        threading.Timer(1.5, lambda: webbrowser.open(f"http://localhost:{port}")).start()
    uvicorn.run("app.main:app", host="127.0.0.1", port=port, log_level="info")
