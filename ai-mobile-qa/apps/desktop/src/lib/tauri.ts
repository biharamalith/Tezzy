import { invoke } from "@tauri-apps/api/tauri";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type LogLevel = "info" | "warn" | "error" | "debug";

export type LogEvent = {
    level: LogLevel;
    message: string;
    ts: number;
};

export type Device = {
    serial: string;
    state: string;
    model?: string | null;
    product?: string | null;
    transport_id?: string | null;
};

export type DeviceStateEvent = {
    active_serial?: string | null;
    devices: Device[];
};

export type DeviceState = {
    activeSerial: string | null;
    devices: Device[];
};

export type EnvStatus = {
    adb_available: boolean;
    version?: string | null;
    message?: string | null;
};

export type ScrcpyStateEvent = {
    status: "running" | "stopped" | "error";
    message?: string | null;
    device_serial?: string | null;
};

export type ScrcpyStatus = {
    running: boolean;
    device_serial?: string | null;
};

export type InstallResult = {
    success: boolean;
    message: string;
    package_name?: string | null;
    stdout: string;
    stderr: string;
};

export type AppiumStateEvent = {
    status: "not_installed" | "installing" | "ready" | "starting" | "running" | "stopped" | "error";
    message?: string | null;
    port?: number | null;
};

export type SessionStateEvent = {
    status: "none" | "creating" | "active" | "error";
    session_id?: string | null;
    device_serial?: string | null;
    message?: string | null;
};

export type AppiumInstallInfo = {
    installed: boolean;
    appium_path: string;
    node_path: string;
};

export type AppiumServerStatus = {
    running: boolean;
    port?: number | null;
};

export async function invokeEnvCheck(): Promise<EnvStatus> {
    return invoke<EnvStatus>("env_check");
}

export async function invokeListDevices(): Promise<Device[]> {
    return invoke<Device[]>("list_devices");
}

export async function invokeSetActiveDevice(serial: string): Promise<void> {
    return invoke("set_active_device", { serial });
}

export async function listenLog(handler: (event: LogEvent) => void) {
    return listen<LogEvent>("tezzy:log", (event) => handler(event.payload));
}

export async function listenDeviceState(handler: (state: DeviceState) => void) {
    return listen<DeviceStateEvent>("tezzy:device_state", (event) => {
        handler({
            activeSerial: event.payload.active_serial ?? null,
            devices: event.payload.devices,
        });
    });
}

export async function listenScrcpyState(handler: (state: ScrcpyStateEvent) => void) {
    return listen<ScrcpyStateEvent>("tezzy:scrcpy_state", (event) => handler(event.payload));
}

export async function invokeStartScrcpy(): Promise<string> {
    return invoke<string>("start_scrcpy_preview");
}

export async function invokeStopScrcpy(): Promise<string> {
    return invoke<string>("stop_scrcpy_preview");
}

export async function invokeGetScrcpyStatus(): Promise<ScrcpyStatus> {
    return invoke<ScrcpyStatus>("get_scrcpy_preview_status");
}

/** Where the embedded mirror goes: physical pixels in Tezzy's window (CSS px × devicePixelRatio); r = corner radius. */
export type MirrorBounds = { x: number; y: number; w: number; h: number; r?: number };

export async function invokeStartMirror(bounds: MirrorBounds): Promise<string> {
    return invoke<string>("start_mirror", { bounds });
}

export async function invokeSetMirrorBounds(bounds: MirrorBounds, visible: boolean): Promise<void> {
    return invoke<void>("set_mirror_bounds", { bounds, visible });
}

export async function invokeStopMirror(): Promise<string> {
    return invoke<string>("stop_mirror");
}

// ── Phone profiles (wm size / wm density) ─────────────────────────────────────

/** The screen apps are laid out at now, and the phone's real one. */
export type ScreenProfile = {
    width: number;
    height: number;
    density: number;
    physical_width: number;
    physical_height: number;
    physical_density: number;
    overridden: boolean;
};

export async function invokeGetScreenProfile(): Promise<ScreenProfile> {
    return invoke<ScreenProfile>("get_screen_profile");
}

