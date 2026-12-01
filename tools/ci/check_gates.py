#!/usr/bin/env python3
"""Enforces ML evaluation gates declared in ml/eval_gates.json."""
from __future__ import annotations

import json
import sys
from pathlib import Path


def main() -> int:
    gates_path = Path(__file__).resolve().parents[2] / "ml" / "eval_gates.json"
    data = json.loads(gates_path.read_text(encoding="utf-8"))
    g = data["gates"]
    errors: list[str] = []

    pii = g["pii_regex_benchmark"]
    if pii["measured_recall"] < pii["min_recall"]:
        errors.append(f"PII recall {pii['measured_recall']} < {pii['min_recall']}")
    if pii["measured_precision"] < pii["min_precision"]:
        errors.append(f"PII precision {pii['measured_precision']} < {pii['min_precision']}")

    for key in ("yolox_dashboard_synthetic", "yolox_generic_synthetic"):
        row = g[key]
        if row["measured_ap"] < row["min_ap"]:
            errors.append(f"{key} AP {row['measured_ap']} < {row['min_ap']}")
        if row["measured_pii_recall"] < row["min_pii_recall"]:
            errors.append(f"{key} PII recall {row['measured_pii_recall']} < {row['min_pii_recall']}")

    nm = g["name_model_heldout"]
    if nm["measured_recall"] < nm["min_recall"]:
        errors.append(f"name_model recall {nm['measured_recall']} < {nm['min_recall']}")
    if nm["measured_clean_fp"] > nm["max_clean_fp_regression_gate"]:
        errors.append(f"name_model clean FP {nm['measured_clean_fp']} > gate {nm['max_clean_fp_regression_gate']}")
    if nm["measured_clean_fp"] > nm["target_clean_fp"] and nm["ships_enabled_by_default"]:
        errors.append("name_model misses target_clean_fp and MUST ship disabled by default")

    if errors:
        for e in errors:
            print(f"GATE FAIL: {e}", file=sys.stderr)
        return 1

    print("All ML evaluation gates passed (synthetic datasets; name_model ships OFF by default).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
