import AppKit
import ApplicationServices
import Foundation

// Navigate only the frontmost, user-selected KakaoTalk room's public controls.
// Nothing in this helper reads message views, the clipboard, or KakaoTalk files.
enum Stop: String, Error {
    case notFront, permission, notRoom, changed, controls, panel, destination
    case settingsOpen, settingsSurface, manageControl, exportControl, exportAction
}
// Receipts identify a step without disclosing titles, filenames or text.
enum Stage: String {
    case start, roomMenu, openSettings, manageTab, exportButton
    case savePanel, panelFocus, folderField, folderCompletion, returnToPanel, saveFile
}

typealias Element = AXUIElement
let kakaoID = "com.kakao.KakaoTalkMac"
let chatMenu = ["채팅", "Chats", "トーク"]
let settings = ["채팅방 설정", "Chatroom Settings", "トークルーム設定"]
let manage = ["대화 내용 관리", "Manage Chats", "トーク履歴管理"]
let exportText = ["텍스트 파일로 저장", "Save as a text file", "テキストファイルで保存する"]
let saveNames = ["저장", "Save", "保存"]
let folderTitles = ["폴더로 이동", "폴더로 이동:", "Go to Folder", "Go to the folder:", "フォルダへ移動", "フォルダの場所を入力:"]

func value(_ el: Element, _ key: String) -> CFTypeRef? {
    var result: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, key as CFString, &result) == .success else { return nil }
    return result
}
func element(_ el: Element, _ key: String) -> Element? {
    guard let obj = value(el, key), CFGetTypeID(obj) == AXUIElementGetTypeID() else { return nil }
    return (obj as! Element)
}
func text(_ el: Element, _ key: String) -> String { value(el, key) as? String ?? "" }
func role(_ el: Element) -> String { text(el, kAXRoleAttribute) }
func children(_ el: Element) -> [Element] { value(el, kAXChildrenAttribute) as? [Element] ?? [] }
func enabled(_ el: Element) -> Bool { value(el, kAXEnabledAttribute) as? Bool != false }
func labels(_ el: Element) -> Set<String> {
    var labels = Set([text(el, kAXTitleAttribute), text(el, kAXDescriptionAttribute)])
    if let link = element(el, kAXTitleUIElementAttribute) {
        labels.insert(text(link, kAXValueAttribute))
        labels.insert(text(link, kAXTitleAttribute))
    }
    return labels
}
func rect(_ el: Element) -> CGRect? {
    guard let pos = value(el, kAXPositionAttribute), CFGetTypeID(pos) == AXValueGetTypeID(),
          let size = value(el, kAXSizeAttribute), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
    var p = CGPoint.zero, s = CGSize.zero
    guard AXValueGetValue(pos as! AXValue, .cgPoint, &p), AXValueGetValue(size as! AXValue, .cgSize, &s) else { return nil }
    return CGRect(origin: p, size: s)
}

