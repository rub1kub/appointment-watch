"""Optional one-off supervisor for the system-wide persistent browser deployment.

Render both unit templates with the same @DATE@ (YYYY-MM-DD) and @USER@.
Use @HOME@ for the absolute home directory of that account.
The account needs access to its own Codex CLI session, the two service journals,
the worker's state directory and permission to start only the existing worker.
The worker remains responsible for all browser actions. Run watch.py --test
offline to check the retry policy without invoking Codex or systemd.
"""

import os
import subprocess
import sys
import tempfile
import time as clock
from datetime import date, datetime, time
from pathlib import Path
from zoneinfo import ZoneInfo

ZONE = ZoneInfo("Europe/Moscow")
DATE = os.environ.get("WATCH_DATE", "")
ROOT = Path(os.environ.get("STATE_DIRECTORY", "/var/lib/appointment-watch-supervisor"))
STATE = Path("/var/lib/appointment-watch/.local/state/appointment-watch")
SERVICE = "appointment-watch.service"
KNOWN = {
    "checking-records",
    "checking-clinic",
    "checking-schedule",
    "retrying-records",
    "no-match",
    "match-dry-run",
    "existing",
    "confirmed",
    "finished",
    "verify-pending",
    "login-required",
    "login-or-records",
    "records-timeout",
    "check-browser-or-login",
    "session-unavailable",
    "schedule-incomplete",
    "schedule-invalid",
    "intervals-invalid",
    "outside-run-window",
    "records-unverified",
    "schedule-unverified",
    "busy",
    "review-mismatch",
}
TEMP = {
    "records-timeout",
    "schedule-incomplete",
    "check-browser-or-login",
    "login-or-records",
}
STOP = {
    "confirmed",
    "existing",
    "finished",
    "verify-pending",
    "login-required",
    "review-mismatch",
}


def now():
    return datetime.now(ZONE)


def log(*items):
    print(now().isoformat(timespec="seconds"), *items, flush=True)


def get(*cmd):
    return subprocess.check_output(
        cmd, text=True, timeout=8, stderr=subprocess.DEVNULL
    ).strip()


def observe():
    active = get("systemctl", "show", SERVICE, "--value", "-p", "ActiveState")
    if active not in {"active", "activating", "failed", "inactive", "deactivating"}:
        active = "unknown"
    events = get(
        "journalctl",
        "--no-pager",
        "-q",
        "-o",
        "cat",
        "--since",
        DATE + " 13:57:59",
        "-u",
        SERVICE,
        "-u",
        "appointment-watch-login.service",
        "-n",
        "60",
    )
    status = next(
        (s for s in reversed(events.splitlines()) if s in KNOWN), "not-started"
    )
    return active, status


def blocked():
    # An unreadable state directory must never look like an empty one.
    try:
        with os.scandir(STATE) as entries:
            return any(
                entry.name in {"reservation.lock", "confirmed"} for entry in entries
            )
    except OSError:
        return True


def recommendation(state, result, t, used, locked):
    if locked or result in STOP:
        return "STOP"
    if state in {"active", "activating", "deactivating"}:
        return "WATCH"
    if state not in {"inactive", "failed"} or used or t >= time(14, 6):
        return "STOP"
    if result == "not-started":
        return "RETRY" if t >= time(13, 58, 15) and state == "inactive" else "WATCH"
    if result == "no-match":
        return "RETRY" if t >= time(14, 1, 30) else "WATCH"
    if state == "failed" and result in TEMP:
        return "RETRY"
    return "STOP"


