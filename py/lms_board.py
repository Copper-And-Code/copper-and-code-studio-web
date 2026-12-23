"""The board, through upstream's DeviceSession, running unchanged in Pyodide.

DeviceSession runs mpremote as a process; here mpremote 1.29.0, the release upstream pins, runs
in-process on the page's serial port (serial/__init__.py). Each call is made by the page with
stack switching (callPromising), so that waiting for the board suspends Python without freezing
the worker: see src/board/.

call(method, arguments_json) -> reply_json, as lms_bridge.call.
"""

import base64
import contextlib
import io
import json
import sys
import threading
import time
import traceback

import serial

_original_sleep = time.sleep


def _sleep(seconds):
    """time.sleep that lets the page's messages in while it waits, inside a board call."""
    from pyodide.ffi import can_run_sync

    if seconds > 0 and can_run_sync():
        import lms_serial

        serial.run(lms_serial.sleep(int(seconds * 1000)))
    else:
        _original_sleep(seconds)


# Before upstream's device modules are imported: their sleep= defaults take time.sleep then.
time.sleep = _sleep

from copper_and_code_studio.device.common import DeviceError  # noqa: E402
from copper_and_code_studio.device import service  # noqa: E402
from copper_and_code_studio.gen import board_gen  # noqa: E402

MPREMOTE_PROG = "mpremote"


def _mpremote(command, timeout):
    """DeviceSession's runner: mpremote's main() on the arguments of its command line.

    What the process would print is collected; an exit code that is not 0 becomes the
    DeviceError that _run_process raises, with the same _port_error."""
    from mpremote import main as mpremote_main

    args = command[command.index(MPREMOTE_PROG) + 1:] if MPREMOTE_PROG in command else command[1:]
    out = io.TextIOWrapper(io.BytesIO(), encoding="utf-8", errors="replace", write_through=True)
    err = io.TextIOWrapper(io.BytesIO(), encoding="utf-8", errors="replace", write_through=True)
    saved_argv = sys.argv
    sys.argv = [MPREMOTE_PROG, *args]
    serial.set_limits(time.monotonic() + timeout, _state["cancel"])
    aborted = None
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                code = mpremote_main.main()
            except SystemExit as exc:
                code = exc.code if isinstance(exc.code, int) else 0 if exc.code is None else 1
            except serial.Abort as exc:
                aborted, code = exc.code, 1
            except Exception:  # a traceback of mpremote, as the process would print it
                traceback.print_exc()
                code = 1
    finally:
        sys.argv = saved_argv
        serial.set_limits()
    output = out.buffer.getvalue().decode("utf-8", "replace") + err.buffer.getvalue().decode("utf-8", "replace")
    if aborted == "device.cancelled":
        raise DeviceError("device.cancelled")
    if aborted:
        raise DeviceError("device.timeout", output)
    if code:
        raise DeviceError(service._port_error(output), output)
    return output


def _bytecode_file(source, target):
    """board_gen._bytecode_file with mpy-cross in WebAssembly: the same options, the bytes or None."""
    from pathlib import Path

    from pyodide.ffi import to_js

    import lms_serial

    source, target = Path(source), Path(target)
    result = serial.run(lms_serial.mpy_cross(source.name, to_js(source.read_bytes()), to_js(["-s", source.name])))
    if result.code != 0 or result.mpy is None:
        return None
    data = result.mpy.to_bytes()
    target.write_bytes(data)
    return data


# Both names: service imports the function into its own module.
board_gen._bytecode_file = service._bytecode_file = _bytecode_file

_state = {"session": None, "cancel": None}


def _session():
    if _state["session"] is None:
        _state["session"] = service.DeviceSession(runner=_mpremote)
    return _state["session"]


def _profile(profile=None):
    """The profile given, or the open project's board, as MainWindow._board_profile."""
    from copper_and_code_studio.core.boards import portable_profile

    if profile is not None:
        return profile
    import lms_bridge

    board = lms_bridge._doc().project.board
    if board is None:
        raise DeviceError("device.profile.required")
    return portable_profile(board)


def project_board():
    """The open project's board profile: its id, name and adapter, or None."""
    try:
        profile = _profile()
    except DeviceError:
        return None
    return {"id": profile["id"], "name": profile.get("name", profile["id"]), "adapter": profile.get("adapter", "")}


def connect_to():
    """MainWindow.connect_to_entries: the boards of Device > Connect to, the project's first. Those
    without LVGL come whole: the page gives one back to connect, as the session's own board."""
    import lms_bridge
    from copper_and_code_studio.core.boards import is_plain, portable_profile

    board = lms_bridge._doc().project.board or {}
    profiles = sorted(lms_bridge._profile_store().profiles(), key=lambda profile: profile["id"] != board.get("id"))
    return {
        "lvgl": [{"id": profile["id"], "name": profile["name"]} for profile in profiles if not is_plain(profile)],
        "plain": [portable_profile(profile) for profile in profiles if is_plain(profile)],
    }


