"""Deterministic layout checks (12.4): buttons a few dp off centre, and the same button at different sizes."""
from app.agent import observation as obs
from tests.test_agent_loop import ScriptedModel, call, client, el, parsed, start, step  # noqa: F401 (fixture)

# 1080 px wide at 420 dpi: 1 dp = 2.625 px.
CENTRED = el("Continue", bounds="[240,1800][840,1940]")         # centre 540: centred
SLIGHTLY_OFF = el("Continue", bounds="[270,1800][870,1940]")    # centre 570: 11 dp right
TO_ONE_SIDE = el("Skip", bounds="[700,1800][1000,1940]")        # centre 850: placed right on purpose
PAIR = [el("Cancel", bounds="[60,1800][500,1940]"), el("Save", bounds="[600,1800][1040,1940]")]


def notes(raw):
	return obs.alignment_notes(parsed(raw), 420, 1080)


def test_a_centred_button_and_one_placed_to_the_side_are_not_flagged():
	assert notes([CENTRED]) == []
	assert notes([TO_ONE_SIDE]) == []


def test_a_button_a_few_dp_off_centre_is_flagged():
	out = notes([SLIGHTLY_OFF])
	assert out == ["1 button(s) almost but not quite centred: [0] 11dp right of the centre of the screen"]


def test_buttons_sharing_a_row_or_touching_an_edge_are_not_flagged():
	assert notes(PAIR + [el("Tab", bounds="[0,2200][560,2340]")]) == []


def test_centre_is_measured_in_the_container_around_the_button():
	card = el("", "android.widget.FrameLayout", "[0,1000][700,1600]", clickable=False, rid="app:id/card")
	inside = el("Buy", bounds="[200,1400][500,1500]")  # centre 350 = the card's centre
	assert notes([card, inside]) == []
	assert notes([card, el("Buy", bounds="[230,1400][530,1500]")])[0].endswith("11dp right of the centre of [0]")


def test_the_same_button_at_another_size_on_another_screen_is_flagged_once():
	sizes = obs.ButtonSizes()
	small = el("Next", bounds="[240,2000][840,2110]")   # 229 x 42 dp
	tall = el("Next", bounds="[240,2000][840,2168]")    # 229 x 64 dp
	assert sizes.check(parsed([small]), "S1", 1, 420, 1080, 2400) == []
	assert sizes.check(parsed([tall]), "S1", 2, 420, 1080, 2400) == []  # same screen: state may change it
	out = sizes.check(parsed([tall]), "S2", 3, 420, 1080, 2400)
	assert out == ['1 button(s) drawn at a different size than on an earlier screen: '
				   '[0] "Next" is 229x64dp here but 229x42dp on S1 (step 1)']
	assert sizes.check(parsed([tall]), "S3", 4, 420, 1080, 2400) == []  # flagged once a run


def test_small_differences_and_list_rows_are_not_flagged():
	sizes = obs.ButtonSizes()
	sizes.check(parsed([el("Next", bounds="[240,2000][840,2110]")]), "S1", 1, 420, 1080, 2400)
	assert sizes.check(parsed([el("Next", bounds="[240,2000][840,2120]")]), "S2", 2, 420, 1080, 2400) == []
	feed = {**el("", "android.widget.ListView", "[0,300][1080,2000]", clickable=False), "scrollable": True}
	sizes.check(parsed([feed, el("Open", bounds="[100,400][980,520]")]), "S1", 1, 420, 1080, 2400)
	assert sizes.check(parsed([feed, el("Open", bounds="[100,400][980,800]")]), "S2", 2, 420, 1080, 2400) == []


def test_the_agent_is_told_to_confirm_layout_flags_on_the_screenshot(client):
	model = ScriptedModel([{"tool_calls": [call("press_back", why="x")]}])
	run_id = start(client, model)
	step(client, run_id, 1, [SLIGHTLY_OFF])
	sent = model.calls[0]["messages"][-1]["content"][0]["text"]
	assert "Layout check (confirm on the screenshot):" in sent and "11dp right" in sent
	assert "Layout check: when it flags" in model.calls[0]["messages"][0]["content"]
