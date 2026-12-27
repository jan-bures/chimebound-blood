/* Chimebound for Windows: one window around the Blood/WebAssembly game.
 *
 * The game is a single offline HTML file shown by WebView2, the Edge component that ships
 * with Windows. Saves live in %LOCALAPPDATA%\Chimebound, which MSIX keeps private to the app.
 *
 *   Chimebound.exe
 *   WebView2Loader.dll
 *   game\index.html  game\native-shell.js
 */
#define COBJMACROS
#include <windows.h>
#include <windowsx.h>
#include <shellapi.h>
#include <shlobj.h>
#include <dwmapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>
#include "WebView2.h"

#define TITLE L"Chimebound"
#define CLASS_NAME L"ChimeboundWindow"
/* .example is reserved, so this name never reaches DNS. Saves belong to this origin: do not change it. */
#define HOST L"chimebound.example"
#define ORIGIN L"https://" HOST L"/"
#define BACKGROUND RGB(0x03, 0x1B, 0x29)
#define MIN_WIDTH 340
#define MIN_HEIGHT 560
#define RUNTIME_PAGE L"https://go.microsoft.com/fwlink/p/?LinkId=2124703"

static HWND window;
static ICoreWebView2Controller *controller;
static ICoreWebView2 *web;
static wchar_t appDir[MAX_PATH], dataDir[MAX_PATH], windowFile[MAX_PATH + 16];
static BOOL fullScreen;
static WINDOWPLACEMENT windowed = { sizeof windowed };

/* Appends to %LOCALAPPDATA%\Chimebound\chimebound.log, which starts fresh with each launch. */
static void report(const wchar_t *what, HRESULT hr) {
    static BOOL started;
    wchar_t line[512], path[MAX_PATH + 32];
    char bytes[1024];
    SYSTEMTIME now;
    GetLocalTime(&now);
    swprintf(line, 512, L"%02d:%02d:%02d.%03d %ls (0x%08lx)\r\n", now.wHour, now.wMinute, now.wSecond, now.wMilliseconds,
        what, (unsigned long)hr);
    OutputDebugStringW(line);
    if (!*dataDir) return;
    swprintf(path, MAX_PATH + 32, L"%ls\\chimebound.log", dataDir);
    HANDLE file = CreateFileW(path, FILE_APPEND_DATA, FILE_SHARE_READ, NULL, started ? OPEN_ALWAYS : CREATE_ALWAYS, 0, NULL);
    if (file == INVALID_HANDLE_VALUE) return;
    started = TRUE;
    DWORD written;
    int length = WideCharToMultiByte(CP_UTF8, 0, line, -1, bytes, sizeof bytes, NULL, NULL);
    if (length > 1) WriteFile(file, bytes, length - 1, &written, NULL);
    CloseHandle(file);
}

static void fail(const wchar_t *text, HRESULT hr) {
    report(text, hr);
    if (!GetEnvironmentVariableW(L"CHIMEBOUND_NO_DIALOGS", NULL, 0))
        MessageBoxW(window, text, TITLE, MB_OK | MB_ICONERROR);
    PostQuitMessage(1);
}

/* ---- COM callbacks. Every handler interface has the same shape, and each object is static. */

static HRESULT STDMETHODCALLTYPE anyQuery(void *self, REFIID id, void **out) {
    (void)id;
    *out = self;
    return S_OK;
}
static ULONG STDMETHODCALLTYPE anyRef(void *self) { (void)self; return 1; }

