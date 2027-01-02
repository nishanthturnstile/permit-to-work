-- Gate readiness is scheduled independently of the approval update for the same officer.
DROP INDEX vehicle_notification_event;
--> statement-breakpoint
CREATE UNIQUE INDEX vehicle_notification_event ON daily_notifications(employee_id, vehicle_id, event_id)
  WHERE vehicle_id IS NOT NULL AND kind <> 'vehicle_gate';
--> statement-breakpoint
CREATE UNIQUE INDEX vehicle_notification_gate ON daily_notifications(employee_id, vehicle_id, event_id)
  WHERE kind = 'vehicle_gate';
