CREATE TABLE "miruro_episode" (
	"id" serial PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"episode_number" integer NOT NULL,
	"audio" text NOT NULL,
	"provider" text NOT NULL,
	"server_name" text,
	"format" text NOT NULL,
	"quality" text,
	"headers" jsonb,
	"sealed_src" text NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "miruro_episode_subtitle" (
	"id" serial PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"episode_number" integer NOT NULL,
	"provider" text NOT NULL,
	"language" text NOT NULL,
	"src" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "miruro_episode_row_unique" ON "miruro_episode" USING btree ("token","episode_number","audio","provider","server_name");--> statement-breakpoint
CREATE UNIQUE INDEX "miruro_episode_subtitle_unique" ON "miruro_episode_subtitle" USING btree ("token","episode_number","provider","language","src");