export async function invokeSetScreenProfile(width: number, height: number, density: number, label: string): Promise<ScreenProfile> {
    return invoke<ScreenProfile>("set_screen_profile", { width, height, density, label });
}

export async function invokeResetScreenProfile(): Promise<ScreenProfile> {
    return invoke<ScreenProfile>("reset_screen_profile");
}

/** Fires when a phone profile is applied or reset. */
export async function listenScreenProfile(handler: (profile: ScreenProfile) => void): Promise<UnlistenFn> {
    return listen<ScreenProfile>("tezzy:display_changed", (e) => handler(e.payload));
}

export async function invokeInstallAndLaunchApk(apkPath: string): Promise<InstallResult> {
    return invoke<InstallResult>("install_and_launch_apk", { apkPath });
}

export async function listenAppiumState(handler: (state: AppiumStateEvent) => void) {
    return listen<AppiumStateEvent>("tezzy:appium_state", (event) => handler(event.payload));
}

export async function listenSessionState(handler: (state: SessionStateEvent) => void) {
    return listen<SessionStateEvent>("tezzy:session_state", (event) => handler(event.payload));
}

export async function invokeEnsureAppium(): Promise<AppiumInstallInfo> {
    return invoke<AppiumInstallInfo>("ensure_appium");
}

export async function invokeStartAppium(port?: number): Promise<string> {
    return invoke<string>("start_appium", { port });
}

export async function invokeStopAppium(): Promise<string> {
    return invoke<string>("stop_appium");
}

export async function invokeGetAppiumStatus(): Promise<AppiumServerStatus> {
    return invoke<AppiumServerStatus>("get_appium_status");
}

export async function invokeCreateSession(packageName?: string): Promise<string> {
    return invoke<string>("create_appium_session", { packageName });
}

export async function invokeDestroySession(): Promise<string> {
    return invoke<string>("destroy_appium_session");
}

export async function invokeActionTap(x: number, y: number): Promise<string> {
    return invoke<string>("action_tap", { x, y });
}

export async function invokeActionBack(): Promise<string> {
    return invoke<string>("action_back");
}

export async function invokeActionSwipe(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs: number
): Promise<string> {
    return invoke<string>("action_swipe", { x1, y1, x2, y2, durationMs });
}

export async function invokeActionInput(text: string): Promise<string> {
    return invoke<string>("action_input", { text });
}

export async function invokeActionClearField(): Promise<string> {
    return invoke<string>("action_clear_field");
}

export async function invokeActionScreenshot(): Promise<string> {
    return invoke<string>("action_screenshot");
}

export async function invokeListScreenshots(): Promise<string[]> {
    return invoke<string[]>("list_screenshots");
}

export type UiElement = {
    class: string;
    class_full: string;
    text: string;
    content_desc: string;
    resource_id: string;
    clickable: boolean;
    enabled: boolean;
    scrollable: boolean;
    checkable: boolean;
    checked: boolean;
    bounds: string;
    center_x: number;
    center_y: number;
    depth: number;
};

export type ScreenSize = {
    width: number;
    height: number;
};

export async function invokeGetUiHierarchy(): Promise<UiElement[]> {
    return invoke<UiElement[]>("get_ui_hierarchy");
}

export async function invokeGetDeviceScreenSize(): Promise<ScreenSize> {
    return invoke<ScreenSize>("get_device_screen_size");
}

export type UiSnapshot = {
    screen_hash: string;
    screen_size: ScreenSize;
    ui_elements: UiElement[];
};

export async function invokeGetUiSnapshot(): Promise<UiSnapshot> {
    return invoke<UiSnapshot>("get_ui_snapshot");
}

// ── Single-agent AI test ──────────────────────────────────────────────────

/** One requirement of the app's SRS, as the agent checks it on the phone. */
export type Requirement = {
    id: string;
    title: string;
    text: string;
    type: string;
    how_to_test: string;
    pass_criteria: string;
    needs: string;
    /** False: cannot be checked through the app's screens (backend, performance, security...). */
    testable: boolean;
};