def load_code():
    """MainWindow.start_on_plain_board for the Code tab: the code of (General) into the memory of a
    board without LVGL, and the line that runs it; what of the project is not sent."""
    import lms_bridge
    from copper_and_code_studio.core.i18n import tr

    project = lms_bridge._doc().project
    left_out = [tr("event code")] if any(handler.body.strip() for handler in project.code.handlers.values()) else []
    left_out += [f"{module.name}.py" for module in project.modules]
    return {"line": _session().load_code(project.code.module), "leftOut": left_out}


def has_general_code():
    """Whether (General) has code: without it there is nothing to run on a board without LVGL."""
    import lms_bridge

    return bool(lms_bridge._doc().project.code.module.strip())


def connect(port, profile=None):
    return _session().connect(port, _profile(profile))


def disconnect():
    _session().disconnect()
    return None


def info():
    return _session().info()


def state():
    session = _session()
    return {"port": session.port, "state": session.state, "deviceId": session.device_id, "profile": (session.profile or {}).get("id")}


def list_dir(path):
    return _session().list_dir(path)


def read_file(path):
    import tempfile
    from pathlib import Path

    with tempfile.TemporaryDirectory(prefix="lms-board-read-") as folder:
        local = Path(folder) / "file"
        _session().read_file(path, local)
        return {"data": base64.b64encode(local.read_bytes()).decode("ascii")}


def write_file(path, data):
    return _session().write_file(path, base64.b64decode(data))


def make_dir(path):
    return _session().make_dir(path)


def rename_path(old, new):
    return _session().rename_path(old, new)


def remove_path(path):
    return _session().remove_path(path)


def evaluate(source):
    return _session().evaluate(source, cancel=_state["cancel"])


def _progress(sent, total, name, size):
    import lms_serial

    lms_serial.progress(sent, total, name, size)


def upload(run=False):
    """MainWindow._upload: the open project, generated, compiled and sent; run starts it."""
    import copy

    import lms_bridge
    from copper_and_code_studio.gen import live

    project = copy.deepcopy(lms_bridge._doc().project)
    result = _session().upload(project, None, run=run, progress=_progress, cancel=_state["cancel"])
    active = bool(run and result.get("active"))
    current = next((index for index, page in enumerate(project.pages) if page.id == project.currentPageId), 0)
    return {
        "appPath": result.get("appPath"),
        "files": result.get("files", []),
        "reused": result.get("reused", []),
        "warnings": result.get("warnings", []),
        "sourcemap": result.get("sourcemap"),
        "output": result.get("output", ""),
        "active": active,
        "uploadKey": live.upload_key(project) if active else None,
        "designKey": live.design_key(project, current) if active else None,
    }


def _live_plan(upload_key, design_key, page_id):
    """MainWindow._send_live, up to the keys: (status, project, page, key). stale: the code
    changed since the upload, press F5; same: the page on the board is this one; changed: to send."""
    import copy

    import lms_bridge
    from copper_and_code_studio.gen import live

    project = copy.deepcopy(lms_bridge._doc().project)
    if live.upload_key(project) != upload_key:
        return "stale", project, 0, None
    ids = [page.id for page in project.pages]
    chosen = page_id if page_id in ids else project.currentPageId
    page = ids.index(chosen) if chosen in ids else 0
    key = live.design_key(project, page)
    return ("same" if key == design_key else "changed"), project, page, key


def live_check(upload_key, design_key, page_id=None):
    """Whether live_send would send: the keys compared, the board not touched. The page asks this
    first, as _send_live compares before it starts a device task."""
    return {"status": _live_plan(upload_key, design_key, page_id)[0]}


def live_send(upload_key, design_key, page_id=None):
    """MainWindow._send_live: the page of the open project, if only the graphics changed since the
    upload, and if it changed since the last update. stale: press F5; same: nothing to send."""
    from copper_and_code_studio.gen import live

    status, project, page, key = _live_plan(upload_key, design_key, page_id)
    if status != "changed":
        return {"status": status}
    _session().live_update(live.live_script(project, page), cancel=_state["cancel"])
    return {"status": "sent", "designKey": key}


def trace_errors(text, sourcemap):
    """DeviceMixin._device_output: the tracebacks the board printed, mapped to the project's code,
    the line of the error first (_trace_rows)."""
    import lms_bridge
    from copper_and_code_studio.build.compiler import traceback_errors

    modules = {module.name for module in lms_bridge._doc().project.modules}
    return sorted(traceback_errors(text, sourcemap, modules), key=lambda error: not error.get("origin"))


def install_autostart():
    """install_autostart on the open project; the transaction is kept in config_dir."""
    import copy

    import lms_bridge

    return _session().install_autostart(copy.deepcopy(lms_bridge._doc().project))


