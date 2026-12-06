"""Turns a raw UI tree into what the agent reads each turn.

- A numbered element list (the agent taps by index, so it never guesses pixels).
- A deterministic accessibility check: controls with no name, touch targets under 48 dp.
- Deterministic layout checks: buttons a few dp off centre, and the same button drawn
  at different sizes on different screens.
- Screen identity: two observations are the same screen when they share at least
  60% of their element signatures. Exact hashes break on clocks, counters and
  loading lists; overlap does not. Screens with too few labels to compare (Flutter,
  games) are compared by a fingerprint of their screenshot instead.
"""
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Set, Tuple

from app.schemas.agent import UiElementIn

SAME_SCREEN = 0.6
MIN_TARGET_DP = 48
MAX_LISTED = 90
MAX_NAME = 70

_BOUNDS = re.compile(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]")


@dataclass
class Element:
	index: int
	kind: str  # field | button | toggle | list | text
	name: str
	resource_id: str
	x1: int
	y1: int
	x2: int
	y2: int
	clickable: bool
	checked: Optional[bool]

	@property
	def cx(self) -> int:
		return (self.x1 + self.x2) // 2

	@property
	def cy(self) -> int:
		return (self.y1 + self.y2) // 2

	def contains(self, other: "Element") -> bool:
		return (
			self.x1 <= other.x1 and self.y1 <= other.y1
			and self.x2 >= other.x2 and self.y2 >= other.y2
			and self is not other
		)

	def describe(self) -> str:
		label = f'"{self.name}"' if self.name else "(no name)"
		extra = []
		if self.resource_id:
			extra.append(f"id={self.resource_id}")
		if self.checked is not None:
			extra.append("on" if self.checked else "off")
		tail = f" {' '.join(extra)}" if extra else ""
		return f"[{self.index}] {self.kind} {label} at ({self.cx},{self.cy}){tail}"


def _short_id(resource_id: str) -> str:
	return resource_id.split("/", 1)[-1] if resource_id else ""


def _kind(el: UiElementIn) -> str:
	cls = el.class_full or el.class_name
	if cls.endswith("EditText") or "TextField" in cls:
		return "field"
	if el.checkable:
		return "toggle"
	if el.clickable:
		return "button"
	if el.scrollable:
		return "list"
	return "text"


def parse_elements(raw: Sequence[UiElementIn]) -> List[Element]:
	"""Keeps the elements worth showing, numbered in screen order."""
	out: List[Element] = []
	for el in raw:
		if not el.enabled:
			continue
		m = _BOUNDS.search(el.bounds or "")
		if not m:
			continue
		x1, y1, x2, y2 = map(int, m.groups())
		if x2 - x1 <= 1 or y2 - y1 <= 1:
			continue
		name = " ".join((el.text or el.content_desc or "").split())[:MAX_NAME]
		kind = _kind(el)
		if not name and kind == "text" and not el.resource_id:
			continue
		out.append(Element(
			index=0, kind=kind, name=name, resource_id=_short_id(el.resource_id),
			x1=x1, y1=y1, x2=x2, y2=y2, clickable=el.clickable or el.checkable,
			checked=el.checked if el.checkable else None,
		))
	out.sort(key=lambda e: (e.y1, e.x1))
	for i, e in enumerate(out):
		e.index = i
	return out


EDGE_PX = 2  # an element this close to an edge is treated as cut by it


def _cut_axes(e: Element, lists: List[Element], screen_w: int, screen_h: int) -> Tuple[bool, bool]:
	"""Whether e's width / height is cut by the screen edge or by a scrolling list around it.

	A row half scrolled out of a list, or a button under the screen edge, measures small
	but is not: the check skips the axis that is cut.
	"""
	boxes = [(0, 0, screen_w, screen_h)] if screen_w and screen_h else []
	boxes += [(l.x1, l.y1, l.x2, l.y2) for l in lists if l.contains(e)]
	w_cut = any(e.x1 <= x1 + EDGE_PX or e.x2 >= x2 - EDGE_PX for x1, _, x2, _ in boxes)
	h_cut = any(e.y1 <= y1 + EDGE_PX or e.y2 >= y2 - EDGE_PX for _, y1, _, y2 in boxes)
	return w_cut, h_cut


