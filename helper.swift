// The macOS side of JARVIS: Calendar and Reminders through EventKit, AppleScript, and read-only message databases.
// Built by mac/build.sh. Every command prints JSON.
//   jarvis-mac events <fromISO> <toISO>
//   jarvis-mac reminders <listName>
//   jarvis-mac upsert            (stdin: {"list":..., "items":[{id?,title,notes?,due?,day?,alarm?}], "delete":[ids]})
//   jarvis-mac add-event         (stdin: {"title","start","end","notes"?})
//   jarvis-mac applescript       (stdin: AppleScript source) -> {"result": string}
//   jarvis-mac query <db>        (stdin: SQL) read-only; db = messages | whatsapp | notes | contacts:<path>
import EventKit
import Foundation
import SQLite3

let store = EKEventStore()
let iso = ISO8601DateFormatter()

func out(_ o: Any) {
  let d = try! JSONSerialization.data(withJSONObject: o, options: [])
  FileHandle.standardOutput.write(d)
}
func fail(_ m: String) -> Never { out(["error": m]); exit(1) }

func access(_ type: EKEntityType) {
  let sem = DispatchSemaphore(value: 0)
  var ok = false
  let done: (Bool, Error?) -> Void = { g, _ in ok = g; sem.signal() }
  if #available(macOS 14, *) {
    if type == .event { store.requestFullAccessToEvents(completion: done) } else { store.requestFullAccessToReminders(completion: done) }
  } else {
    store.requestAccess(to: type, completion: done)
  }
  sem.wait()
  if !ok { fail(type == .event ? "calendar-denied" : "reminders-denied") }
}

func stdinJSON() -> [String: Any] {
  let data = FileHandle.standardInput.readDataToEndOfFile()
  guard let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { fail("bad-input") }
  return o
}

func list(named name: String, create: Bool) -> EKCalendar? {
  if let c = store.calendars(for: .reminder).first(where: { $0.title == name }) { return c }
  if !create { return nil }
  let c = EKCalendar(for: .reminder, eventStore: store)
  c.title = name
  // Same account as your default list (normally iCloud) so it reaches your iPhone.
  guard let src = store.defaultCalendarForNewReminders()?.source ?? store.sources.first(where: { $0.sourceType == .calDAV }) ?? store.sources.first else { fail("no-reminders-account") }
  c.source = src
  do { try store.saveCalendar(c, commit: true) } catch { fail("create-list: \(error.localizedDescription)") }
  return c
}

let args = CommandLine.arguments
switch args.count > 1 ? args[1] : "" {
case "events":
  access(.event)
  guard args.count > 3, let from = iso.date(from: args[2]), let to = iso.date(from: args[3]) else { fail("usage") }
  let evs = store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: nil)).map { e -> [String: Any] in
    ["title": e.title ?? "", "start": iso.string(from: e.startDate), "end": iso.string(from: e.endDate), "allDay": e.isAllDay,
     "calendar": e.calendar?.title ?? "", "location": e.location ?? ""]
  }
  out(["events": evs])

case "reminders":
  access(.reminder)
  guard args.count > 2 else { fail("usage") }
  guard let cal = list(named: args[2], create: false) else { out(["reminders": []]); exit(0) }
  let sem = DispatchSemaphore(value: 0)
  var res: [[String: Any]] = []
  store.fetchReminders(matching: store.predicateForReminders(in: [cal])) { rs in
    res = (rs ?? []).map { r in
      ["id": r.calendarItemIdentifier, "title": r.title ?? "", "completed": r.isCompleted, "notes": r.notes ?? ""]
    }
    sem.signal()
  }
  sem.wait()
  out(["reminders": res])

