const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const repoRoot = path.join(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), "utf8").replace(/\r\n/g, "\n");
}

test("macOS releases the dashboard WKWebView after a normal close", () => {
  const source = read(
    "TokenTrackerBar/TokenTrackerBar/Services/DashboardWindowController.swift",
  );

  assert.match(source, /private func releaseDashboardResources\(/);
  assert.match(source, /removeScriptMessageHandler\(forName: "nativeBridge"\)/);
  assert.match(source, /NativeBridge\.shared\.webView = nil/);
  assert.match(source, /closingWindow\.contentView = nil/);
  assert.match(source, /self\.webView = nil/);
  assert.match(source, /self\.window = nil/);
  assert.doesNotMatch(source, /nativeOAuth/);
  assert.doesNotMatch(source, /oauthInFlight/);

  const closeHandler = source.match(
    /func windowWillClose\([\s\S]*?\n    }\n\n    private func releaseDashboardResources/, 
  )?.[0];
  assert.ok(closeHandler, "Dashboard close handler should exist");
  assert.match(closeHandler, /releaseDashboardResources\(closingWindow: closingWindow\)/);
});

test("Windows closes and disposes an idle dashboard WebView2 instead of hiding it", () => {
  const windowSource = read("TokenTrackerWin/DashboardWindow.cs");

  assert.match(windowSource, /public event Action<DashboardWindow>\? ReleasedForIdle/);
  assert.match(windowSource, /_webView\.Dispose\(\)/);
  assert.match(windowSource, /ReleasedForIdle\?\.Invoke\(this\)/);
  assert.doesNotMatch(windowSource, /oauth/i);

  const closingHandler = windowSource.match(
    /protected override void OnClosing\([\s\S]*?\r?\n    }\r?\n\r?\n    protected override void OnClosed/,
  )?.[0];
  assert.ok(closingHandler, "Dashboard closing handler should exist");
  assert.doesNotMatch(
    closingHandler,
    /if \(!_exiting && _oauthInFlight\)/,
    "normal closes should use the same hide path as OAuth",
  );
});

test("Windows publishes WebView initialization before running it", () => {
  const source = read("TokenTrackerWin/DashboardWindow.cs");
  const initStart = source.indexOf("private Task InitializeWebViewAsync()");
  const retryStart = source.indexOf("    private async Task InitializeWebViewWithRetryAsync", initStart);
  const initSource = source.slice(initStart, retryStart);

  assert.match(
    initSource,
    /var completion = new TaskCompletionSource<bool>[\s\S]*?var task = completion\.Task[\s\S]*?_initializationTask = task[\s\S]*?_ = RunWebViewInitializationAsync\(task, completion\)/,
    "the in-flight task must be published before initialization starts",
  );
  assert.match(
    source,
    /private async Task RunWebViewInitializationAsync\([\s\S]*?ReferenceEquals\(_initializationTask, identity\)[\s\S]*?_initializationTask = null;/,
    "completion cleanup must not clear a newer initialization task",
  );
  assert.doesNotMatch(
    source.slice(retryStart, source.indexOf("    private async Task InitializeWebViewCoreAsync", retryStart)),
    /finally\s*\{\s*_initializationTask = null;/,
    "the retry routine must not unconditionally clear the shared task",
  );
});
