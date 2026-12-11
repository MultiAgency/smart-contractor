"""Reads acceptance criteria with Bonfires' runtime grammar over this directory's catalogue and grammar, answering the two
routes of `mk serve` the Smart Contractor calls. Nothing is remembered: the graph is empty and the constructions are
the catalogue's cards and the grammar's rows. It starts only when every example of the grammar reads as stated."""

import asyncio
import datetime
import hashlib
import json
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from memory_kernel.pipeline import engine as pipeline_engine
from memory_kernel.runtime.api import Runtime, default_registry
from memory_kernel.runtime.catalogue import parse_catalogue
from memory_kernel.runtime.engine import RuntimeEngine
from memory_kernel.runtime.executor import Turn
from memory_kernel.runtime.grammar import GrammarError, install, parse_grammar
from memory_kernel.runtime.lexicon import Lexicon, QuestionMap
from memory_kernel.runtime.store import ConstructionStore

HERE = Path(__file__).parent
PORT = 8740


class Rows:
    """The construction store's writer: the grammar's rows, held in memory."""

    def __init__(self):
        self.rows = {}

    def phrases(self):
        return list(self.rows.values())

    def update(self, *, puts=(), removes=(), confirmed=()):
        for i in removes:
            self.rows.pop(i, None)
        for spec in puts:
            self.rows[spec.id] = spec

    def add_uses(self, deltas):
        return {}

    def add_choices(self, deltas):
        return {}


class NoGraph:
    async def rows(self, cypher, params):
        return []


def under_rosetta(identity):
    """Docker on Apple silicon runs amd64 under Rosetta, whose loader /proc names as the process's exe: the engine's
    own binary is the first argument then."""

    def read(pid):
        proc = Path(f"/proc/{pid}")
        try:
            if str((proc / "exe").readlink()).startswith("/run/rosetta"):
                stat = (proc / "stat").read_text().rsplit(")", 1)[1].split()
                argv = [a.decode() for a in (proc / "cmdline").read_bytes().split(b"\0") if a]
                return {"pid": pid, "ppid": int(stat[1]), "uid": proc.stat().st_uid, "exe": str(Path(argv[0]).resolve()), "argv": argv, "start_ticks": stat[19]}
        except (OSError, ValueError, IndexError):
            return None
        return identity(pid)

    return read


pipeline_engine.proc_identity = under_rosetta(pipeline_engine.proc_identity)

catalogue_raw = (HERE / "catalogue.json").read_bytes()
catalogue = parse_catalogue(catalogue_raw, "catalogue.json")
grammar = parse_grammar((HERE / "grammar.json").read_bytes(), "grammar.json")
registry = default_registry(catalogue.tools)
engine = RuntimeEngine(data_dir=Path("/data"), out=Path("/tmp/engine"), ready_timeout=300.0, request_timeout=60.0)
store = ConstructionStore(Rows())
try:
    install(store, engine, grammar, registry=registry, cards=catalogue.cards)
except GrammarError as refused:
    engine.stop()
    sys.exit("the grammar does not read as its examples state:\n" + "\n".join(refused.problems))
runtime = Runtime(grammar.name, engine, NoGraph(), registry, store=store, lexicon=Lexicon([], QuestionMap.load()), record_standing=False, cards=tuple(catalogue.cards))
loop = asyncio.new_event_loop()
listing = {"sha256": hashlib.sha256(catalogue_raw).hexdigest(), "grammar": grammar.sha256, "tools": json.loads(catalogue_raw)["tools"]}


class Routes(BaseHTTPRequestHandler):
    def answer(self, status, body):
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def route(self):
        parts = self.path.strip("/").split("/")
        if len(parts) != 4 or parts[:2] != ["v1", "bonfires"] or parts[2] != grammar.name:
            return None
        return parts[3]

    def do_GET(self):
        if self.route() != "catalogue":
            return self.answer(404, {"reason": f"no such route; the bonfire is {grammar.name}"})
        self.answer(200, listing)

    def do_POST(self):
        if self.route() != "plan":
            return self.answer(404, {"reason": f"no such route; the bonfire is {grammar.name}"})
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("content-length", "0"))))
            text, chat, speaker = body["text"], body["chat_id"], body.get("speaker")
            if not isinstance(text, str) or not isinstance(chat, str) or not (speaker is None or isinstance(speaker, str)):
                raise TypeError
        except (ValueError, KeyError, TypeError, AttributeError):
            return self.answer(422, {"reason": "a plan takes text and chat_id, and an optional speaker, as strings"})
        now = datetime.datetime.now(datetime.UTC).isoformat()
        turn = Turn(text, speaker, None, (speaker,) if speaker else (), chat, None, at=now)
        self.answer(200, loop.run_until_complete(runtime.plan(turn, window=0)).to_json())


print(f"reading criteria for {grammar.name} ({len(grammar.examples)} examples read as stated) on port {PORT}", flush=True)
try:
    HTTPServer(("0.0.0.0", PORT), Routes).serve_forever()
finally:
    engine.stop()
