"""Start a pinned, offline llama.cpp for a local Cueproof test. No user model server or keys."""
from contextlib import closing
from hashlib import file_digest
from http.client import HTTPConnection
import os
from pathlib import Path
import socket
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
import time

ROOT = Path("target/connectors/independent").resolve()
SERVER = ROOT / "llama-b13368/llama-server"
MODEL = ROOT / "Qwen3-1.7B-Q8_0.gguf"
TOOL = "615d610946ca893197d29d6fe4fced29db4a65aafc06c6883617902cdf8b066c"
WEIGHTS = "061b54daade076b5d3362dac252678d17da8c68f07560be70818cace6590cb1a"
ALIAS = "cue-test-17-chat:latest"
APP = Path("dist/Cueproof.app/Contents/MacOS/Cueproof")
HOST = "127.0.0.1"


def check(path, expected):
    with path.open("rb") as f:
        if file_digest(f, "sha256").hexdigest() != expected:
            raise RuntimeError(f"Unexpected digest {path.name}")


def verify_installation():
    count = 0
    with tarfile.open(ROOT / "llama.tgz", "r:gz") as archive:
        for member in archive:
            installed = ROOT / member.name
            if not installed.resolve().is_relative_to(ROOT):
                raise RuntimeError("Unexpected path in llama.cpp")
            if member.isfile():
                with archive.extractfile(member) as f, installed.open("rb") as local:
                    if file_digest(f, "sha256").digest() != file_digest(local, "sha256").digest():
                        raise RuntimeError(f"Unexpected local binary {installed.name}")
                count += 1
    if count != 43:
        raise RuntimeError("Unexpected binary archive")


def ready(server, port):
    for _ in range(300):
        if server.poll() is not None:
            raise RuntimeError("Server stopped before the test")
        try:
            with closing(HTTPConnection(HOST, port, timeout=2)) as conn:
                conn.request("GET", "/health")
                if conn.getresponse().status == 200 and server.poll() is None:
                    return
        except OSError:
            pass
        time.sleep(.25)
    raise RuntimeError("Model did not load")


def run(stage, env):
    shared = dict(env, LOCAL_MODEL=ALIAS, STRUCTURED="1", ONLY="lmstudio,chat,responses,messages")
    if stage in ("probe", "all"):
        subprocess.run(["node", "research/adapter-probe.cjs", str(APP)], env=dict(shared, LABEL="probe-llama"), check=True)
    if stage in ("browser", "all"):
        subprocess.run(["node", "research/connector-llama-ui.cjs", str(APP)], env=shared, check=True)
    if stage == "individual":
        subprocess.run(["node", "research/connector-llama-ui.cjs", str(APP), "--individual"], env=shared, check=True)
    if stage == "order":
        subprocess.run(["node", "research/connector-order.cjs", str(APP), "--run"], env=shared, check=True)
    if stage in ("score", "all"):
        subprocess.run(["node", "research/connector-compare.cjs", str(APP)], env=shared, check=True)


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in ("probe", "browser", "score", "individual", "order", "all"):
        raise SystemExit("Use probe, browser, score, individual, order or all (first three)")
    check(ROOT / "llama.tgz", TOOL)
    verify_installation()
    check(MODEL, WEIGHTS)
    if not SERVER.resolve().is_relative_to(ROOT):
        raise RuntimeError("Expected a project-local build")
    with socket.socket() as reserve:
        reserve.bind((HOST, 0))
        port = reserve.getsockname()[1]
    flags = [str(SERVER), "--offline", "--model", str(MODEL), "--alias", ALIAS, "--host", HOST,
             "--port", str(port), "--cors-origins", "localhost", "--ctx-size", "8192", "--parallel", "1", "--threads", "4",
             "--no-agent", "--no-ui", "--no-ui-mcp-proxy", "--no-slots", "--reasoning", "off",
             "--seed", "42", "--temp", "0", "--predict", "1280", "--verbosity", "2"]
    with TemporaryDirectory(dir=ROOT) as temp:
        local = {"HOME": temp, "TMPDIR": temp, "XDG_CACHE_HOME": temp, "PATH": "/usr/bin:/bin", "LANG": "C"}
        with subprocess.Popen(flags, cwd=temp, env=local, stdin=subprocess.DEVNULL) as server:
            try:
                ready(server, port)
                print("Local model ready", flush=True)
                client = dict(local, PATH=os.environ["PATH"], LOCAL_PORT=str(port), FAMILY="chrome")
                if "PLAYWRIGHT_BROWSERS_PATH" in os.environ:
                    client["PLAYWRIGHT_BROWSERS_PATH"] = os.environ["PLAYWRIGHT_BROWSERS_PATH"]
                    client["PW_CURRENT"] = "1"
                run(sys.argv[1], client)
                if server.poll() is not None:
                    raise RuntimeError("Model server exited during the run")
            finally:
                if server.poll() is None:
                    server.terminate()
                    try:
                        server.wait(timeout=12)
                    except subprocess.TimeoutExpired:
                        server.kill()
                        server.wait()
    print("Local model server stopped")


if __name__ == "__main__":
    main()
