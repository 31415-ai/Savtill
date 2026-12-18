CREATE TABLE `articles` (
	`run_id` text NOT NULL,
	`id` text NOT NULL,
	`revision` integer NOT NULL,
	`reader` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `articles_pk` PRIMARY KEY(`id`, `revision`),
	CONSTRAINT `fk_articles_run_id_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `artifacts` (
	`id` text PRIMARY KEY,
	`run_id` text NOT NULL,
	`kind` text NOT NULL,
	`rel_path` text NOT NULL,
	`sha256` text NOT NULL,
	`byte_length` integer NOT NULL,
	`schema_version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_artifacts_run_id_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `attachments` (
	`id` text PRIMARY KEY,
	`turn_id` text,
	`details` text NOT NULL,
	`sha256` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_attachments_turn_id_turns_id_fk` FOREIGN KEY (`turn_id`) REFERENCES `turns`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `model_calls` (
	`id` text PRIMARY KEY,
	`run_id` text NOT NULL,
	`task_id` text NOT NULL,
	`operation` text NOT NULL,
	`model` text NOT NULL,
	`effort` text NOT NULL,
	`source_count` integer NOT NULL,
	`started_at` integer NOT NULL,
	`first_signal_at` integer,
	`first_text_at` integer,
	`ended_at` integer,
	`status` text NOT NULL,
	`finish_reason` text,
	`request_hash` text NOT NULL,
	`input_estimate` integer NOT NULL,
	`input` integer,
	`cached` integer,
	`output` integer,
	`reasoning` integer,
	`estimated_nano_usd` integer,
	CONSTRAINT `fk_model_calls_run_id_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_model_calls_task_id_tasks_id_fk` FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON DELETE CASCADE,
	CONSTRAINT "usage_cache" CHECK("input" >= 0 AND "cached" BETWEEN 0 AND "input"),
	CONSTRAINT "usage_reasoning" CHECK("output" >= 0 AND "reasoning" BETWEEN 0 AND "output")
);
--> statement-breakpoint
CREATE TABLE `citations` (
	`article_id` text NOT NULL,
	`revision` integer NOT NULL,
	`run_id` text NOT NULL,
	`source_id` text NOT NULL,
	`occurrence` integer NOT NULL,
	`part_id` text NOT NULL,
	`locator` text NOT NULL,
	CONSTRAINT `citations_pk` PRIMARY KEY(`article_id`, `revision`, `occurrence`),
	CONSTRAINT `fk_citations_run_id_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_citations_article_id_revision_articles_id_revision_fk` FOREIGN KEY (`article_id`,`revision`) REFERENCES `articles`(`id`,`revision`) ON DELETE CASCADE,
	CONSTRAINT `fk_citations_run_id_source_id_locator_locations_run_id_source_id_locator_fk` FOREIGN KEY (`run_id`,`source_id`,`locator`) REFERENCES `locations`(`run_id`,`source_id`,`locator`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `cleanup_jobs` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `commands` (
	`command_id` text PRIMARY KEY,
	`name` text NOT NULL,
	`payload_hash` text NOT NULL,
	`result` text NOT NULL,
	`run_id` text,
	`accepted_at` integer NOT NULL,
	CONSTRAINT `fk_commands_run_id_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `discovery_checkpoints` (
	`run_id` text NOT NULL,
	`round` integer NOT NULL,
	`output_id` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `discovery_checkpoints_pk` PRIMARY KEY(`run_id`, `round`),
	CONSTRAINT `fk_discovery_checkpoints_run_id_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_discovery_checkpoints_output_id_artifacts_id_fk` FOREIGN KEY (`output_id`) REFERENCES `artifacts`(`id`)
);
--> statement-breakpoint
CREATE TABLE `events` (
	`run_id` text NOT NULL,
	`seq` integer NOT NULL,
	`payload` text NOT NULL,
	`schema_version` integer DEFAULT 1 NOT NULL,
	`at` integer NOT NULL,
	CONSTRAINT `events_pk` PRIMARY KEY(`run_id`, `seq`),
	CONSTRAINT `fk_events_run_id_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `locations` (
	`run_id` text NOT NULL,
	`source_id` text NOT NULL,
	`locator` text NOT NULL,
	`ordinal` integer NOT NULL,
	`location` text NOT NULL,
	`start_byte` integer NOT NULL,
	`end_byte` integer NOT NULL,
	`text_hash` text NOT NULL,
	`appendix` integer DEFAULT false NOT NULL,
	`included` integer DEFAULT false NOT NULL,
	`asset_id` text,
	CONSTRAINT `locations_pk` PRIMARY KEY(`run_id`, `source_id`, `locator`),
	CONSTRAINT `fk_locations_run_id_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_locations_asset_id_artifacts_id_fk` FOREIGN KEY (`asset_id`) REFERENCES `artifacts`(`id`),
	CONSTRAINT `fk_locations_run_id_source_id_sources_run_id_id_fk` FOREIGN KEY (`run_id`,`source_id`) REFERENCES `sources`(`run_id`,`id`) ON DELETE CASCADE,
	CONSTRAINT "byte_range" CHECK("start_byte" >= 0 AND "end_byte" > "start_byte")
);
--> statement-breakpoint
CREATE TABLE `article_parts` (
	`article_id` text NOT NULL,
	`revision` integer NOT NULL,
	`part_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`artifact_id` text NOT NULL,
	CONSTRAINT `article_parts_pk` PRIMARY KEY(`article_id`, `revision`, `part_id`),
	CONSTRAINT `fk_article_parts_artifact_id_artifacts_id_fk` FOREIGN KEY (`artifact_id`) REFERENCES `artifacts`(`id`),
	CONSTRAINT `fk_article_parts_article_id_revision_articles_id_revision_fk` FOREIGN KEY (`article_id`,`revision`) REFERENCES `articles`(`id`,`revision`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `reading_positions` (
	`article_id` text NOT NULL,
	`revision` integer NOT NULL,
	`session_id` text NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `reading_positions_pk` PRIMARY KEY(`article_id`, `revision`),
	CONSTRAINT `fk_reading_positions_session_id_sessions_id_fk` FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_reading_positions_article_id_revision_articles_id_revision_fk` FOREIGN KEY (`article_id`,`revision`) REFERENCES `articles`(`id`,`revision`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `source_reviews` (
	`run_id` text NOT NULL,
	`source_id` text NOT NULL,
	`result` text NOT NULL,
	`checked_at` integer NOT NULL,
	CONSTRAINT `source_reviews_pk` PRIMARY KEY(`run_id`, `source_id`),
	CONSTRAINT `fk_source_reviews_run_id_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_source_reviews_run_id_source_id_sources_run_id_id_fk` FOREIGN KEY (`run_id`,`source_id`) REFERENCES `sources`(`run_id`,`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `runs` (
	`id` text PRIMARY KEY,
	`turn_id` text NOT NULL,
	`attempt` integer NOT NULL,
	`status` text NOT NULL,
	`stage` text NOT NULL,
	`last_seq` integer NOT NULL,
	`started_at` integer NOT NULL,
	`schema_version` integer DEFAULT 1 NOT NULL,
	`state` text NOT NULL,
	CONSTRAINT `fk_runs_turn_id_turns_id_fk` FOREIGN KEY (`turn_id`) REFERENCES `turns`(`id`) ON DELETE CASCADE,
	CONSTRAINT "run_status" CHECK("status" IN ('queued','running','review','needs_input','pausing','paused','interrupted','failed','cancelling','cancelled','completed')),
	CONSTRAINT "run_seq" CHECK("last_seq" >= 0)
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY,
	`mode` text NOT NULL,
	`title` text NOT NULL,
	`custom_title` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`latest_run_id` text,
	`status` text,
	CONSTRAINT "session_mode" CHECK("mode" IN ('demo','live'))
);
--> statement-breakpoint
CREATE TABLE `sources` (
	`run_id` text NOT NULL,
	`id` text NOT NULL,
	`kind` text NOT NULL,
	`canonical` text NOT NULL,
	`rank` integer NOT NULL,
	`selected` integer NOT NULL,
	`metadata` text NOT NULL,
	`artifact_id` text,
	`parser_version` text,
	CONSTRAINT `sources_pk` PRIMARY KEY(`run_id`, `id`),
	CONSTRAINT `fk_sources_run_id_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_sources_artifact_id_artifacts_id_fk` FOREIGN KEY (`artifact_id`) REFERENCES `artifacts`(`id`)
);
--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY,
	`run_id` text NOT NULL,
	`item_key` text NOT NULL,
	`kind` text NOT NULL,
	`input_hash` text NOT NULL,
	`state` text NOT NULL,
	`output_id` text,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	CONSTRAINT `fk_tasks_run_id_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_tasks_output_id_artifacts_id_fk` FOREIGN KEY (`output_id`) REFERENCES `artifacts`(`id`)
);
--> statement-breakpoint
CREATE TABLE `media_tools` (
	`platform` text PRIMARY KEY,
	`view` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `turns` (
	`id` text PRIMARY KEY,
	`session_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`prompt` text NOT NULL,
	`selection` text,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_turns_session_id_sessions_id_fk` FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `widgets` (
	`run_id` text NOT NULL,
	`widget_id` text NOT NULL,
	`state` text NOT NULL,
	`part_id` text NOT NULL,
	`fallback_text` text NOT NULL,
	`spec_id` text NOT NULL,
	`result_id` text,
	`report_id` text,
	CONSTRAINT `widgets_pk` PRIMARY KEY(`run_id`, `widget_id`),
	CONSTRAINT `fk_widgets_run_id_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_widgets_spec_id_artifacts_id_fk` FOREIGN KEY (`spec_id`) REFERENCES `artifacts`(`id`),
	CONSTRAINT `fk_widgets_result_id_artifacts_id_fk` FOREIGN KEY (`result_id`) REFERENCES `artifacts`(`id`),
	CONSTRAINT `fk_widgets_report_id_artifacts_id_fk` FOREIGN KEY (`report_id`) REFERENCES `artifacts`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `article_version` ON `articles` (`run_id`,`revision`);--> statement-breakpoint
CREATE UNIQUE INDEX `artifact_path` ON `artifacts` (`run_id`,`rel_path`);--> statement-breakpoint
CREATE INDEX `attachment_turn` ON `attachments` (`turn_id`);--> statement-breakpoint
CREATE INDEX `calls_latest` ON `model_calls` (`run_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `calls_status` ON `model_calls` (`status`,`started_at`);--> statement-breakpoint
CREATE INDEX `citations_at` ON `citations` (`run_id`,`source_id`,`locator`);--> statement-breakpoint
CREATE UNIQUE INDEX `nearby` ON `locations` (`run_id`,`source_id`,`ordinal`);--> statement-breakpoint
CREATE UNIQUE INDEX `part_order` ON `article_parts` (`article_id`,`revision`,`ordinal`);--> statement-breakpoint
CREATE INDEX `position_recent` ON `reading_positions` (`session_id`,`updated_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `run_attempt` ON `runs` (`turn_id`,`attempt`);--> statement-breakpoint
CREATE INDEX `run_queue` ON `runs` (`status`,`started_at`);--> statement-breakpoint
CREATE INDEX `sessions_recent` ON `sessions` (`updated_at`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `source_identity` ON `sources` (`run_id`,`canonical`);--> statement-breakpoint
CREATE INDEX `source_selection` ON `sources` (`run_id`,`selected`,`rank`);--> statement-breakpoint
CREATE UNIQUE INDEX `task_identity` ON `tasks` (`run_id`,`item_key`,`input_hash`);--> statement-breakpoint
CREATE INDEX `task_state` ON `tasks` (`run_id`,`state`);--> statement-breakpoint
CREATE UNIQUE INDEX `turn_order` ON `turns` (`session_id`,`ordinal`);