def accessibility_notes(elements: List[Element], density_dpi: int, screen_w: int = 0, screen_h: int = 0) -> List[str]:
	"""Deterministic checks. The agent confirms them on the screenshot before reporting."""
	unnamed, small = [], []
	named = [e for e in elements if e.name]
	lists = [e for e in elements if e.kind == "list"]
	scale = 160.0 / max(density_dpi, 80)
	for e in elements:
		if not (e.clickable or e.kind == "field"):
			continue
		if not e.name and not any(e.contains(n) for n in named):
			unnamed.append(e.index)
		if not e.clickable:
			continue
		w_dp, h_dp = (e.x2 - e.x1) * scale, (e.y2 - e.y1) * scale
		w_cut, h_cut = _cut_axes(e, lists, screen_w, screen_h)
		if (w_dp < MIN_TARGET_DP and not w_cut) or (h_dp < MIN_TARGET_DP and not h_cut):
			small.append(f"[{e.index}] {round(w_dp)}x{round(h_dp)}dp")
	notes = []
	if unnamed:
		notes.append(f"{len(unnamed)} control(s) with no accessible name: " + ", ".join(f"[{i}]" for i in unnamed[:8]))
	if small:
		notes.append(f"{len(small)} touch target(s) under {MIN_TARGET_DP}dp: " + ", ".join(small[:8]))
	return notes


OFF_CENTRE_MIN_DP = 4  # closer than this to the centre: centred
OFF_CENTRE_MAX_DP = 24  # further than this: placed to one side on purpose, not a slip
SIZE_DIFF_DP = 8  # the same button may differ by this much between screens...
SIZE_DIFF_RATIO = 0.15  # ...or by this share of its size


def _dp_scale(density_dpi: int) -> float:
	return 160.0 / max(density_dpi, 80)


def _overlaps_rows(a: Element, b: Element) -> bool:
	return a.y1 < b.y2 and b.y1 < a.y2


def alignment_notes(elements: List[Element], density_dpi: int, screen_w: int) -> List[str]:
	"""Buttons that look meant to be centred but are a few dp off.

	A button alone on its row and almost centred in its container (the smallest element
	around it, else the screen) is flagged; one far from the centre is placed on purpose,
	and one sharing its row with other controls is part of a group.
	"""
	if screen_w <= 0:
		return []
	scale = _dp_scale(density_dpi)
	off = []
	for e in elements:
		if not e.clickable or e.kind not in ("button", "toggle"):
			continue
		around = [c for c in elements if c.contains(e) and (c.x1 < e.x1 or c.x2 > e.x2)]
		box = min(around, key=lambda c: (c.x2 - c.x1) * (c.y2 - c.y1), default=None)
		x1, x2 = (box.x1, box.x2) if box else (0, screen_w)
		if e.x1 <= x1 + EDGE_PX or e.x2 >= x2 - EDGE_PX:
			continue  # touches the side: aligned to it, not centred
		if any(o is not e and o.clickable and not o.contains(e) and not e.contains(o) and _overlaps_rows(o, e)
			and x1 <= o.x1 and o.x2 <= x2 for o in elements):
			continue  # shares its row with another control
		shift = (e.cx - (x1 + x2) / 2) * scale
		if OFF_CENTRE_MIN_DP < abs(shift) <= OFF_CENTRE_MAX_DP:
			where = "the screen" if box is None else f"[{box.index}]"
			off.append(f"[{e.index}] {round(abs(shift))}dp {'right' if shift > 0 else 'left'} of the centre of {where}")
	if not off:
		return []
	return [f"{len(off)} button(s) almost but not quite centred: " + ", ".join(off[:6])]