case "upsert":
  access(.reminder)
  let input = stdinJSON()
  guard let name = input["list"] as? String, let cal = list(named: name, create: true) else { fail("usage") }
  var ids: [String] = []
  for it in input["items"] as? [[String: Any]] ?? [] {
    var r = (it["id"] as? String).flatMap { store.calendarItem(withIdentifier: $0) as? EKReminder }
    if r == nil { r = EKReminder(eventStore: store); r!.calendar = cal }
    let rem = r!
    rem.title = it["title"] as? String ?? "Untitled"
    if let n = it["notes"] as? String { rem.notes = n }
    if let c = it["completed"] as? Bool { rem.isCompleted = c }
    if let due = it["due"] as? String, let d = iso.date(from: due) {
      rem.dueDateComponents = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: d)
      rem.alarms = (it["alarm"] as? Bool ?? false) ? [EKAlarm(absoluteDate: d)] : nil
    } else if let day = it["day"] as? String {
      let p = day.split(separator: "-").compactMap { Int($0) }
      if p.count == 3 { var c = DateComponents(); c.year = p[0]; c.month = p[1]; c.day = p[2]; rem.dueDateComponents = c }
    }
    do { try store.save(rem, commit: false) } catch { fail("save: \(error.localizedDescription)") }
    ids.append(rem.calendarItemIdentifier)
  }
  for id in input["delete"] as? [String] ?? [] {
    if let r = store.calendarItem(withIdentifier: id) as? EKReminder { try? store.remove(r, commit: false) }
  }
  do { try store.commit() } catch { fail("commit: \(error.localizedDescription)") }
  out(["ids": ids])

case "add-event":
  access(.event)
  let input = stdinJSON()
  guard let title = input["title"] as? String, let s = (input["start"] as? String).flatMap(iso.date), let e = (input["end"] as? String).flatMap(iso.date),
        let cal = store.defaultCalendarForNewEvents else { fail("usage") }
  let ev = EKEvent(eventStore: store)
  ev.title = title; ev.startDate = s; ev.endDate = e; ev.calendar = cal
  if let n = input["notes"] as? String { ev.notes = n }
  do { try store.save(ev, span: .thisEvent, commit: true) } catch { fail("save-event: \(error.localizedDescription)") }
  out(["id": ev.eventIdentifier ?? ""])

case "applescript":
  let src = String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8) ?? ""
  var err: NSDictionary?
  guard let script = NSAppleScript(source: src) else { fail("bad-script") }
  let r = script.executeAndReturnError(&err)
  if let err { fail("applescript: \(err[NSAppleScript.errorMessage] ?? err)") }
  out(["result": r.stringValue ?? ""])

case "query":
  // Read-only access to exactly these databases, nothing else.
  guard args.count > 2 else { fail("usage") }
  let home = FileManager.default.homeDirectoryForCurrentUser.path
  let key = args[2]
  var dbPath: String
  if key == "messages" { dbPath = "\(home)/Library/Messages/chat.db" }
  else if key == "whatsapp" { dbPath = "\(home)/Library/Group Containers/group.net.whatsapp.WhatsApp.shared/ChatStorage.sqlite" }
  else if key == "notes" { dbPath = "\(home)/Library/Group Containers/group.com.apple.notes/NoteStore.sqlite" }
  else if key.hasPrefix("contacts:") {
    dbPath = String(key.dropFirst(9))
    guard dbPath.hasPrefix("\(home)/Library/Application Support/AddressBook/"), dbPath.hasSuffix(".abcddb"), !dbPath.contains("..") else { fail("bad-db") }
  } else { fail("bad-db") }
  if key == "contacts:list" { fail("bad-db") }
  let sql = String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8) ?? ""
  var db: OpaquePointer?
  if sqlite3_open_v2("file:\(dbPath)?mode=ro", &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_URI, nil) != SQLITE_OK { fail("open: \(String(cString: sqlite3_errmsg(db)))") }
  var stmt: OpaquePointer?
  if sqlite3_prepare_v2(db, sql, -1, &stmt, nil) != SQLITE_OK { fail("sql: \(String(cString: sqlite3_errmsg(db)))") }
  var rows: [[String: Any]] = []
  while sqlite3_step(stmt) == SQLITE_ROW {
    var row: [String: Any] = [:]
    for i in 0..<sqlite3_column_count(stmt) {
      let name = String(cString: sqlite3_column_name(stmt, i))
      switch sqlite3_column_type(stmt, i) {
      case SQLITE_INTEGER: row[name] = sqlite3_column_int64(stmt, i)
      case SQLITE_FLOAT: row[name] = sqlite3_column_double(stmt, i)
      case SQLITE_TEXT: row[name] = String(cString: sqlite3_column_text(stmt, i))
      case SQLITE_BLOB:
        let n = Int(sqlite3_column_bytes(stmt, i))
        if let p = sqlite3_column_blob(stmt, i) { row[name] = Data(bytes: p, count: n).base64EncodedString() }
      default: row[name] = NSNull()
      }
    }
    rows.append(row)
    if rows.count >= 2000 { break }
  }
  sqlite3_finalize(stmt); sqlite3_close(db)
  out(["rows": rows])

default:
  fail("usage: \(args.dropFirst())")
}
