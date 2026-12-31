// mouse click|move|wheel|drag x y [x2 y2]: real events of the system, in points from the top left.
import CoreGraphics
import Foundation
let a = CommandLine.arguments
func post(_ type: CGEventType, _ x: Double, _ y: Double) {
  let e = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)!
  if type != .mouseMoved { e.setIntegerValueField(.mouseEventClickState, value: 1) }
  e.post(tap: .cghidEventTap); usleep(60_000)
}
let x = Double(a[2])!, y = Double(a[3])!
post(.mouseMoved, x - 1, y); post(.mouseMoved, x, y)
switch a[1] {
case "click": post(.leftMouseDown, x, y); post(.leftMouseUp, x, y)
case "double":
  for n in 1...2 {
    for type in [CGEventType.leftMouseDown, .leftMouseUp] {
      let e = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)!
      e.setIntegerValueField(.mouseEventClickState, value: Int64(n)); e.post(tap: .cghidEventTap); usleep(40_000)
    }
  }
case "right":
  for type in [CGEventType.rightMouseDown, .rightMouseUp] {
    CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .right)!.post(tap: .cghidEventTap); usleep(60_000)
  }
case "path":
  let x2 = Double(a[4])!, y2 = Double(a[5])!
  for i in 1...8 { let t = Double(i) / 8; post(.mouseMoved, x + (x2 - x) * t, y + (y2 - y) * t) }
case "drag":
  let x2 = Double(a[4])!, y2 = Double(a[5])!
  post(.leftMouseDown, x, y)
  for i in 1...8 { let t = Double(i) / 8; post(.leftMouseDragged, x + (x2 - x) * t, y + (y2 - y) * t) }
  post(.leftMouseUp, x2, y2)
case "wheel":
  let e = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: -40, wheel2: 0, wheel3: 0)!
  e.location = CGPoint(x: x, y: y); e.post(tap: .cghidEventTap); usleep(60_000)
default: break
}
