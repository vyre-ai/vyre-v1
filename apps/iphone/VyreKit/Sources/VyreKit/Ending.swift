import Foundation

/// How a piece of work ended when it did not simply answer.
public enum Ending: Equatable, Sendable {
  /// Said quietly.
  case line(String)
  /// It goes on by itself; `turnId` starts it now.
  case waits(String, turnId: String?)
  case failed(Failure)

  public struct Failure: Equatable, Sendable {
    public var words: String
    /// What helps, in a sentence. Empty when nothing is known.
    public var help: String
    /// The work that can be tried again, or nil when it would fail in the same way.
    public var turnId: String?
    /// It is the AI account that needs a hand.
    public var account = false
  }

  /// Nil for what is not about the end, and for a question: that one stands at the top of the chat.
  public init?(_ part: Part, me: String, name: (String) -> String?, clock: (Date) -> String) {
    guard part.type == "turn_status", let d = part.data else { return nil }
    let turnId = d["turnId"].text.isEmpty ? nil : d["turnId"].text
    let own = d["text"].text
    switch d["state"].text {
    case "note", "device_wait", "trashed", "key_locked":
      if own.isEmpty { return nil }
      self = .line(own)
    case "stopped_for_update": self = .waits(own.isEmpty ? "Stopped so Vyre could update." : own, turnId: turnId)
    case "cancelled": self = .line(Self.stopped(d, me: me, name: name))
    case "failed":
      let code = d["code"].text
      if d["waits"].number != nil {
        self = Self.waiting(code, d, turnId, clock)
        return
      }
      var said = Self.words(code)
      // these name the model, the rule or the limit themselves
      if ["engine.model_unavailable", "engine.policy_model", "engine.spend_limit"].contains(code), !d["detail"].text.isEmpty {
        said.words = d["detail"].text
      }
      if code == "provider.rate_limited", let at = d["resetsAt"].number {
        said.help = "It can be used again at \(clock(Date(timeIntervalSince1970: at / 1000)))."
      }
      self = .failed(Failure(words: said.words, help: said.help, turnId: said.again ? turnId : nil, account: said.account))
    default: return nil
    }
  }

  private static func waiting(_ code: String, _ d: JSON, _ turnId: String?, _ clock: (Date) -> String) -> Ending {
    switch code {
    case "engine.goal_budget": return .line("A goal's budget is used up. This goes on when the budget is raised.")
    case "engine.goal_budget_busy": return .line("Other work is using the goal's budget right now. This goes on when that is finished.")
    case "engine.ai_paused": return .line("AI is paused in this Space. This goes on when it is resumed.")
    default:
      let at = d["waits"].number.map { clock(Date(timeIntervalSince1970: $0 / 1000)) } ?? ""
      return .waits("Your AI account reached its usage limit. This goes on by itself at \(at).", turnId: turnId)
    }
  }

  private static func stopped(_ d: JSON, me: String, name: (String) -> String?) -> String {
    let by = d["stoppedBy"]
    let kept = "The steps so far are kept."
    switch d["reason"].text {
    case "stop", "":
      if by["id"].text == me { return "You stopped this. \(kept)" }
      if by["kind"].text != "system", let who = name(by["id"].text) { return "Stopped by \(who). \(kept)" }
      return "Stopped. \(kept)"
    case "interrupt": return "Stopped because a new message came in. It answers that one next."
    case "limit": return "Stopped because it reached a spending or turn limit."
    case "paused": return "Paused at a safe point: it reached a limit you set."
    default: return "Stopped. \(kept)"
    }
  }

  private struct Said {
    var words: String
    var help = ""
    var again = true
    var account = false
  }