class ButtonSizes:
	"""Remembers each named button's size per screen, to flag the same button drawn at different sizes.

	"The same button" is the same label (or the same id when it has no label). Rows inside a
	list are skipped: their size follows their content. Each button is flagged once a run.
	"""

	def __init__(self) -> None:
		self._seen: Dict[str, Tuple[str, int, int, int]] = {}  # key -> (screen, step, w_dp, h_dp)
		self._flagged: Set[str] = set()

	@staticmethod
	def _key(e: Element) -> str:
		return f"name:{e.name.lower()}" if e.name else (f"id:{e.resource_id}" if e.resource_id else "")

	def check(self, elements: List[Element], screen_id: str, step: int, density_dpi: int,
			  screen_w: int = 0, screen_h: int = 0) -> List[str]:
		scale = _dp_scale(density_dpi)
		lists = [l for l in elements if l.kind == "list"]
		notes = []
		for e in elements:
			key = self._key(e)
			if not key or e.kind != "button" or any(l.contains(e) for l in lists):
				continue
			if screen_w and screen_h and any(_cut_axes(e, [], screen_w, screen_h)):
				continue  # cut by the screen edge: its size is not its real size
			w, h = round((e.x2 - e.x1) * scale), round((e.y2 - e.y1) * scale)
			first = self._seen.get(key)
			if first is None:
				self._seen[key] = (screen_id, step, w, h)
				continue
			fs, fstep, fw, fh = first
			if fs == screen_id or key in self._flagged:
				continue
			if any(abs(a - b) > SIZE_DIFF_DP and abs(a - b) > SIZE_DIFF_RATIO * max(a, b) for a, b in ((w, fw), (h, fh))):
				self._flagged.add(key)
				label = f'"{e.name}"' if e.name else f"id={e.resource_id}"
				notes.append(f"[{e.index}] {label} is {w}x{h}dp here but {fw}x{fh}dp on {fs} (step {fstep})")
		if not notes:
			return []
		return [f"{len(notes)} button(s) drawn at a different size than on an earlier screen: " + "; ".join(notes[:4])]


def signature(elements: List[Element]) -> Set[str]:
	"""What identifies a screen: its controls and ids, not their positions or counters."""
	sig = set()
	for e in elements:
		if e.resource_id:
			sig.add(f"id:{e.resource_id}")
		if e.clickable or e.kind == "field":
			sig.add(f"{e.kind}:{re.sub(r'[0-9]+', '#', e.name.lower())}")
	return sig


def similarity(a: Set[str], b: Set[str]) -> float:
	if not a and not b:
		return 1.0
	return len(a & b) / max(len(a | b), 1)


MIN_SIGNATURE = 3  # fewer controls than this: the elements cannot tell screens apart
FINGERPRINT_SIZE = 16  # 16 x 16 = 256 bits
SAME_PICTURE = 30  # at most this many of the 256 bits differ: the same screen (tuned on real runs)


def screen_fingerprint(png_b64: Optional[str], keyboard_top: Optional[int] = None) -> Optional[int]:
	"""A difference hash of the screenshot, for screens with no labels (many Flutter apps).

	The status and navigation bars are left out (a clock must not make a new screen), and so is
	the keyboard when it is open. Each bit says whether a pixel is brighter than its right-hand
	neighbour on a 17 x 16 grey thumbnail. None when the image cannot be read.
	"""
	if not png_b64:
		return None
	try:
		import base64, io  # noqa: E401
		from PIL import Image

		im = Image.open(io.BytesIO(base64.b64decode(png_b64))).convert("L")
		w, h = im.size
		bottom = int(h * 0.96)
		if keyboard_top and int(h * 0.3) < keyboard_top < bottom:
			bottom = keyboard_top
		im = im.crop((0, int(h * 0.06), w, bottom)).resize((FINGERPRINT_SIZE + 1, FINGERPRINT_SIZE), Image.LANCZOS)
		px = im.tobytes()
		bits, row = 0, FINGERPRINT_SIZE + 1
		for r in range(FINGERPRINT_SIZE):
			for c in range(FINGERPRINT_SIZE):
				bits = (bits << 1) | (px[r * row + c] > px[r * row + c + 1])
		return bits
	except Exception:  # a screenshot that cannot be read must not break the step
		return None


def picture_distance(a: int, b: int) -> int:
	return bin(a ^ b).count("1")