// Menu trees and dialog controls are small. Avoid descending into file listings,
// tables, document text or browser surfaces.
func controls(_ root: Element) -> [Element] {
    let skip = ["AXTable", "AXOutline", "AXBrowser", "AXWebArea", "AXTextArea", "AXList"]
    var found = [root], index = 0
    while index < found.count && found.count < 350 {
        let item = found[index]
        index += 1
        if !skip.contains(role(item)) { found += children(item).prefix(350 - found.count) }
    }
    return found
}
func unique(_ items: [Element]) -> Element? { items.count == 1 ? items.first : nil }
func namedControl(_ nodes: [Element], _ roles: [String], _ names: [String]) -> Element? {
    let possible = nodes.filter { roles.contains(role($0)) && enabled($0) }
    let direct = possible.filter { !labels($0).isDisjoint(with: names) }
    if !direct.isEmpty { return unique(direct) }

    // Some AppKit custom buttons put a separate AXStaticText over the button.
    let captions = nodes.filter { role($0) == "AXStaticText" && names.contains(text($0, kAXValueAttribute)) }
    guard let caption = unique(captions), let bounds = rect(caption) else { return nil }
    return unique(possible.filter { rect($0)?.contains(bounds) == true })
}
func descendants(_ el: Element, of ancestor: Element) -> Bool {
    var cursor: Element? = el
    for _ in 0..<18 {
        guard let current = cursor else { return false }
        if CFEqual(current, ancestor) { return true }
        cursor = element(current, kAXParentAttribute)
    }
    return false
}
func press(_ el: Element) throws {
    guard enabled(el), AXUIElementPerformAction(el, kAXPressAction as CFString) == .success else { throw Stop.controls }
}
func manageCaption(_ nodes: [Element]) -> Element? {
    unique(nodes.filter { node in
        let kind = role(node)
        guard kind == "AXStaticText" || (kind == "AXTextField" && !enabled(node)) else { return false }
        return manage.contains(text(node, kAXValueAttribute)) || !labels(node).isDisjoint(with: manage)
    })
}

// KakaoTalk for Mac also draws its sidebar tab as a custom NSView with a
// static-text child. Only click the named caption after checking the live hit
// target. Never substitute the nearest button, a cached coordinate or a window title.
func clickManageCaption(_ caption: Element, on surface: Element, app: Element, checkFocus: () throws -> Void) throws {
    try checkFocus()
    guard descendants(caption, of: surface), let frame = rect(caption), !frame.isEmpty,
          let bounds = rect(surface) else { throw Stop.manageControl }
    let point = CGPoint(x: frame.midX, y: frame.midY)
    guard bounds.contains(point) else { throw Stop.manageControl }
    var result: Element?
    guard AXUIElementCopyElementAtPosition(app, Float(point.x), Float(point.y), &result) == .success,
          let hit = result, descendants(hit, of: surface) else { throw Stop.manageControl }
    let parent = element(caption, kAXParentAttribute)
    let onParent = parent.map { CFEqual(hit, $0) && !CFEqual(hit, surface) && role(hit) == "AXGroup" } ?? false
    guard CFEqual(hit, caption) || descendants(hit, of: caption) || onParent,
          let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left),
          let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left)
          else { throw Stop.manageControl }
    try checkFocus()
    down.post(tap: .cghidEventTap)
    up.post(tap: .cghidEventTap)
}
func waitForUI() { Thread.sleep(forTimeInterval: 0.10) }
func wait<T>(_ error: Stop, _ seconds: Double = 3.0, _ check: () throws -> T?) throws -> T {
    let until = ProcessInfo.processInfo.systemUptime + seconds
    repeat { if let result = try check() { return result }; waitForUI() } while ProcessInfo.processInfo.systemUptime < until
    throw error
}
func sameWindowID(pid: pid_t, window: Element, title: String) -> String? {
    // The AX window number is not public API. Match public on-screen bounds and
    // owner PID. Omit identity when the match is missing or ambiguous.
    guard let frame = rect(window),
          let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
    let matches: [NSNumber] = all.compactMap { item in
        guard item[kCGWindowOwnerPID as String] as? Int == Int(pid),
              item[kCGWindowLayer as String] as? Int == 0,
              let bounds = item[kCGWindowBounds as String] as? NSDictionary,
              let box = CGRect(dictionaryRepresentation: bounds),
              abs(frame.minX - box.minX) <= 1, abs(frame.minY - box.minY) <= 1,
              abs(frame.width - box.width) <= 1, abs(frame.height - box.height) <= 1 else { return nil }
        return item[kCGWindowNumber as String] as? NSNumber
    }
    return matches.count == 1 ? "\(pid)/\(matches[0])/\(title.prefix(200))" : nil
}
// A hosted AppKit save sheet receives standard navigation through the HID event
// path. Validate the exact focused AX surface immediately before each key pair.
// The destination itself is set directly on its verified AX text field.
func navigationKey(_ code: CGKeyCode, flags: CGEventFlags = [], checkFocus: () throws -> Void) throws {
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) else { throw Stop.panel }
    down.flags = flags
    up.flags = flags
    try checkFocus()
    down.post(tap: .cghidEventTap)
    up.post(tap: .cghidEventTap)
}