#define HANDLER(name, type, first, second) \
    static HRESULT STDMETHODCALLTYPE name##Invoke(type *self, first, second); \
    static type##Vtbl name##Table = { (void *)anyQuery, (void *)anyRef, (void *)anyRef, name##Invoke }; \
    static type name = { &name##Table }; \
    static HRESULT STDMETHODCALLTYPE name##Invoke(type *self, first, second)

/* ---- Files */

/* Reads a whole UTF-8 file. The caller frees it. NULL when the file is missing. */
static wchar_t *readText(const wchar_t *path) {
    HANDLE file = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
    if (file == INVALID_HANDLE_VALUE) return NULL;
    LARGE_INTEGER size;
    wchar_t *text = NULL;
    if (GetFileSizeEx(file, &size) && size.QuadPart < 16 * 1024 * 1024) {
        char *bytes = malloc((size_t)size.QuadPart + 1);
        DWORD got = 0;
        if (bytes && ReadFile(file, bytes, (DWORD)size.QuadPart, &got, NULL)) {
            int n = got ? MultiByteToWideChar(CP_UTF8, 0, bytes, (int)got, NULL, 0) : 0;
            text = calloc((size_t)n + 1, sizeof *text);
            if (text && n) MultiByteToWideChar(CP_UTF8, 0, bytes, (int)got, text, n);
        }
        free(bytes);
    }
    CloseHandle(file);
    return text;
}

/* The page script that runs before the game: the earlier Java version's save as a JavaScript
 * string, followed by the shared shells/native-shell.js. */
static wchar_t *startupScript(void) {
    wchar_t path[MAX_PATH + 32];
    swprintf(path, MAX_PATH + 32, L"%ls\\game\\native-shell.js", appDir);
    wchar_t *shell = readText(path);
    if (!shell) return NULL;
    swprintf(path, MAX_PATH + 32, L"%ls\\lake.prefs", dataDir);
    wchar_t *saved = readText(path);
    size_t length = saved ? wcslen(saved) : 0;
    wchar_t *script = malloc((length * 6 + wcslen(shell) + 128) * sizeof *script), *out = script;
    if (script) {
        out += swprintf(out, 128, L"window.ChimeboundNative={legacyProperties:()=>\"");
        for (size_t i = 0; i < length; i++) {
            wchar_t c = saved[i];
            if (c < 32 || c > 126 || c == '"' || c == '\\') out += swprintf(out, 7, L"\\u%04x", (unsigned)c);
            else *out++ = c;
        }
        wcscpy(out, L"\"};\n");
        wcscat(out, shell);
    }
    free(saved);
    free(shell);
    return script;
}

/* ---- Window */

static void fitPage(void) {
    if (!controller) return;
    RECT area;
    GetClientRect(window, &area);
    ICoreWebView2Controller_put_Bounds(controller, area);
}

static void toggleFullScreen(void) {
    DWORD style = GetWindowLongW(window, GWL_STYLE);
    if (!fullScreen) {
        MONITORINFO monitor = { sizeof monitor };
        if (!GetWindowPlacement(window, &windowed) ||
            !GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &monitor)) return;
        fullScreen = TRUE;
        SetWindowLongW(window, GWL_STYLE, style & ~WS_OVERLAPPEDWINDOW);
        SetWindowPos(window, HWND_TOP, monitor.rcMonitor.left, monitor.rcMonitor.top,
            monitor.rcMonitor.right - monitor.rcMonitor.left, monitor.rcMonitor.bottom - monitor.rcMonitor.top,
            SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
    } else {
        fullScreen = FALSE;
        SetWindowLongW(window, GWL_STYLE, style | WS_OVERLAPPEDWINDOW);
        SetWindowPlacement(window, &windowed);
        SetWindowPos(window, NULL, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
    }
}

static void savePlacement(void) {
    WINDOWPLACEMENT place = { sizeof place };
    if (fullScreen) place = windowed;
    else if (!GetWindowPlacement(window, &place)) return;
    if (place.showCmd == SW_SHOWMINIMIZED)
        place.showCmd = place.flags & WPF_RESTORETOMAXIMIZED ? SW_SHOWMAXIMIZED : SW_SHOWNORMAL;
    WritePrivateProfileStructW(L"window", L"placement", &place, sizeof place, windowFile);
}

static void showWindow(int show) {
    WINDOWPLACEMENT place;
    if (GetPrivateProfileStructW(L"window", L"placement", &place, sizeof place, windowFile) &&
        place.length == sizeof place && MonitorFromRect(&place.rcNormalPosition, MONITOR_DEFAULTTONULL)) {
        if (show == SW_SHOWMINNOACTIVE || show == SW_SHOWMINIMIZED || show == SW_MINIMIZE) place.showCmd = show;
        SetWindowPlacement(window, &place);
        return;
    }
    /* First launch: a tall window, like a phone. */
    MONITORINFO monitor = { sizeof monitor };
    GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTOPRIMARY), &monitor);
    RECT area = monitor.rcWork;
    int height = MulDiv(area.bottom - area.top, 9, 10), width = MulDiv(height, 6, 10);
    if (width > area.right - area.left) width = area.right - area.left;
    SetWindowPos(window, NULL, area.left + (area.right - area.left - width) / 2,
        area.top + (area.bottom - area.top - height) / 2, width, height, SWP_NOZORDER);
    ShowWindow(window, show);
}

