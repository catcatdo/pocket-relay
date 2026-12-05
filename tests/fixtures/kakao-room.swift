// Synthetic AppKit UI used by scripts/mac-capture-smoke.cjs.
// This bundle does not launch, link to, or communicate with KakaoTalk.
import AppKit

final class ChatFixture: NSObject, NSApplicationDelegate {
    var room: NSWindow!
    var settings: NSWindow!

    func applicationDidFinishLaunching(_ notification: Notification) {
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
        settings.contentView!.addSubview(button("Manage Chats", action: #selector(manage), y: 180))
        settings.makeKeyAndOrderFront(nil)
    }
    @objc func manage() {
        settings.contentView!.addSubview(button("Save as a text file", action: #selector(save), y: 100))
    }
    @objc func save() {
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
