# The input injector (XTEST). One JSON object per line on stdin, one JSON answer per line on stdout, after the X server has taken the event (a round trip), with the pointer where it is now.
#   {"id":1,"op":"move","x":10,"y":20}        {"id":2,"op":"button","n":1,"down":true}      {"id":3,"op":"key","name":"Return","down":true}
#   {"id":7,"op":"app","x":10,"y":20}   the program on top at a point (no point: the one with the keyboard): app and title
#   {"id":4,"op":"scroll","dx":0,"dy":120}     {"id":5,"op":"type","text":"hello"}            {"id":6,"op":"pointer"}
import json
import sys

from Xlib import X, XK, display
from Xlib.ext import xtest

d = display.Display()
root = d.screen().root
SHIFT = d.keysym_to_keycode(XK.string_to_keysym("Shift_L"))
NAMED = {"\n": "Return", "\t": "Tab", " ": "space"}


def pointer():
    p = root.query_pointer()
    return {"x": p.root_x, "y": p.root_y}


def keycodes(keysym):
    found = d.keysym_to_keycodes(keysym)
    for code, index in found:
        if code:
            return code, bool(index & 1)
    return None, False


def key_named(name, down):
    sym = XK.string_to_keysym(name)
    if sym == 0:
        raise ValueError("unknown key " + name)
    code, shifted = keycodes(sym)
    if code is None:
        raise ValueError("no key for " + name)
    if down and shifted:
        xtest.fake_input(d, X.KeyPress, SHIFT)
    xtest.fake_input(d, X.KeyPress if down else X.KeyRelease, code)
    if (not down) and shifted:
        xtest.fake_input(d, X.KeyRelease, SHIFT)


def type_text(text):
    for ch in text:
        name = NAMED.get(ch)
        sym = XK.string_to_keysym(name) if name else ord(ch)
        code, shifted = keycodes(sym)
        if code is None:
            raise ValueError("cannot type " + repr(ch))
        if shifted:
            xtest.fake_input(d, X.KeyPress, SHIFT)
        xtest.fake_input(d, X.KeyPress, code)
        xtest.fake_input(d, X.KeyRelease, code)
        if shifted:
            xtest.fake_input(d, X.KeyRelease, SHIFT)


def scroll(dx, dy):
    # One wheel click is about 40 pixels. Buttons 4 and 5 are up and down, 6 and 7 left and right.
    for amount, minus, plus in ((dy, 4, 5), (dx, 6, 7)):
        clicks = min(50, max(0, round(abs(amount) / 40)))
        if amount != 0 and clicks == 0:
            clicks = 1
        button = plus if amount > 0 else minus
        for _ in range(clicks):
            xtest.fake_input(d, X.ButtonPress, button)
            xtest.fake_input(d, X.ButtonRelease, button)


def wm_class(w):
    try:
        c = w.get_wm_class()
    except Exception:
        return None
    return c[1] if c else None


def wm_title(w):
    try:
        n = w.get_wm_name()
    except Exception:
        return ""
    return n if isinstance(n, str) else ""


def app_of(w, depth=0):
    """The class and title of the program in this window: its own, or the first one of its children that has one (a window manager's frame holds the program's window)."""
    cls = wm_class(w)
    if cls:
        return cls, wm_title(w)
    if depth >= 3:
        return None
    try:
        children = w.query_tree().children
    except Exception:
        return None
    for child in children:
        found = app_of(child, depth + 1)
        if found:
            return found
    return None


def app_at(x, y):
    """The program whose window is on top at this point; with no point, the one that has the keyboard."""
    if x is None or y is None:
        w = d.get_input_focus().focus
        for _ in range(6):
            if not hasattr(w, "query_tree"):
                return None
            cls = wm_class(w)
            if cls:
                return cls, wm_title(w)
            w = w.query_tree().parent
        return None
    for w in reversed(root.query_tree().children):
        try:
            if w.get_attributes().map_state != X.IsViewable:
                continue
            g = w.get_geometry()
        except Exception:
            continue
        if g.x <= x < g.x + g.width and g.y <= y < g.y + g.height:
            found = app_of(w)
            if found:
                return found
    return None


def handle(req):
    op = req.get("op")
    if op == "app":
        x = req.get("x")
        y = req.get("y")
        found = app_at(None if x is None else int(x), None if y is None else int(y))
        out = pointer()
        out["app"] = found[0] if found else ""
        out["title"] = found[1] if found else ""
        return out
    if op == "move":
        xtest.fake_input(d, X.MotionNotify, x=int(req["x"]), y=int(req["y"]))
    elif op == "button":
        xtest.fake_input(d, X.ButtonPress if req.get("down") else X.ButtonRelease, int(req["n"]))
    elif op == "key":
        key_named(str(req["name"]), bool(req.get("down")))
    elif op == "type":
        type_text(str(req["text"]))
    elif op == "scroll":
        scroll(int(req.get("dx", 0)), int(req.get("dy", 0)))
    elif op == "pointer":
        pass
    else:
        raise ValueError("unknown op " + str(op))
    d.sync()
    return pointer()


for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        req = json.loads(line)
    except ValueError:
        continue
    try:
        out = {"id": req.get("id"), "ok": True, **handle(req)}
    except Exception as e:  # a bad key name or value is an answer, not a crash
        out = {"id": req.get("id"), "ok": False, "error": str(e)}
    sys.stdout.write(json.dumps(out) + "\n")
    sys.stdout.flush()