def remove_autostart():
    import copy

    import lms_bridge

    return _session().remove_autostart(copy.deepcopy(lms_bridge._doc().project))


def stop():
    return _session().stop()


def restart():
    return _session().restart()


def leave_raw():
    """Before the console takes the port: the normal prompt, as start_console(interactive=True)."""
    session = _session()
    if session._uart is not None:
        session._uart.leave_raw()
    return None


# ---- The rules of device/files.py, which upstream 0.9.12 moved out of Qt (upstream request 9) ----

DESTINATIONS = ("/flash", "/sd", "/sd/bin", "/flash/bin", "/")  # ui/device_files.py, which imports Qt


def run_line(text):
    """What to type at the board's prompt: a file of the board runs from its folder; anything else is code."""
    from copper_and_code_studio.device.files import run_line as upstream_run_line

    return upstream_run_line(text)


def protected_targets(names, destination):
    """The files that would replace what a board runs at power-on."""
    from copper_and_code_studio.device.files import protected_targets as upstream_targets

    return upstream_targets([(None, name) for name in names], destination)


def shadowed_modules(names, entries):
    """Names that would be both a folder and a module in the destination, because of this upload."""
    from copper_and_code_studio.device.files import shadowed_modules as upstream_shadowed

    return upstream_shadowed([(None, name) for name in names], entries)


def skipped(relative):
    """folder_items' rule: a part that is a cache, a version-control folder or hidden is left out."""
    from copper_and_code_studio.device.files import SKIPPED

    return any(part in SKIPPED or part.startswith(".") for part in relative.split("/"))


UPLOAD_DIR = "/board-upload"


def upload_files(names, destination, compile_python=False):
    """DeviceSession.upload_files on the files the page wrote under UPLOAD_DIR, by their names."""
    from pathlib import Path

    items = [(Path(UPLOAD_DIR) / name, name) for name in names]
    try:
        return _session().upload_files(items, destination, compile_python, progress=_progress, cancel=_state["cancel"])
    finally:
        import shutil

        shutil.rmtree(UPLOAD_DIR, ignore_errors=True)


def program_root(profile=None):
    """device/files.py program_root, of the profile given (a board without LVGL) or of the project's
    board: the flash of the STM32 boards, else the root. A project without a board has the root too,
    as upstream: the connection then says that a board profile is needed."""
    from copper_and_code_studio.device.files import program_root as upstream_root
    import lms_bridge

    return upstream_root(profile or lms_bridge._doc().project.board)


METHODS = {
    "project_board": project_board,
    "connect_to": connect_to,
    "connect": connect,
    "load_code": load_code,
    "has_general_code": has_general_code,
    "disconnect": disconnect,
    "info": info,
    "state": state,
    "list_dir": list_dir,
    "read_file": read_file,
    "write_file": write_file,
    "make_dir": make_dir,
    "rename_path": rename_path,
    "remove_path": remove_path,
    "evaluate": evaluate,
    "upload": upload,
    "live_check": live_check,
    "live_send": live_send,
    "trace_errors": trace_errors,
    "install_autostart": install_autostart,
    "remove_autostart": remove_autostart,
    "stop": stop,
    "restart": restart,
    "leave_raw": leave_raw,
    "run_line": run_line,
    "protected_targets": protected_targets,
    "shadowed_modules": shadowed_modules,
    "upload_files": upload_files,
    "program_root": program_root,
    "destinations": lambda: list(DESTINATIONS),
}


def _error(error):
    reply = {"type": type(error).__name__, "message": str(error), "traceback": traceback.format_exc()}
    if isinstance(error, DeviceError):
        from copper_and_code_studio.core.i18n import device_error_text

        # what a copy that failed left undone, and whether the board was reset before it
        note, stopped = getattr(error, "note", ""), getattr(error, "app_stopped", False)
        reply.update(code=error.code, output=error.output, errors=error.errors, warnings=error.warnings, note=note, appStopped=stopped, text=device_error_text(error.code, error.output, note))
    return reply


def call(method, arguments_json):
    """One operation on the board, called with stack switching; one at a time (the page queues).

    A call that asks nothing of the board (trace_errors, from a timer of the page) can come while
    an operation waits for the board: the operation's cancel is put back when that call ends."""
    waiting = _state["cancel"]
    _state["cancel"] = threading.Event()
    try:
        arguments = json.loads(arguments_json)
        function = METHODS[method]
        result = function(*arguments) if isinstance(arguments, list) else function(**arguments)
        return json.dumps({"ok": True, "result": result}, ensure_ascii=False)
    except Exception as error:  # every failure goes back to the page, never lost in the worker
        return json.dumps({"ok": False, "error": _error(error)}, ensure_ascii=False)
    finally:
        _state["cancel"] = waiting


def cancel():
    """Called without stack switching while a board call waits: it stops after the current command."""
    if _state["cancel"] is not None:
        _state["cancel"].set()
    return json.dumps({"ok": True, "result": None})