func capture(_ folder: URL, bundle: String = kakaoID, stage: inout Stage) throws -> [String: Any] {
    guard let running = NSWorkspace.shared.frontmostApplication, running.bundleIdentifier == bundle else { throw Stop.notFront }
    guard AXIsProcessTrusted() else { throw Stop.permission }
    let pid = running.processIdentifier
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.9)
    func front() throws {
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { throw Stop.changed }
    }
    func focusedIfAvailable() throws -> Element? {
        try front()
        return element(app, kAXFocusedWindowAttribute)
    }
    func focused() throws -> Element {
        guard let window = try focusedIfAvailable() else { throw Stop.changed }
        return window
    }
    let original = try focused()
    guard role(original) == "AXWindow", text(original, kAXSubroleAttribute) == "AXStandardWindow",
          let bar = element(app, kAXMenuBarAttribute),
          let menu = namedControl(children(bar), ["AXMenuBarItem"], chatMenu) else { throw Stop.notRoom }
    func originalFocused() throws {
        guard CFEqual(try focused(), original) else { throw Stop.changed }
    }
    stage = .roomMenu
    try originalFocused()
    try press(menu)
    let roomItem: Element
    do {
        roomItem = try wait(.notRoom, 1.5) {
            try originalFocused()
            return namedControl(children(menu).flatMap(children), ["AXMenuItem"], settings)
        }
    } catch {
        if (try? originalFocused()) != nil {
            _ = AXUIElementPerformAction(menu, kAXCancelAction as CFString)
        }
        throw error
    }
    try originalFocused()
    let name = text(original, kAXTitleAttribute)
    guard !name.isEmpty else { throw Stop.notRoom }
    let identity = sameWindowID(pid: pid, window: original, title: name)
    stage = .openSettings
    do { try press(roomItem) } catch { throw Stop.settingsOpen }

    let settingsWindow: Element = try wait(.settingsSurface, 5) {
        guard let w = try focusedIfAvailable() else { return nil }
        guard !CFEqual(w, original) else { return nil }
        let nodes = controls(w)
        guard manageCaption(nodes) != nil ||
                namedControl(nodes, ["AXButton", "AXRadioButton", "AXTab"], manage) != nil ||
                namedControl(nodes, ["AXButton"], exportText) != nil else { return nil }
        return w
    }
    func settingsFocused() throws {
        guard CFEqual(try focused(), settingsWindow) else { throw Stop.changed }
    }
    stage = .manageTab
    let settingNodes = controls(settingsWindow)
    if namedControl(settingNodes, ["AXButton"], exportText) == nil {
        try settingsFocused()
        if let tab = namedControl(settingNodes, ["AXButton", "AXRadioButton", "AXTab"], manage) {
            do { try press(tab) } catch { throw Stop.manageControl }
        } else if let caption = manageCaption(settingNodes) {
            try clickManageCaption(caption, on: settingsWindow, app: app, checkFocus: settingsFocused)
        } else { throw Stop.manageControl }
    }
    stage = .exportButton
    let toDisk: Element = try wait(.exportControl, 5) {
        try settingsFocused()
        return namedControl(controls(settingsWindow), ["AXButton"], exportText)
    }
    let previousWindows = value(app, kAXWindowsAttribute) as? [Element] ?? []
    func dialog(_ item: Element) -> Bool {
        role(item) == "AXSheet" || ["AXDialog", "AXSystemDialog"].contains(text(item, kAXSubroleAttribute))
    }
    func attachedSheets(_ item: Element) -> [Element] {
        children(item).filter { role($0) == "AXSheet" }
    }
    let previousSheets = attachedSheets(settingsWindow)
    try settingsFocused()
    do { try press(toDisk) } catch { throw Stop.exportAction }

    // AppKit presents NSSavePanel either as a sheet or a separate dialog. Only
    // trust a new surface with a named Save button and editable filename field.
    stage = .savePanel
    let panel: Element = try wait(.panel, 5) {
        guard let w = try focusedIfAvailable() else { return nil }
        let candidates: [Element]
        if CFEqual(w, settingsWindow) {
            candidates = attachedSheets(w).filter { sheet in !previousSheets.contains { CFEqual($0, sheet) } }
        } else {
            guard !CFEqual(w, original), !previousWindows.contains(where: { CFEqual($0, w) }),
                  !previousSheets.contains(where: { CFEqual($0, w) }), dialog(w) else { throw Stop.changed }
            candidates = [w]
        }
        for s in candidates {
            let nodes = controls(s)
            if namedControl(nodes, ["AXButton"], saveNames) != nil &&
                nodes.contains(where: { role($0) == "AXTextField" && enabled($0) }) { return s }
        }
        return nil
    }
    // AXFocusedWindow and AXFocusedUIElement do not change atomically as a
    // hosted sheet becomes key. Wait for both; never send input during that gap.
    func panelHasFocus(after folderSheet: Element? = nil) throws -> Bool {
        guard let w = try focusedIfAvailable() else { return false }
        if let folderSheet, CFEqual(w, folderSheet) { return false }
        if !CFEqual(w, panel) {
            guard CFEqual(w, settingsWindow) else { throw Stop.changed }
            guard attachedSheets(w).contains(where: { CFEqual($0, panel) }) else { return false }
        }
        guard let current = element(app, kAXFocusedUIElementAttribute), descendants(current, of: panel) else { return false }
        if let folderSheet, descendants(current, of: folderSheet) { return false }
        return true
    }
    stage = .panelFocus
    _ = try wait(.panel) { () -> Bool? in
        try panelHasFocus() ? true : nil
    }
    // Standard macOS Go to Folder command, on the identified NSSavePanel.
    let previousOverlays = attachedSheets(panel)
    try navigationKey(5, flags: [.maskCommand, .maskShift]) {
        guard try panelHasFocus() else { throw Stop.changed }
    }
    stage = .folderField
    let (folderSheet, field): (Element, Element) = try wait(.destination) {
        guard let w = try focusedIfAvailable() else { return nil }
        if !CFEqual(w, settingsWindow) && !CFEqual(w, panel) {
            guard dialog(w), !previousWindows.contains(where: { CFEqual($0, w) }) else { throw Stop.changed }
        }
        guard let field = element(app, kAXFocusedUIElementAttribute),
              ["AXTextField", "AXComboBox"].contains(role(field)) else { return nil }
        let attached = attachedSheets(panel).filter { sheet in !previousOverlays.contains { CFEqual($0, sheet) } }
        let candidates = CFEqual(w, panel) || CFEqual(w, settingsWindow) ? attached : [w]
        for sheet in candidates where descendants(field, of: sheet) {
            let named = folderTitles.contains(text(sheet, kAXTitleAttribute)) ||
                controls(sheet).contains { role($0) == "AXStaticText" && folderTitles.contains(text($0, kAXValueAttribute)) }
            // An attached Go to Folder sheet can expose no AX title. Its new
            // parent/child link to this panel proves where the field belongs.
            if attached.contains(where: { CFEqual($0, sheet) }) || named { return (sheet, field) }
        }
        return nil
    }
    func folderHasFocus() throws -> Bool {
        guard let w = try focusedIfAvailable() else { return false }
        if !CFEqual(w, folderSheet) {
            guard CFEqual(w, panel) || CFEqual(w, settingsWindow) else { throw Stop.changed }
            guard attachedSheets(panel).contains(where: { CFEqual($0, folderSheet) }) else { return false }
        }
        guard let current = element(app, kAXFocusedUIElementAttribute) else { return false }
        return CFEqual(current, field) && descendants(current, of: folderSheet)
    }
    guard try folderHasFocus() else { throw Stop.changed }
    guard AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, folder.path as CFString) == .success,
          text(field, kAXValueAttribute) == folder.path else { throw Stop.destination }
    // Wait until the system's folder-completion list actually offers the exact
    // path. Confirming early can leave the user in the previous directory.
    stage = .folderCompletion
    _ = try wait(.destination) { () -> Bool? in
        guard try folderHasFocus() else { return nil }
        let tables = controls(folderSheet).filter { role($0) == "AXTable" }
        for table in tables {
            for row in children(table).prefix(12) where role(row) == "AXRow" {
                for cell in children(row) {
                    if children(cell).contains(where: { role($0) == "AXList" && text($0, kAXIdentifierAttribute) == folder.path }) {
                        return true
                    }
                }
            }
        }
        return nil
    }
    try navigationKey(36) {
        guard try folderHasFocus(), text(field, kAXValueAttribute) == folder.path else { throw Stop.changed }
    }
    stage = .returnToPanel
    let save: Element = try wait(.destination) {
        guard try panelHasFocus(after: folderSheet) else { return nil }
        let nodes = controls(panel)
        let inFolder = nodes.contains { node in
            if ["AXPopUpButton", "AXMenuButton", "AXButton"].contains(role(node)) {
                return labels(node).contains(folder.lastPathComponent) || text(node, kAXValueAttribute) == folder.lastPathComponent
            }
            return false
        }
        let url = value(panel, kAXURLAttribute) as? URL
        guard inFolder || url?.standardizedFileURL == folder.standardizedFileURL else { return nil }
        return namedControl(nodes, ["AXButton"], saveNames)
    }
    stage = .saveFile
    guard try panelHasFocus(after: folderSheet) else { throw Stop.changed }
    try press(save)
    // Restore only the settings window this capture opened. A user changing
    // focus, a pending sheet, or a slow export leaves it alone.
    _ = try? wait(.panel, 3) { () -> Bool? in
        try front()
        guard let w = try? focused(), CFEqual(w, settingsWindow), children(w).allSatisfy({ role($0) != "AXSheet" }),
              let files = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil, options: .skipsHiddenFiles),
              files.contains(where: { ["txt", "csv"].contains($0.pathExtension.lowercased()) }) else { return nil }
        if let close = element(w, kAXCloseButtonAttribute), enabled(close) { try press(close) }
        return true
    }
    var result: [String: Any] = ["ok": true, "name": String(name.prefix(200))]
    if let id = identity { result["identity"] = id }
    return result
}

#if CAPTURE_FIXTURE
let targetBundle = "com.lilhwang.relay-capture-fixture"
#else
let targetBundle = kakaoID
#endif
let result: [String: Any]
var stage = Stage.start
do {
    guard CommandLine.arguments.count == 2 else { throw Stop.destination }
    let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    let attributes = try FileManager.default.attributesOfItem(atPath: folder.path)
    guard folder.lastPathComponent.hasPrefix("pocket-relay-chat-"),
          attributes[.type] as? FileAttributeType == .typeDirectory,
          (attributes[.ownerAccountID] as? NSNumber)?.uint32Value == getuid(),
          (attributes[.posixPermissions] as? NSNumber)?.intValue == 0o700,
          try FileManager.default.contentsOfDirectory(atPath: folder.path).isEmpty else { throw Stop.destination }
    result = try capture(folder, bundle: targetBundle, stage: &stage)
} catch {
    result = ["ok": false, "reason": (error as? Stop)?.rawValue ?? Stop.controls.rawValue, "stage": stage.rawValue]
}
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