export type RequirementStatus = "pass" | "fail" | "missing" | "blocked" | "not_testable" | "not_tested";

export type RequirementResult = {
    id: string;
    title: string;
    status: RequirementStatus;
    summary: string;
    /** Screenshot numbers in the run folder (NN.png). */
    screenshots: number[];
};

export type RequirementsExtract = {
    requirements: Requirement[];
    document_chars: number;
    /** The document was too long: only its start was read. */
    truncated: boolean;
    model: string;
};

export type KeyProvider = "gemini" | "groq" | "openai";

export type KeyTestResult = {
    ok: boolean;
    provider: KeyProvider;
    /** The model the agent would use with this key. */
    model: string;
    /** "" when ok; else auth, quota, no_credit, rate_limit, model_not_found, network, ... */
    code: string;
    title: string;
    advice: string;
    latency_ms: number;
};

/** One tiny model call with a key typed in Settings. The key is not stored. */
export async function invokeTestApiKey(provider: KeyProvider, apiKey: string, baseUrl?: string): Promise<KeyTestResult> {
    return invoke<KeyTestResult>("test_api_key", { provider, apiKey, baseUrl: baseUrl || null });
}

/** Reads an SRS (PDF, Word, Markdown or text) and returns its requirements. */
export async function invokeExtractRequirements(path: string, appName?: string): Promise<RequirementsExtract> {
    return invoke<RequirementsExtract>("extract_requirements", { path, appName });
}

export type AgentRunOptions = {
    appName?: string;
    goal?: string;
    persona?: string;
    notes?: string;
    email?: string;
    password?: string;
    maxActions?: number;
    stepDelayMs?: number;
    /** SRS mode: check these requirements. Omit for free exploration. */
    requirements?: Requirement[];
    /** Record the phone's screen into the run folder (default on). */
    recordVideo?: boolean;
    /** Persona phone settings, applied before the run and restored after it. */
    deviceSetup?: DeviceSetup;
    /** The persona's short name, saved with the run for comparing runs. */
    personaLabel?: string;
    /** Bug check mode: the bug to reproduce, or whose fix to check. */
    bugReport?: BugReport;
    bugMode?: BugMode;
};

/** Phone settings for a persona. Unset fields leave the phone as it is. */
export type DeviceSetup = {
    /** 1.0 = 100%. */
    fontScale?: number;
    darkMode?: boolean;
    /** Language tag for the app under test, e.g. "es-ES" or "ar-EG" (Android 13+). */
    locale?: string;
    highContrast?: boolean;
    reduceMotion?: boolean;
};

export type AgentTurnEvent = {
    run_id: string;
    step: number;
    max_actions: number;
    actions_taken: number;
    status: "observing" | "action" | "reconnecting" | "done" | "error";
    action?: string | null;
    thought?: string | null;
    screen_id?: string | null;
    new_screen: boolean;
    findings_count: number;
    screenshot?: string | null;
    requirements_done: number;
    requirements_total: number;
};

export type AgentRunResult = {
    run_id: string;
    run_dir: string;
    model: string;
    end_reason: "finished" | "budget" | "stopped" | "session_lost" | "error" | string;
    steps: number;
    actions_taken: number;
    findings_count: number;
    screens_reached: number;
    goal_reached?: "yes" | "partly" | "no" | null;
    score?: number | null;
    summary?: string | null;
    report_path?: string | null;
    error?: string | null;
    /** SRS mode: one result per requirement, in SRS order. */
    requirements?: RequirementResult[] | null;
    /** Screen recording: run-01.mp4, run-02.mp4... (one file per ~3 minutes). */
    videos?: string[];
    /** Bug check mode: what was asked, and the verdict. */
    bug_mode?: BugMode | null;
    bug_verdict?: BugVerdict | null;
    /** Why the run ended, for people, e.g. "Gemini has used up its quota". */
    end_title: string;
    /** What to do about it, when there is something to do. */
    end_advice?: string | null;
};

