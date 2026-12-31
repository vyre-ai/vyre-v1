import SwiftUI
import VyreKit

/// The pages behind the person's own picture.
enum YouPage: Hashable {
    case forum, projects, tasks, mail, calendar, automations, records, vault, accounts, skills, settings
    case post(String)
    case letters(String, String)
    case type(String, String)
    case notifications, model, voice, phone, devices
}

struct YouPageView: View {
    let page: YouPage

    var body: some View {
        switch page {
        case .forum: ForumPage()
        case .post(let id): PostPage(id: id)
        case .projects: ProjectsPage()
        case .tasks: TasksPage()
        case .mail: MailPage()
        case .letters(let id, let subject): LettersPage(id: id, subject: subject)
        case .calendar: CalendarPage()
        case .automations: AutomationsPage()
        case .records: RecordsPage()
        case .type(let key, let name): RecordRows(type: key, name: name)
        case .vault: VaultPage()
        case .accounts: AccountsPage()
        case .skills: SkillsPage()
        case .settings: SettingsPage()
        case .notifications: NotificationsPage()
        case .model: ModelPage()
        case .voice: VoicePage()
        case .phone: PhonePage()
        case .devices: DevicesPage()
        }
    }
}
