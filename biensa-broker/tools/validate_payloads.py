#!/usr/bin/env python3
"""Valida las líneas TIPO<TAB>JSON (salida de payload_host_test) contra el JSON Schema v1."""
import json, sys
from jsonschema import Draft202012Validator

schema = json.load(open(sys.argv[2] if len(sys.argv) > 2 else "schema/biensa-payload.schema.json"))
kinds = {"tele": "batch", "sync": "batch", "alert": "alert", "status": "status"}
bad = 0
for line in open(sys.argv[1]):
    kind, js = line.rstrip("\n").split("\t", 1)
    sub = {"$ref": "#/$defs/" + kinds[kind], "$defs": schema["$defs"]}
    errs = list(Draft202012Validator(sub).iter_errors(json.loads(js)))
    print(("OK   " if not errs else "FAIL ") + kind.ljust(6) + f"{len(js):4d} B  " + js[:96] + ("…" if len(js) > 96 else ""))
    for e in errs: print("       ->", e.message); bad += 1
sys.exit(1 if bad else 0)