export async function invokeRunAiAgent(options: AgentRunOptions): Promise<AgentRunResult> {
    return invoke<AgentRunResult>("run_ai_agent_cmd", { options });
}

export function invokeStopAiAgent(): void {
    invoke("stop_ai_agent_cmd").catch(() => {});
}

export async function listenAgentTurn(handler: (event: AgentTurnEvent) => void): Promise<UnlistenFn> {
    return listen<AgentTurnEvent>("tezzy:agent_turn", (e) => handler(e.payload));
}

export type ScreenshotTakenEvent = {
    path: string;
    ts: number;
};

export async function listenScreenshotTaken(handler: (event: ScreenshotTakenEvent) => void) {
    return listen<ScreenshotTakenEvent>("tezzy:screenshot_taken", (e) => handler(e.payload));
}

// ── Bug check (7.1): reproduce a bug, or check that it is fixed ──────────

/** A bug to check: pasted text, or read from a GitHub issue or Trello card. */
export type BugReport = {
    title: string;
    text: string;
    /** "text" (pasted), "github" or "trello" */
    source: string;
    url: string;
};

/** reproduce: does this bug happen? verify_fix: it was fixed; is it really gone? */
export type BugMode = "reproduce" | "verify_fix";

export type BugVerdict = {
    result: "reproduced" | "not_reproduced" | "unclear";
    summary: string;
    steps_followed: string;
    screenshots: number[];
};

/** Reads a bug from a GitHub issue (owner/repo#123 or its URL) or a Trello card URL. */
export async function invokeFetchBugReport(link: string): Promise<BugReport> {
    return invoke<BugReport>("fetch_bug_report", { link });
}

// ── Past runs, and issues grouped across runs (4.4) ──────────────────────

export type RunSummary = {
    run_id: string;
    dir: string;
    app_name: string;
    persona_label: string;
    goal: string;
    score?: number | null;
    findings: number;
    actions: number;
    model: string;
    /** When the run finished, ms since 1970. */
    modified_ms: number;
    has_report: boolean;
};

export type GroupMember = {
    run_id: string;
    finding_id: number;
    title: string;
    severity: string;
    screen: string;
    screenshots: number[];
};

export type FindingGroup = {
    title: string;
    severity: "blocker" | "major" | "minor" | "cosmetic" | string;
    category: string;
    /** The runs that reported it, in order. */
    runs: string[];
    members: GroupMember[];
};

export type GroupedRuns = {
    groups: FindingGroup[];
    /** "model", "title" (identical titles only, no model) or "none" (nothing to group). */
    grouped_by: string;
    model: string;
    note: string;
    summary_path?: string | null;
    runs: RunSummary[];
};

export async function invokeListAgentRuns(): Promise<RunSummary[]> {
    return invoke<RunSummary[]>("list_agent_runs");
}

export async function invokeGroupAgentRuns(runIds: string[], name?: string): Promise<GroupedRuns> {
    return invoke<GroupedRuns>("group_agent_runs", { runIds, name });
}

// ── Screen recording (free: Android's own screenrecord) ──────────────────

export type RecordingStatus = {
    active: boolean;
    /** False when the phone stopped recording by itself; Stop still saves what was recorded. */
    alive: boolean;
    /** Seconds since the recording started. */
    seconds: number;
    folder?: string | null;
    /** Set when an AI agent run started this recording. */
    owner_run?: string | null;
};

export type RecordingSaved = {
    folder: string;
    files: string[];
    error?: string | null;
};

export async function invokeRecordingStart(name?: string): Promise<RecordingStatus> {
    return invoke<RecordingStatus>("recording_start", { name });
}

export async function invokeRecordingStop(): Promise<RecordingSaved> {
    return invoke<RecordingSaved>("recording_stop");
}

export async function invokeRecordingStatus(): Promise<RecordingStatus> {
    return invoke<RecordingStatus>("recording_status");
}

export async function listenRecordingState(handler: (s: RecordingStatus) => void): Promise<UnlistenFn> {
    return listen<RecordingStatus>("tezzy:recording_state", (e) => handler(e.payload));
}

export type { UnlistenFn };
