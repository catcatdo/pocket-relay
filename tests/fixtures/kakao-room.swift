// Synthetic AppKit UI used by scripts/mac-capture-smoke.cjs.
// This bundle does not launch, link to, or communicate with KakaoTalk.
import AppKit

// Like the custom Kakao settings control, this view exposes a static caption
// but no AXButton or AXPress action. Only a mouse click fires its action.
final class CaptionTarget: NSView {
    var onClick: (() -> Void)?

    init(caption: String, y: CGFloat, onClick: @escaping () -> Void) {
        self.onClick = onClick
        super.init(frame: NSRect(x: 72, y: y, width: 160, height: 30))
        setAccessibilityElement(true)
        setAccessibilityRole(.group)
        let label = NSTextField(labelWithString: caption)
        label.isEnabled = false
        label.alignment = .center
        label.frame = NSRect(x: -6, y: 5, width: 172, height: 20)
        addSubview(label)
        setAccessibilityChildren([label])
    }

    required init?(coder: NSCoder) { fatalError("Fixture uses programmatic views") }
    override func hitTest(_ point: NSPoint) -> NSView? {
        super.hitTest(point) == nil ? nil : self
    }
    override func mouseDown(with event: NSEvent) {}
    override func mouseUp(with event: NSEvent) {
        if bounds.contains(convert(event.locationInWindow, from: nil)) { onClick?() }
    }
}

final class ChatFixture: NSObject, NSApplicationDelegate {
    var room: NSWindow!
    var settings: NSWindow!
    var otherRoom: NSWindow?
    let splitCaption = CommandLine.arguments.contains("--split-caption")
    let switchRoom = CommandLine.arguments.contains("--switch-room")

    func applicationDidFinishLaunching(_ notification: Notification) {
        if switchRoom {
            let other = NSWindow(contentRect: NSRect(x: 220, y: 160, width: 440, height: 280),
                                 styleMask: [.titled, .closable], backing: .buffered, defer: false)
            other.title = "Synthetic Room"
            other.isReleasedWhenClosed = false
            let field = NSTextField(frame: NSRect(x: 20, y: 160, width: 200, height: 25))
            other.contentView!.addSubview(field)
            other.contentView!.addSubview(button("Save", action: #selector(otherSave), y: 100))
            other.initialFirstResponder = field
            other.makeKeyAndOrderFront(nil)
            otherRoom = other
            NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
                if other.isKeyWindow { self.report("unexpected-key") }
                return event
            }
        }
        room = NSWindow(contentRect: NSRect(x: 300, y: 200, width: 470, height: 320),
                        styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        room.title = "Synthetic Room"
        room.isReleasedWhenClosed = false
        room.makeKeyAndOrderFront(nil)

        let bar = NSMenu()
        let appMenu = NSMenu()
        bar.addItem(withTitle: "Fixture", action: nil, keyEquivalent: "").submenu = appMenu
        appMenu.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let chatMenu = NSMenu()
        bar.addItem(withTitle: "Chats", action: nil, keyEquivalent: "").submenu = chatMenu
        chatMenu.addItem(withTitle: "Chatroom Settings", action: #selector(openSettings), keyEquivalent: "").target = self
        NSApp.mainMenu = bar
        NSApp.activate(ignoringOtherApps: true)
        // A killed test runner cannot leave this fixture running indefinitely.
        Timer.scheduledTimer(withTimeInterval: 75, repeats: false) { _ in NSApp.terminate(nil) }
    }

    func button(_ title: String, action: Selector, y: CGFloat) -> NSButton {
        let button = NSButton(title: title, target: self, action: action)
        button.frame = NSRect(x: 20, y: y, width: 220, height: 35)
        return button
    }
    @objc func openSettings() {
        settings = NSWindow(contentRect: NSRect(x: 300, y: 210, width: 400, height: 290),
                            styleMask: [.titled, .closable], backing: .buffered, defer: false)
        settings.title = "Chatroom Settings"
        settings.isReleasedWhenClosed = false
        if splitCaption {
            settings.contentView!.addSubview(CaptionTarget(caption: "대화 내용 관리", y: 180) { [unowned self] in manage() })
        } else {
            settings.contentView!.addSubview(button("Manage Chats", action: #selector(manage), y: 180))
        }
        settings.makeKeyAndOrderFront(nil)
    }
    @objc func manage() {
        let view = settings.contentView!
        if splitCaption {
            view.addSubview(button("텍스트 파일로 저장", action: #selector(save), y: 100))
            view.addSubview(button("채팅방 저장소에 저장", action: #selector(unrelatedAction), y: 55))
        } else {
            view.addSubview(button("Save as a text file", action: #selector(save), y: 100))
        }
    }
    @objc func unrelatedAction() { NSApp.terminate(nil) }
    func report(_ event: String) {
        FileHandle.standardOutput.write(Data((event + "\n").utf8))
    }
    @objc func otherSave() { report("unexpected-save") }
    @objc func save() {
        if let other = otherRoom {
            // Switch in the gap between requesting export and receiving its
            // sheet. This room has the same title, a text field and a Save button.
            other.makeKeyAndOrderFront(nil)
            report(other.isKeyWindow ? "switched-room" : "focus-switch-failed")
            return
        }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = "KakaoTalk.csv"
        panel.beginSheetModal(for: settings) { response in
            if response == .OK, let file = panel.url {
                try? "Date,User,Message\n2026-10-02 11:30:01,Fixture,Test message".write(to: file, atomically: true, encoding: .utf8)
            }
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let fixture = ChatFixture()
app.delegate = fixture
app.run()
