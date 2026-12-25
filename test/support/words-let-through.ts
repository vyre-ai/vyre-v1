// Actions that can carry text and are NOT asked about after an agent read something closed (host/src/gateway/words-answered.ts). A line by module, the rest of each name.
// A new action goes here only if its words reach nobody new, or the Gate holds it. Else it goes on CHECKED, or gets its own check and a line in ANSWERED.
const BY_MODULE: Record<string, string> = {
  access:
    "actors.create actors.redeem actors.update exceptions.set grants.update groups.create groups.update policies.reset policies.set propose_change requests.decline roles.apply roles.create roles.update tv_lists unshare",
  agents:
    "draft instruction.remove outside.connect outside.enqueue pause routine.fire suggestion.propose team.set routine.save",
  audit: "append",
  automations:
    "code_reach connector_card fire followers.remove http_send key_hosts.allow key_hosts.remove packages.export retry step_ask test watches.report watches.save",
  backup: "config_set",
  bookings: "book",
  browser: "chrome.act sites.set",
  calendar: "connect_provider ingest_event respond",
  changesets: "approve comments.add edit request_changes revert_change",
  chat: "approve_plan aside chapters_write helper.restart hook_line hook_resolve note_offer.make plan.propose plan.reject question.ask react remember rule_line title_make transcript.append waiting_line",
  ci: "job.intake",
  computers:
    "act.apply browser.ask_signin browser.sign_out chrome.act chrome.api chrome.batch chrome.click chrome.eval chrome.eval_net chrome.fill chrome.open chrome.plan chrome.stop chrome.tabs chrome.type chrome.wait files.delete files.move files.write screen.click screen.drag screen.key screen.type session.sign_out skill_from_step",
  conflicts: "log_binary propose resolve",
  connections: "approve_hosts complete_auth create set_secret update",
  connectors: "build check_key define init publish read remove rollback run sync_now",
  console: "assistant_context_set assistant_open diff_propose diff_reject",
  contacts: "address.add apply_optout preferences.set suppression.add suppression.remove",
  devices: "register rename rotate_space_key touch",
  documenso: "create",
  docusign: "create",
  dropbox: "connect.complete files.create_folder files.delete files.restore files.upload receive_webhook",
  dropbox_sign: "create",
  email_builder: "html_set saved_blocks.save send_test",
  engine:
    "compact complete crew.message crew.repo.set crew.start crew.wait defaults.set helpers.change_model incident.note incident.resolve lease.acquire lease.heartbeat lease.release mcp.call mcp.oauth_complete mcp.oauth_start my_model.set pause policy.set review.mark runtime.opt_in set_model spend.agent_gate spend.ask_raise spend.charge spend.pause_all spend.record_tool step_turn subagent.stop switch turn.enqueue turn.fallback turn.finish turn.record turn.record_usage turn.retry turn.start",
  esign: "send signer_act signer_view",
  forms: "link_revoke save_partial submit",
  gate: "allow.set deny grants.ask grants.give_back grants.goal grants.set grants.take holds.revise left.add left.done park release rules.set taint.mark",
  git: "branch commit init protect pull push sync",
  github:
    "app.complete app.create_manifest issue.comment issue.create issue.update me.approve me.complete me.connect pull_request.ask_author_fix pull_request.comment pull_request.create pull_request.request_review pull_request.update receive_webhook runners.jit_config token",
  goals: "ask complete confirm criteria.check finish pause plan step stop",
  google:
    "calendar.create_event calendar.update_event calendar.watch docs.batch_update docs.create_document docs.insert_text docs.replace_text drive.copy_file drive.create_folder drive.update_file drive.upload_file drive.watch_changes dwd.setup gmail.create_draft gmail.modify_labels gmail.send_message gmail.watch meet.subscribe receive_push sheets.append_values sheets.batch_update sheets.create_spreadsheet sheets.update_values user.complete user.send_message",
  governance: "erase.apply holds.place tombstones.reapply",
  health: "run service_restart",
  home: "write_digest",
  hooks: "ask_admin fire set",
  hubspot: "push_object",
  huddles: "bring guest_act heard signal",
  identity:
    "change_password claim_owner github_link github_sign_in keys_put link_account pair_redeem passkey_register passkey_remove recovery_fetch recovery_restore recovery_save reset_complete scan_claim scan_collect sign_in sso_join_start sso_link sso_sign_in totp_confirm totp_remove verify_second_factor",
  import: "commit",
  inbox: "link_message match_new unmatch",
  install: "apply from_link",
  invites: "accept_create_account",
  journeys: "adopt create design migrate move_stage rename to_pipeline",
  kits: "builder_open publish rollback update",
  license: "activate install",
  logs: "client_upload",
  machines: "move_record set",
  mail: "address.add address.move configure connect delivery.retry domain.add draft ingest mailbox.create mailbox.set_sync_state mailbox.update route.set send send_as smtp.set smtp.verify status_update template.for_document.set template.save unsubscribe",
  mailgun: "domains.create domains.delete domains.verify receive_inbound receive_webhook routes.create send_email",
  mcp: "oauth.replayed script.run session.mint setup.note",
  meetings: "attach_recording closeout.edit closeout.propose ingest prep.save set_summary",
  members: "accept join_link.request remove sign_in_github.set sso.set suspend",
  memory:
    "capture corrections.record erase graph_export index_graph key.set layout.save profile.add profile.suggest promote promotion.reject propose_fact recall.record",
  mounts:
    "account_pause add database_add database_change doc_insert_text doc_replace_text local_report nudge sheet_append sheet_write update",
  ms: "calendar.create_event calendar.respond calendar.subscribe calendar.update_event consent.setup drive.create_folder drive.subscribe drive.update_item drive.upload_item mail.create_draft mail.send_message mail.subscribe mail.update_message receive_notification teams.recordings.subscribe user.complete user.send_message workbook.append_rows workbook.update_range",
  network:
    "certificate_renew domain_set enroll enroll_status local_service_add my_computer_code peer_server_code phone_claim server_join_code",
  notes: "clip create label share to_record to_task",
  notifications: "act push.register rules.set urgent_words.set",
  numbers: "approve dismiss mine type",
  plugins:
    "agent_template.use allow.set config.set connection.add connection.add_mine connection.checked connection.remove connection.update connections.policy_set install marketplace.add marketplace.remove uninstall",
  portal: "account_create sign_in",
  projects: "links.rules.set links.unlink members.remove members.set teammates.create unshare_out",
  providers: "add custom_add custom_remove mark_signin_needed space_key.set subscription_complete subscription_start",
  records: "hold page_prefs.set relate values.review",
  reports: "resolved submit",
  resend: "domains.create receive_inbound receive_webhook send_email",
  runs: "board.answer board.put finish mark_waiting message.send node.beat node.claim node.control node.event node.label node.move node.rerun node.save_as_agent node.start ops record_key record_step retry start stop undo wait_for",
  scheduler: "claim pause report reschedule schedule waits.register",
  search: "index.apply index.rebuild",
  sessions: "continue import rename",
  settings: "contact.verify_confirm copy_profile floor_set reset reset_space set",
  sheets: "delete_row",
  sites:
    "artifact_thumb_set db_import domain_add domain_set env_set job_create job_update ops password_set preview_promote preview_remove service_add signin_link table_create table_promote webhook_set",
  skills: "add remove set_enabled space.install space.setup",
  source_rules: "set",
  sources: "create ingest pause set_secret update",
  spaces: "delete onboarding.mark switch_address timezone.set",
  state: "arrive forget gain layout.set lose merge read read_scope retract set verify",
  stripe: "checkout.create_session customer.create customer_portal.create_session payment_link.create receive_webhook",
  sync: "acl.reindex doc.close doc.compact",
  sync_specs: "apply backfill remove",
  sync_types: "confirm_deletes create make_native pause resume review_schema update",
  talk: "ask_key configure connect space.configure space.connect speak",
  tasks: "archive decide done_when followers.remove held_revise review transition withdraw working_notes.delete",
  telephony:
    "call.attach_summary call.log_task ingest_recording ingest_sms ingest_status ingest_voice number.buy number.set_hours record registration.save send_sms",
  terminal: "ask_signin input job.start key.allow keys open open_server rename request rules.set run",
  threads: "agent.configure agent.create agent_settings.set continue_from invite_guest start",
  tv: "add change code pair",
  twilio:
    "a2p.attach_number a2p.create_brand a2p.create_campaign call.create call.update number.buy number.configure number.release receive_webhook recording.delete recording.start recording.stop sms.send twiml_app.ensure",
  vault:
    "connect connect_card.submit fill folders.update inject_env item.put item.rotate_field item.update key_used policy.set request requests.decline requests.fulfil share site_rules.set use watch_run",
  watchdog: "rules.add",
  webhooks: "create update",
  zoom: "meetings.create meetings.update receive_webhook",
};

export const LET_THROUGH: ReadonlySet<string> = new Set(
  Object.entries(BY_MODULE).flatMap(([module, names]) => names.split(" ").map((n) => `${module}.${n}`)),
);