  /// The server sends a code and no sentence. An unknown one still says what happened.
  private static func words(_ code: String) -> Said {
    switch code.hasPrefix("no_") || code.hasPrefix("account_") ? "engine." + code : code {
    case "engine.no_account": Said(words: "Connect an AI account to get answers.", again: false, account: true)
    case "engine.account_unavailable": Said(words: "Your AI account could not be reached just now.", account: true)
    case "engine.no_model_works": Said(words: "None of your AI accounts can answer right now.", account: true)
    case "engine.signin_missing", "engine.signin_unopenable", "provider.auth_failed":
      Said(words: "Your AI account needs you to sign in again.", account: true)
    case "engine.cli_unusable", "engine.cli_failed": Said(words: "The AI could not start.", help: "Sign in to its account again if this keeps happening.", account: true)
    case "engine.account_unsupported", "engine.unknown_driver": Said(words: "This kind of AI account can not be used here yet.", again: false, account: true)
    case "provider.rate_limited": Said(words: "Your AI account reached its usage limit.", help: "Wait until it starts again, or use another account.", account: true)
    case "engine.vault_locked": Said(words: "Your Vault key is not on this server.", help: "Open Vyre on your computer, then try again.")
    case "engine.no_model": Said(words: "No model is set for this chat.", help: "Pick one under the name of the chat.", again: false)
    case "engine.model_unavailable": Said(words: "That model can not run here.", help: "Pick another one under the name of the chat.", again: false)
    case "engine.policy_model": Said(words: "This Space only allows certain AI models.", help: "Pick another one under the name of the chat.", again: false)
    case "engine.spend_limit": Said(words: "A spending limit is used up.", help: "Raise it, or wait until it starts again.")
    case "engine.license", "engine.no_license", "engine.license_unreadable":
      Said(words: "The Vyre license of this Space needs a look, so agents are paused.", help: "An admin can do that in Vyre on a computer.")
    case "engine.device_off": Said(words: "Your computer is off, so this did not run.", help: "Turn it on, or move the chat to another computer.")
    case "engine.device_gone": Said(words: "Your computer went away in the middle of this.")
    case "engine.server_off": Said(words: "Your server is off, so this did not run.")
    case "engine.folder_off": Said(words: "The computer that holds this folder is off.", help: "Turn it on and open Vyre there, then try again.")
    case "engine.folder_theirs": Said(words: "This folder is on another person's computer, so only they can work in it.", again: false)
    case "engine.folder_gone", "engine.folder_unopened", "engine.folder_removed": Said(words: "The folder of this chat could not be opened.", help: "It may have been moved or deleted.")
    case "engine.app_old": Said(words: "Vyre on your computer needs an update to work in a folder there.")
    case "engine.step_limit": Said(words: "It took too many steps in one answer, so it was stopped.", help: "Ask for a smaller part of the work.")
    case "engine.timeout", "engine.no_first_token", "turn_timeout": Said(words: "That took too long, so it was stopped.")
    case "host_lost", "host_restarted": Said(words: "The server stopped while this was running.")
    case "provider.filtered": Said(words: "The AI declined to answer this.", again: false)
    case "provider.context_too_long": Said(words: "This chat is too long for the model.", help: "Start a new chat, or pick a model that reads more.", again: false)
    case "agent_paused": Said(words: "This agent is paused, so it did not answer.", again: false)
    case "agent_gone", "agent_owner_left": Said(words: "This agent is no longer there for you.", again: false)
    case let code where code.hasPrefix("provider."): Said(words: "The AI could not answer this one just now.")
    case let code where code.hasPrefix("permission."): Said(words: "Something it needs is gone, or it is not allowed to use it.")
    default: Said(words: "This answer did not finish.")
    }
  }
}

/// Which failures still count, when the same agent went on after them.
public struct Overtaken: Equatable, Sendable {
  /// A newer answer took their place: they are not shown any more.
  public private(set) var gone: Set<String> = []
  /// Somebody spoke, and then the agent answered: the failure stays, but it is not tried again.
  public private(set) var past: Set<String> = []

  public init(_ messages: [Message]) {
    for (at, message) in messages.enumerated() where message.author.kind == "agent" {
      for part in message.blocks ?? [] where Self.failed(part) {
        let later = messages[(at + 1)...]
        let turn = part.data?["turnId"].text ?? ""
        let next = later.first { one in
          one.author.kind == "person" || (one.author == message.author && (!one.body.isEmpty || (one.blocks ?? []).contains(where: Self.failed)))
        }
        let again = !turn.isEmpty && later.contains { ($0.blocks ?? []).contains { Self.failed($0) && $0.data?["retryOf"].text == turn } }
        if again || (next != nil && next?.author.kind != "person") {
          gone.insert(part.id)
        } else if later.contains(where: { $0.author == message.author && !$0.body.isEmpty }) {
          past.insert(part.id)
        }
      }
    }
  }

  private static func failed(_ part: Part) -> Bool { part.type == "turn_status" && part.data?["state"].text == "failed" }
}