@dataclass
class ScreenMap:
	"""Distinct screens seen during a run, in the order they were first reached.

	Screens are told apart by their controls when they have enough (MIN_SIGNATURE), and by a
	fingerprint of the screenshot when they do not: an app that draws itself (Flutter, games)
	often exposes no labels, and every screen would otherwise look the same.
	"""

	screens: List[Tuple[str, Set[str], int, str]] = field(default_factory=list)  # id, sig, first step, title
	visits: Dict[str, int] = field(default_factory=dict)
	pictures: Dict[str, Optional[int]] = field(default_factory=dict)  # id -> fingerprint of its first screenshot

	def locate(self, sig: Set[str], step: int, title: str, picture: Optional[int] = None) -> Tuple[str, bool]:
		best_id, best = None, 0.0
		for sid, s, _, _ in self.screens:
			score = self._same(sig, s, picture, self.pictures.get(sid))
			if score > best:
				best_id, best = sid, score
		if best_id is not None and best > 0:
			self.visits[best_id] = self.visits.get(best_id, 0) + 1
			return best_id, False
		sid = f"S{len(self.screens) + 1}"
		self.screens.append((sid, sig, step, title))
		self.pictures[sid] = picture
		self.visits[sid] = 1
		return sid, True

	@staticmethod
	def _same(sig: Set[str], other: Set[str], pic: Optional[int], other_pic: Optional[int]) -> float:
		"""How alike two screens are (0 = different screens, higher = more alike)."""
		if len(sig) >= MIN_SIGNATURE and len(other) >= MIN_SIGNATURE:
			score = similarity(sig, other)
			return score if score >= SAME_SCREEN else 0.0
		if pic is not None and other_pic is not None:
			d = picture_distance(pic, other_pic)
			return 1 - d / FINGERPRINT_SIZE ** 2 if d <= SAME_PICTURE else 0.0
		score = similarity(sig, other)  # no picture to compare: as before
		return score if score >= SAME_SCREEN else 0.0

	def first_step(self, sid: str) -> int:
		return next((s for i, _, s, _ in self.screens if i == sid), 0)

	def titles(self) -> List[Tuple[str, int, str, int]]:
		return [(sid, step, title, self.visits.get(sid, 0)) for sid, _, step, title in self.screens]


def screen_title(elements: List[Element]) -> str:
	"""A short human label for a screen: its first few visible names."""
	names = [e.name for e in elements if e.name][:4]
	return " / ".join(names)[:90] or "(no text)"


def covered_by_keyboard(elements: List[Element], top: int, bottom: int) -> Set[int]:
	"""Indexes of the elements whose centre is under the on-screen keyboard (they cannot be tapped)."""
	if bottom <= top:
		return set()
	return {e.index for e in elements if top <= e.cy <= bottom}


def keyboard_note(elements: List[Element], covered: Set[int], top: int, bottom: int, estimated: bool) -> str:
	where = f"the bottom of the screen (about y {top}-{bottom})" if estimated else f"y {top}-{bottom}"
	note = f"The on-screen keyboard is open and covers {where}."
	if covered:
		hidden = [e for e in elements if e.index in covered]
		listed = ", ".join(f'[{e.index}] {e.kind} "{e.name}"' if e.name else f"[{e.index}] {e.kind}" for e in hidden[:8])
		more = f" and {len(hidden) - 8} more" if len(hidden) > 8 else ""
		note += (f" Hidden behind it: {listed}{more}. Do not tap them now: call hide_keyboard (or scroll) first. "
				 "If an important button (submit, save, sign in, next) stays hidden while you type and the screen "
				 "does not scroll to it, report it as a layout issue.")
	return note


def format_elements(elements: List[Element], covered: Optional[Set[int]] = None) -> str:
	if not elements:
		return "(the UI tree is empty: the app may draw everything itself, e.g. a game or a canvas. Use tap_xy on what you see in the screenshot.)"
	covered = covered or set()
	lines = [e.describe() + (" (under keyboard)" if e.index in covered else "") for e in elements[:MAX_LISTED]]
	if len(elements) > MAX_LISTED:
		lines.append(f"... {len(elements) - MAX_LISTED} more elements below; scroll or use tap_xy.")
	return "\n".join(lines)


