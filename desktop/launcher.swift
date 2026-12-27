// The Mac app around the server: starts it, opens the browser, sets a new password and quits.
// The pages themselves stay in the user's own browser, so uploads and downloads work as usual.
import Cocoa
import LocalAuthentication

final class Launcher: NSObject, NSApplicationDelegate {
  private let resources = Bundle.main.resourceURL!
  private var server: Process?
  /** Held open while the app runs. The server stops by itself when it closes, also after a crash here. */
  private var lifeline: Pipe?
  private var address: URL?

  func applicationDidFinishLaunching(_ note: Notification) {
    NSApp.mainMenu = menu()
    start()
  }
  func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool {
    openPages()
    return false
  }
  func applicationWillTerminate(_ note: Notification) { stop() }

  private func node(_ script: String, _ arguments: [String] = []) -> Process {
    let p = Process()
    p.executableURL = resources.appendingPathComponent("node")
    p.arguments = ["server/\(script)"] + arguments
    p.currentDirectoryURL = resources.appendingPathComponent("app")
    var env = ProcessInfo.processInfo.environment
    // An app started from the Finder does not get the folders Homebrew uses, and Tesseract lives there.
    env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
    env["MONEY_LIFELINE"] = "1"
    p.environment = env
    return p
  }

  private func start() {
    let p = node("main.ts"), input = Pipe(), output = Pipe(), errors = Pipe()
    p.standardInput = input
    p.standardOutput = output
    p.standardError = errors
    var said = "", failed = ""
    output.fileHandleForReading.readabilityHandler = { [weak self] h in
      let text = String(decoding: h.availableData, as: UTF8.self)
      if text.isEmpty { h.readabilityHandler = nil }
      DispatchQueue.main.async {
        guard let self, self.server === p, self.address == nil else { return }
        said += text
        guard let found = said.range(of: #"http://127\.0\.0\.1:\d+(?=\n)"#, options: .regularExpression) else { return }
        self.address = URL(string: String(said[found]))
        self.openPages()
      }
    }
    errors.fileHandleForReading.readabilityHandler = { h in
      let text = String(decoding: h.availableData, as: UTF8.self)
      if text.isEmpty { h.readabilityHandler = nil }
      DispatchQueue.main.async { failed = String((failed + text).suffix(600)) }
    }
    p.terminationHandler = { [weak self] _ in
      // A moment for the last words of the server to arrive.
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
        guard let self, self.server === p else { return }
        self.server = nil
        self.tell("Money has stopped", failed.isEmpty ? "Open it again to go on. Your data is safe." : failed)
        NSApp.terminate(nil)
      }
    }
    server = p
    lifeline = input
    address = nil
    do { try p.run() } catch {
      server = nil
      tell("Money could not start", error.localizedDescription)
      NSApp.terminate(nil)
    }
  }

  private func stop() {
    guard let p = server else { return }
    server = nil // from here on its end is expected
    if p.isRunning { p.terminate() }
    p.waitUntilExit()
    lifeline = nil
  }

  @objc private func openPages() {
    guard let address, ProcessInfo.processInfo.environment["MONEY_NO_BROWSER"] == nil else { return }
    NSWorkspace.shared.open(address)
  }

  /** Asks for Touch ID or the Mac's own password first: whoever finds the Mac unlocked must not get in this way. */
  @objc private func newPassword() {
    let owner = LAContext()
    // Without a login password on the Mac there is nothing to ask for.
    guard owner.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { return askPassword() }
    owner.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "choose a new password") { [weak self] yes, _ in
      if yes { DispatchQueue.main.async { self?.askPassword() } }
    }
  }

  private func askPassword() {
    let first = NSSecureTextField(), again = NSSecureTextField()
    first.placeholderString = "New password, at least 10 characters"
    again.placeholderString = "Type it again"
    let fields = NSStackView(views: [first, again])
    fields.orientation = .vertical
    fields.frame = NSRect(x: 0, y: 0, width: 280, height: 56)
    for f in [first, again] { f.widthAnchor.constraint(equalToConstant: 280).isActive = true }
    let ask = NSAlert()
    ask.messageText = "Choose a new password"
    ask.informativeText = "Your data stays as it is, and every browser is signed out. This does not open an encrypted backup whose password is lost."
    ask.accessoryView = fields
    ask.addButton(withTitle: "Save password")
    ask.addButton(withTitle: "Cancel")
    ask.window.initialFirstResponder = first
    NSApp.activate(ignoringOtherApps: true)
    guard ask.runModal() == .alertFirstButtonReturn else { return }
    guard first.stringValue == again.stringValue else { return tell("Nothing was changed", "The two passwords are not the same.") }

    let p = node("password-cli.ts", ["--stdin"]), input = Pipe(), errors = Pipe()
    p.standardInput = input
    p.standardOutput = FileHandle.nullDevice
    p.standardError = errors
    do {
      try p.run()
      try input.fileHandleForWriting.write(contentsOf: Data(first.stringValue.utf8))
      try input.fileHandleForWriting.close()
    } catch { return tell("Nothing was changed", error.localizedDescription) }
    let problem = String(decoding: errors.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
    p.waitUntilExit()
    guard p.terminationStatus == 0 else { return tell("Nothing was changed", problem) }
    stop() // signs out every browser, and shows the sign-in page again
    start()
  }

  private func tell(_ title: String, _ text: String) {
    let a = NSAlert()
    a.messageText = title
    a.informativeText = text
    NSApp.activate(ignoringOtherApps: true)
    a.runModal()
  }

  private func menu() -> NSMenu {
    let bar = NSMenu()
    func add(_ title: String, _ items: [NSMenuItem]) {
      let top = NSMenuItem(), list = NSMenu(title: title)
      items.forEach(list.addItem)
      top.submenu = list
      bar.addItem(top)
    }
    let mine = [
      NSMenuItem(title: "Open Money in the browser", action: #selector(openPages), keyEquivalent: "o"),
      NSMenuItem(title: "Choose a new password…", action: #selector(newPassword), keyEquivalent: ""),
    ]
    mine.forEach { $0.target = self }
    add("Money", mine + [.separator(), NSMenuItem(title: "Quit Money", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")])
    // Without these, ⌘V does nothing in the password boxes.
    add("Edit", [
      NSMenuItem(title: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x"),
      NSMenuItem(title: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c"),
      NSMenuItem(title: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v"),
      NSMenuItem(title: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"),
    ])
    return bar
  }
}

let app = NSApplication.shared
let launcher = Launcher()
app.delegate = launcher
app.setActivationPolicy(.regular)
app.run()