/* ---- Page events */

HANDLER(onScript, ICoreWebView2ExecuteScriptCompletedHandler, HRESULT hr, LPCWSTR result) {
    (void)self;
    /* Escape in full screen: close a panel or zoom out first, then leave full screen. */
    if (web && SUCCEEDED(hr) && result && !wcscmp(result, L"false") && fullScreen) toggleFullScreen();
    return S_OK;
}

HANDLER(onKey, ICoreWebView2AcceleratorKeyPressedEventHandler,
        ICoreWebView2Controller *sender, ICoreWebView2AcceleratorKeyPressedEventArgs *args) {
    (void)self; (void)sender;
    COREWEBVIEW2_KEY_EVENT_KIND kind;
    COREWEBVIEW2_PHYSICAL_KEY_STATUS status;
    UINT key;
    ICoreWebView2AcceleratorKeyPressedEventArgs_get_KeyEventKind(args, &kind);
    ICoreWebView2AcceleratorKeyPressedEventArgs_get_VirtualKey(args, &key);
    ICoreWebView2AcceleratorKeyPressedEventArgs_get_PhysicalKeyStatus(args, &status);
    BOOL down = kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN || kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN;
    if (!down || status.WasKeyDown) return S_OK;
    if (key == VK_F11 || (key == VK_RETURN && status.IsMenuKeyDown)) {
        ICoreWebView2AcceleratorKeyPressedEventArgs_put_Handled(args, TRUE);
        toggleFullScreen();
    } else if (key == VK_ESCAPE && fullScreen) {
        ICoreWebView2AcceleratorKeyPressedEventArgs_put_Handled(args, TRUE);
        ICoreWebView2_ExecuteScript(web, L"window.__chimeboundBack?window.__chimeboundBack():false", &onScript);
    }
    return S_OK;
}

static void openInBrowser(LPCWSTR address) {
    if (address && !wcsncmp(address, L"https://", 8)) ShellExecuteW(window, L"open", address, NULL, NULL, SW_SHOWNORMAL);
}

HANDLER(onNewWindow, ICoreWebView2NewWindowRequestedEventHandler,
        ICoreWebView2 *sender, ICoreWebView2NewWindowRequestedEventArgs *args) {
    (void)self; (void)sender;
    LPWSTR address = NULL;
    ICoreWebView2NewWindowRequestedEventArgs_put_Handled(args, TRUE);
    if (SUCCEEDED(ICoreWebView2NewWindowRequestedEventArgs_get_Uri(args, &address))) openInBrowser(address);
    CoTaskMemFree(address);
    return S_OK;
}

HANDLER(onNavigate, ICoreWebView2NavigationStartingEventHandler,
        ICoreWebView2 *sender, ICoreWebView2NavigationStartingEventArgs *args) {
    (void)self; (void)sender;
    LPWSTR address = NULL;
    if (SUCCEEDED(ICoreWebView2NavigationStartingEventArgs_get_Uri(args, &address)) &&
        wcsncmp(address, ORIGIN, wcslen(ORIGIN))) {
        ICoreWebView2NavigationStartingEventArgs_put_Cancel(args, TRUE);
        openInBrowser(address);
    }
    CoTaskMemFree(address);
    return S_OK;
}