SYSTEM_DIALOG_PACKAGES = ("permissioncontroller", "packageinstaller", "com.android.systemui", "com.android.settings.intelligence")


def front_app_note(app_package: Optional[str], front: Optional[str]) -> Tuple[Optional[str], bool]:
	"""What to tell the agent about the app in front, and whether it is outside the app under test.

	A system dialog (a permission request, "App isn't responding") belongs to the test: it is
	answered, not escaped. The home screen means the app closed or went to the background.
	"""
	if not app_package or not front or front == app_package:
		return None, False
	f = front.lower()
	if f == "android" or any(s in f for s in SYSTEM_DIALOG_PACKAGES):
		return (f"An Android system dialog is in front ({front}). If it asks for a permission, answer it as the "
				"persona would. If it says the app is not responding or has stopped, report that as a major issue "
				"(or a blocker if it keeps happening)."), False
	if "launcher" in f or f.endswith(".home") or "trebuchet" in f:
		return (f"You are OUTSIDE the app under test: the home screen is in front ({front}). If your last action "
				f"should not have left {app_package}, the app may have closed or crashed: report it. Call relaunch_app "
				"to bring the app back."), True
	return (f"You are OUTSIDE the app under test: another app is in front ({front}). If the flow needs it (Google "
			f"sign-in, a share sheet, the browser for a link) finish that step; otherwise press_back or call "
			f"relaunch_app to return to {app_package}."), True


# Words of a failure (not of a validation message about input, which is the app working).
FAILURE_RE = re.compile(
	r"\b(unable to|failed|failure|fails?|something went wrong|went wrong|couldn'?t|could not|can'?t load|cannot load|"
	r"error|errors|try again|timed? ?out|no internet|unavailable|not available|crash(?:ed|es)?|not respond\w*|"
	r"stuck|did not load|didn'?t load|does not load|doesn'?t load|not load\w*|never load\w*|blank screen)\b",
	re.I,
)
# "no errors", "without any crash", "did not crash"...: a sentence saying nothing went wrong.
NO_FAILURE_RE = re.compile(r"\b(no|without|zero|never|not any|did not|didn'?t)\b[^.]{0,25}\b(errors?|crash\w*|fail\w*|issues?|problems?)\b", re.I)
_STOP = {"the", "this", "that", "with", "when", "then", "from", "into", "after", "before", "screen", "app",
		 "page", "button", "shows", "showed", "shown", "while", "were", "which", "there", "their", "also"}


def error_texts(elements: List[Element]) -> List[str]:
	"""Text on screen that reads like a failure (\"Unable to load complaints\"). Fields are left out."""
	return [e.name for e in elements
			if e.name and e.kind != "field" and len(e.name) <= 160 and FAILURE_RE.search(e.name)]


def failure_sentences(text: str) -> List[str]:
	"""The sentences of a summary that report something going wrong."""
	sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", text or "") if s.strip()]
	return [s for s in sentences if FAILURE_RE.search(s) and not NO_FAILURE_RE.search(s)]


def _words(text: str) -> Set[str]:
	return {w for w in re.findall(r"[a-z]{4,}", (text or "").lower()) if w not in _STOP}


def covered_by_issue(sentence: str, issue_texts: Sequence[str]) -> bool:
	"""Whether an issue already reports what a sentence of the summary describes (2 shared words)."""
	words = _words(sentence)
	return any(len(words & _words(t)) >= 2 for t in issue_texts)


def crash_lines(lines: Sequence[str]) -> List[str]:
	"""The meaningful part of a logcat crash buffer: the exception and its first frames."""
	keep = [l.rstrip() for l in lines if l.strip() and not l.startswith("-----")]
	return keep[-20:]


def is_fatal(lines: Sequence[str]) -> bool:
	text = "\n".join(lines)
	return "FATAL EXCEPTION" in text or "ANR in" in text or "Fatal signal" in text