def consult(state, result, action, locked):
    # Only closed-set status codes may leave the machine.
    prompt = (
        "You supervise a single scheduled worker. The only submitter is the existing worker. "
        "Return exactly WATCH, RETRY or STOP. Do not use tools. "
        "WATCH means observe an active task or wait for its scheduled retry window. "
        "RETRY means request a single guarded recheck of an idle worker after a missed timer, "
        "an empty result or a temporary read error. STOP on an existing reservation, uncertain "
        "submission, required login, exhausted budget or an unsafe state. "
        f"Clock MSK {now():%H:%M:%S}. Unit {state}. Last code {result}. "
        f"Submission lock {locked}. Local safety policy currently allows only {action} or STOP. "
        "Prefer the allowed action unless unsafe."
    )
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        out = Path(tmp) / "decision"
        cmd = [
            "/usr/local/bin/codex",
            "exec",
            "--ephemeral",
            "--ignore-user-config",
            "--ignore-rules",
            "--skip-git-repo-check",
            "-s",
            "read-only",
            "--disable",
            "shell_tool",
            "--disable",
            "unified_exec",
            "--disable",
            "apps",
            "-c",
            'web_search="disabled"',
            "-c",
            'model_reasoning_effort="low"',
            "--color",
            "never",
            "-o",
            str(out),
            prompt,
        ]
        try:
            rc = subprocess.run(
                cmd,
                check=False,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=45,
                cwd=tmp,
            ).returncode
            response = out.read_text().strip() if rc == 0 else ""
            return response if response in {"WATCH", "RETRY", "STOP"} else "UNAVAILABLE"
        except (OSError, subprocess.SubprocessError):
            return "UNAVAILABLE"


def main():
    if not DATE or date.fromisoformat(DATE).isoformat() != DATE:
        raise SystemExit("Set WATCH_DATE to YYYY-MM-DD")
    if now().date().isoformat() != DATE or not time(13, 58) <= now().time() < time(
        14, 6
    ):
        log("outside one-time window")
        return
    previous = None
    marker = ROOT / f"{DATE}.used"
    while now().date().isoformat() == DATE and now().time() < time(14, 12):
        state, result = observe()
        locked = blocked()
        action = recommendation(state, result, now().time(), marker.exists(), locked)
        if (state, result, action) != previous:
            log("observed", state, result, action)
            initial = previous is None
            previous = (state, result, action)
            if initial or action in {"RETRY", "STOP"}:
                reply = consult(state, result, action, locked)
                log("codex", reply)
                if action == "STOP" or reply == "STOP":
                    return
                if action == "RETRY":
                    if reply != "RETRY":
                        return
                    # Recheck state after inference. Never replay a possibly submitted request.
                    if (
                        observe() != (state, result)
                        or blocked()
                        or now().date().isoformat() != DATE
                        or now().time() >= time(14, 6)
                    ):
                        return
                    if (
                        get(
                            "systemctl",
                            "show",
                            "appointment-watch.timer",
                            "--value",
                            "-p",
                            "ActiveState",
                        )
                        != "active"
                    ):
                        return
                    if (
                        get(
                            "systemctl",
                            "show",
                            "appointment-watch-login.service",
                            "--value",
                            "-p",
                            "ActiveState",
                        )
                        != "active"
                    ):
                        return
                    marker.touch(exist_ok=False, mode=0o600)
                    subprocess.run(
                        ["systemctl", "start", SERVICE], check=True, timeout=12
                    )
                    log("guarded worker started")
                    clock.sleep(3)
                    continue
        clock.sleep(3)
    log("monitor complete")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        for status in STOP:
            assert recommendation("failed", status, time(14, 2), False, False) == "STOP"
        assert (
            recommendation("active", "checking-schedule", time(14, 0), False, False)
            == "WATCH"
        )
        assert (
            recommendation("inactive", "no-match", time(14, 0), False, False) == "WATCH"
        )
        assert (
            recommendation("inactive", "no-match", time(14, 2), False, False) == "RETRY"
        )
        assert (
            recommendation("inactive", "no-match", time(14, 2), True, False) == "STOP"
        )
        assert (
            recommendation("failed", "records-timeout", time(13, 59), False, True)
            == "STOP"
        )
        assert (
            recommendation("failed", "records-timeout", time(13, 59), False, False)
            == "RETRY"
        )
        assert (
            recommendation("failed", "records-timeout", time(14, 6), False, False)
            == "STOP"
        )
        assert (
            recommendation("inactive", "not-started", time(13, 58), False, False)
            == "WATCH"
        )
        assert (
            recommendation("inactive", "not-started", time(13, 58, 20), False, False)
            == "RETRY"
        )
        assert recommendation("failed", "unknown", time(14, 2), False, False) == "STOP"
        log("guard tests passed")
    elif not sys.argv[1:]:
        main()
    else:
        raise SystemExit(2)