HANDLER(onProcessFailed, ICoreWebView2ProcessFailedEventHandler,
        ICoreWebView2 *sender, ICoreWebView2ProcessFailedEventArgs *args) {
    (void)self;
    COREWEBVIEW2_PROCESS_FAILED_KIND kind;
    ICoreWebView2ProcessFailedEventArgs_get_ProcessFailedKind(args, &kind);
    report(L"A WebView2 process stopped", kind);
    /* Every move is already saved, so a reload picks up where the player was. */
    if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) ICoreWebView2_Reload(sender);
    else if (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED)
        fail(L"Chimebound stopped unexpectedly. Your progress is saved. Please open it again.", E_FAIL);
    return S_OK;
}

/* ---- Startup */

HANDLER(onInjected, ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler, HRESULT hr, LPCWSTR id) {
    (void)self; (void)id;
    if (!web) return S_OK;
    if (FAILED(hr)) fail(L"Chimebound could not start.", hr);
    else ICoreWebView2_Navigate(web, ORIGIN L"index.html");
    return S_OK;
}

HANDLER(onController, ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,
        HRESULT hr, ICoreWebView2Controller *created) {
    (void)self;
    if (!IsWindow(window)) return S_OK; /* Closed while starting. */
    if (FAILED(hr) || !created) { fail(L"Chimebound could not start its game view.", hr); return S_OK; }
    report(L"Game view created", S_OK);
    controller = created;
    ICoreWebView2Controller_AddRef(controller);
    ICoreWebView2Controller_get_CoreWebView2(controller, &web);

    ICoreWebView2Controller2 *controller2;
    if (SUCCEEDED(ICoreWebView2Controller_QueryInterface(controller, &IID_ICoreWebView2Controller2, (void **)&controller2))) {
        COREWEBVIEW2_COLOR color = { 255, GetRValue(BACKGROUND), GetGValue(BACKGROUND), GetBValue(BACKGROUND) };
        ICoreWebView2Controller2_put_DefaultBackgroundColor(controller2, color);
        ICoreWebView2Controller2_Release(controller2);
    }

    ICoreWebView2Settings *settings;
    if (SUCCEEDED(ICoreWebView2_get_Settings(web, &settings))) {
        BOOL debug = GetEnvironmentVariableW(L"CHIMEBOUND_DEVTOOLS", NULL, 0) != 0;
        ICoreWebView2Settings_put_AreDevToolsEnabled(settings, debug);
        ICoreWebView2Settings_put_AreDefaultContextMenusEnabled(settings, debug);
        ICoreWebView2Settings_put_IsStatusBarEnabled(settings, FALSE);
        ICoreWebView2Settings_put_IsZoomControlEnabled(settings, FALSE);
        ICoreWebView2Settings6 *settings6;
        if (SUCCEEDED(ICoreWebView2Settings_QueryInterface(settings, &IID_ICoreWebView2Settings6, (void **)&settings6))) {
            /* The game has its own shortcuts, pinch zoom and swipes. */
            ICoreWebView2Settings6_put_AreBrowserAcceleratorKeysEnabled(settings6, debug);
            ICoreWebView2Settings6_put_IsPinchZoomEnabled(settings6, FALSE);
            ICoreWebView2Settings6_put_IsSwipeNavigationEnabled(settings6, FALSE);
            ICoreWebView2Settings6_Release(settings6);
        }
        ICoreWebView2Settings_Release(settings);
    }

    EventRegistrationToken token;
    ICoreWebView2Controller_add_AcceleratorKeyPressed(controller, &onKey, &token);
    ICoreWebView2_add_NewWindowRequested(web, &onNewWindow, &token);
    ICoreWebView2_add_NavigationStarting(web, &onNavigate, &token);
    ICoreWebView2_add_ProcessFailed(web, &onProcessFailed, &token);

    wchar_t folder[MAX_PATH + 16];
    swprintf(folder, MAX_PATH + 16, L"%ls\\game", appDir);
    ICoreWebView2_3 *web3;
    hr = ICoreWebView2_QueryInterface(web, &IID_ICoreWebView2_3, (void **)&web3);
    if (SUCCEEDED(hr)) {
        hr = ICoreWebView2_3_SetVirtualHostNameToFolderMapping(web3, HOST, folder, COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS);
        ICoreWebView2_3_Release(web3);
    }
    wchar_t *script = SUCCEEDED(hr) ? startupScript() : NULL;
    if (!script) { fail(L"Chimebound could not find its game files.", hr); return S_OK; }
    ICoreWebView2_AddScriptToExecuteOnDocumentCreated(web, script, &onInjected);
    free(script);
    fitPage();
    if (IsIconic(window)) ICoreWebView2Controller_put_IsVisible(controller, FALSE);
    if (GetForegroundWindow() == window)
        ICoreWebView2Controller_MoveFocus(controller, COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    return S_OK;
}

HANDLER(onEnvironment, ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,
        HRESULT hr, ICoreWebView2Environment *environment) {
    (void)self;
    if (!IsWindow(window)) return S_OK; /* Closed while starting. */
    if (SUCCEEDED(hr) && environment)
        hr = ICoreWebView2Environment_CreateCoreWebView2Controller(environment, window, &onController);
    if (FAILED(hr)) fail(L"Chimebound could not start its game view.", hr);
    return S_OK;
}

typedef HRESULT (STDAPICALLTYPE *CreateEnvironment)(PCWSTR, PCWSTR, ICoreWebView2EnvironmentOptions *,
    ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *);

static BOOL startWebView(void) {
    wchar_t path[MAX_PATH + 32];
    swprintf(path, MAX_PATH + 32, L"%ls\\WebView2Loader.dll", appDir);
    HMODULE loader = LoadLibraryW(path);
    CreateEnvironment create = loader ? (CreateEnvironment)(void *)GetProcAddress(loader, "CreateCoreWebView2EnvironmentWithOptions") : NULL;
    if (!create) { fail(L"Chimebound is missing WebView2Loader.dll. Please install it again.", HRESULT_FROM_WIN32(GetLastError())); return FALSE; }
    swprintf(path, MAX_PATH + 32, L"%ls\\WebView2", dataDir);
    HRESULT hr = create(NULL, path, NULL, &onEnvironment);
    if (SUCCEEDED(hr)) return TRUE;
    report(L"WebView2 is not available", hr);
    /* Windows 11 and current Windows 10 include the runtime. A few older installs do not. */
    if (hr == HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND) && !GetEnvironmentVariableW(L"CHIMEBOUND_NO_DIALOGS", NULL, 0)) {
        if (MessageBoxW(window, L"Chimebound needs the Microsoft Edge WebView2 Runtime, a free part of Windows "
                L"that is missing on this PC.\n\nOpen Microsoft's download page?", TITLE, MB_YESNO | MB_ICONINFORMATION) == IDYES)
            openInBrowser(RUNTIME_PAGE);
        PostQuitMessage(1);
    } else fail(L"Chimebound could not start its game view.", hr);
    return FALSE;
}

static LRESULT CALLBACK windowProc(HWND hwnd, UINT message, WPARAM wide, LPARAM low) {
    switch (message) {
    case WM_SIZE:
        /* A hidden page pauses its music, like the app going to the background. */
        if (controller) ICoreWebView2Controller_put_IsVisible(controller, wide != SIZE_MINIMIZED);
        if (wide != SIZE_MINIMIZED) fitPage();
        return 0;
    case WM_MOVE:
        if (controller) ICoreWebView2Controller_NotifyParentWindowPositionChanged(controller);
        return 0;
    case WM_SETFOCUS:
        if (controller) ICoreWebView2Controller_MoveFocus(controller, COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        return 0;
    case WM_GETMINMAXINFO: {
        UINT dpi = GetDpiForWindow(hwnd);
        MINMAXINFO *limits = (MINMAXINFO *)low;
        limits->ptMinTrackSize.x = MulDiv(MIN_WIDTH, dpi, 96);
        limits->ptMinTrackSize.y = MulDiv(MIN_HEIGHT, dpi, 96);
        return 0;
    }
    case WM_DPICHANGED: {
        const RECT *area = (const RECT *)low;
        SetWindowPos(hwnd, NULL, area->left, area->top, area->right - area->left, area->bottom - area->top,
            SWP_NOZORDER | SWP_NOACTIVATE);
        return 0;
    }
    case WM_CLOSE:
        report(L"Closed", S_OK);
        savePlacement();
        DestroyWindow(hwnd);
        return 0;
    case WM_ENDSESSION:
        if (wide) savePlacement();
        return 0;
    case WM_DESTROY:
        if (web) { ICoreWebView2_Release(web); web = NULL; }
        if (controller) {
            ICoreWebView2Controller_Close(controller);
            ICoreWebView2Controller_Release(controller);
            controller = NULL;
        }
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(hwnd, message, wide, low);
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE previous, PWSTR arguments, int show) {
    (void)previous; (void)arguments;
    /* Two windows would overwrite each other's progress. */
    CreateMutexW(NULL, FALSE, L"Local\\ChimeboundSingleInstance");
    if (GetLastError() == ERROR_ALREADY_EXISTS) {
        HWND open = FindWindowW(CLASS_NAME, NULL);
        if (open) {
            if (IsIconic(open)) ShowWindow(open, SW_RESTORE);
            SetForegroundWindow(open);
        }
        return 0;
    }
    GetModuleFileNameW(NULL, appDir, MAX_PATH);
    wchar_t *slash = wcsrchr(appDir, L'\\');
    if (slash) *slash = 0;
    /* The same folder the Java version used, so its save is found here. */
    if (FAILED(SHGetFolderPathW(NULL, CSIDL_LOCAL_APPDATA | CSIDL_FLAG_CREATE, NULL, 0, dataDir)) ||
        wcslen(dataDir) + 32 > MAX_PATH) { fail(L"Chimebound could not find a folder for your progress.", E_FAIL); return 1; }
    wcscat(dataDir, L"\\Chimebound");
    CreateDirectoryW(dataDir, NULL);
    swprintf(windowFile, MAX_PATH + 16, L"%ls\\window.ini", dataDir);

    report(L"Started", S_OK);
    HRESULT hr = CoInitializeEx(NULL, COINIT_APARTMENTTHREADED);
    if (FAILED(hr)) { fail(L"Chimebound could not start.", hr); return 1; }
    WNDCLASSEXW class = { sizeof class };
    class.lpfnWndProc = windowProc;
    class.hInstance = instance;
    class.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(1));
    class.hCursor = LoadCursorW(NULL, (LPCWSTR)IDC_ARROW);
    class.hbrBackground = CreateSolidBrush(BACKGROUND);
    class.lpszClassName = CLASS_NAME;
    RegisterClassExW(&class);
    window = CreateWindowExW(0, CLASS_NAME, TITLE, WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN, CW_USEDEFAULT, CW_USEDEFAULT,
        CW_USEDEFAULT, CW_USEDEFAULT, NULL, NULL, instance, NULL);
    if (!window) return 1;
    BOOL dark = TRUE;
    DwmSetWindowAttribute(window, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, &dark, sizeof dark);
    showWindow(show);
    startWebView();

    MSG message;
    while (GetMessageW(&message, NULL, 0, 0) > 0) {
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    CoUninitialize();
    return (int)message.wParam;
}
